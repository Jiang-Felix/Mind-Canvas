import json
import re

import httpx
import pytest
from fastapi.testclient import TestClient
from openai import AsyncOpenAI

from .main import configured_app, create_app
from .orchestrator import parse

KV = {
    "id": "kv",
    "title": "KV Cache",
    "summary": "缓存历史 Token 的键和值，减少重复计算。",
}
GQA = {"id": "gqa", "title": "GQA", "summary": "同组查询头共享一组键和值，减少缓存。"}


@pytest.fixture
def api():
    with TestClient(create_app()) as client:
        yield client


def request(api, route, **data):
    response = api.post(f"/api/agents/{route}", json=data)
    assert response.status_code == 200, response.text
    body = response.json()
    trace = body["trace"]
    assert trace["mode"] == "local" and trace["latency_ms"] >= 0
    assert trace["agent_name"] and trace["input_summary"] and trace["reasoning_summary"]
    return body


def test_local_mode_is_explicit(api):
    health = api.get("/api/health").json()
    assert (
        health["mode"] == "local" and health["status"] == "ok" and not health["model"]
    )


def test_incomplete_model_configuration_is_actionable(monkeypatch, tmp_path):
    monkeypatch.setattr("backend.main.PROJECT_ROOT", tmp_path, raising=False)
    monkeypatch.setenv("LLM_API_KEY", "")
    monkeypatch.setenv("OPENAI_API_KEY", "")
    monkeypatch.setenv("OPENAI_MODEL", "study")
    with TestClient(configured_app()) as client:
        assert client.get("/api/health").json()["status"] == "degraded"
        response = client.post("/api/agents/analogy", json={"concept": KV})
        assert (
            response.status_code == 503
            and "OPENAI_API_KEY" in response.json()["detail"]
        )


def test_decompose_returns_material_with_resolvable_edges(api):
    graph = request(
        api,
        "decompose",
        text="叶绿素：吸收光能。光合作用：利用光能制造有机物。",
        title="植物",
    )
    assert graph["title"] == "植物"
    assert [n["title"] for n in graph["nodes"]] == ["叶绿素", "光合作用"]
    assert "利用光能" in graph["nodes"][1]["summary"]
    assert all(n["domain_tag"] for n in graph["nodes"])
    assert graph["edges"][0]["source"] == graph["nodes"][0]["id"]
    assert graph["edges"][0]["target"] == graph["nodes"][1]["id"]


def test_decompose_markdown_keeps_terms_and_reuses_them_for_fusion(api):
    text = "# 推理优化\n1. **KV Cache**：在生成时复用过去的键和值。\n2. **分组查询注意力（GQA）**：在同组内共享键值。"
    graph = request(api, "decompose", text=text)
    assert graph["title"] == "推理优化"
    assert [n["title"] for n in graph["nodes"]] == ["KV Cache", "分组查询注意力（GQA）"]
    proposals = request(api, "consolidate", nodes=graph["nodes"], brain_index=[KV, GQA])
    assert [p["target"] for p in proposals["merge_proposals"]] == ["kv", "gqa"]


def test_decompose_long_prose_and_bullets(api):
    result = request(api, "decompose", text="甲：第一行\n- 乙：第二行\n* 丙：第三行")
    assert [n["title"] for n in result["nodes"]] == ["甲", "乙", "丙"]
    assert (
        api.post("/api/agents/decompose", json={"text": "字" * 100001}).status_code
        == 422
    )


def test_local_graph_condenses_aliases_and_samples_the_entire_material(api):
    graph = request(
        api, "decompose", text="KV Cache：缓存键值。\n键值缓存：避免重复计算。"
    )
    assert len(graph["nodes"]) == 1
    assert "避免重复计算" in graph["nodes"][0]["summary"]
    text = "\n".join(f"概念{i}：定义{i}。" for i in range(25))
    graph = request(api, "decompose", text=text)
    assert 6 <= len(graph["nodes"]) <= 10
    assert graph["nodes"][0]["title"] == "概念0"
    assert graph["nodes"][-1]["title"] == "概念24"
    assert not graph["edges"]  # Order of appearance alone is not a prerequisite.


def test_local_variants_depend_on_foundations_even_when_listed_first(api):
    result = request(
        api,
        "decompose",
        text=(
            "逆序遍历容量：避免重复选取物品。恰好装满背包：要求装满。"
            "01 背包：物品只取一次。01 背包：容量有限。"
        ),
    )
    titles = {n["id"]: n["title"] for n in result["nodes"]}
    assert len(titles) == 3
    assert {(titles[e["source"]], titles[e["target"]]) for e in result["edges"]} == {
        ("01 背包", "逆序遍历容量"),
        ("01 背包", "恰好装满背包"),
    }
    assert all(re.fullmatch(r"[一-鿿]{2,4}", edge["label"]) for edge in result["edges"])


def test_local_questions_stay_single_and_short_across_history(api):
    for concept in [KV, dict(KV, title="新概念？" * 40)]:
        history = []
        for _ in range(5):
            text = request(api, "socratic/ask", concept=concept, history=history)[
                "question"
            ]
            assert re.fullmatch(r"[^？?。；]{1,59}？", text)
            history.append({"question": text})


@pytest.mark.parametrize(
    "route, payload",
    [
        ("decompose", {"text": "  \n"}),
        ("plan", {"nodes": [dict(KV, mastery="wrong")], "edges": []}),
        ("analogy", {"concept": KV, "other": KV}),
        ("socratic/evaluate", {"concept": KV, "question": "为什么？", "answer": ""}),
    ],
)
def test_invalid_input_is_actionable(api, route, payload):
    response = api.post(f"/api/agents/{route}", json=payload)
    assert response.status_code == 422
    assert isinstance(response.json()["detail"], str)


def events(response):
    assert response.headers["content-type"].startswith("text/event-stream")
    return [
        json.loads(line[5:])
        for line in response.iter_lines()
        if line.startswith("data:")
    ]


def test_single_analogy_and_streaming_are_consistent(api):
    result = request(api, "analogy", concept=KV)
    assert result["analogy"] and result["counterexample"]
    chunks = events(api.post("/api/agents/analogy?stream=true", json={"concept": KV}))
    preview = "".join(chunk["delta"] for chunk in chunks[:-1])
    assert len(chunks) > 2
    assert result["analogy"] in preview and result["counterexample"] in preview
    assert chunks[-1]["result"]["analogy"] == result["analogy"]
    assert chunks[-1]["result"]["trace"]["mode"] == "local"


def test_link_intent_controls_comparison(api):
    diff = request(api, "analogy", concept=KV, other=GQA, intent="compare")
    cause = request(api, "analogy", concept=KV, other=GQA, intent="cause")
    assert diff["label"] != cause["label"]
    assert "|" in diff["comparison_note"]
    assert all(name in diff["comparison_note"] for name in ["GQA", "KV Cache"])
    assert diff["comparison_note"] != cause["comparison_note"]


def test_socratic_feedback_is_advisory_and_uses_history(api):
    first = request(api, "socratic/ask", concept=KV)["question"]
    followup = request(api, "socratic/ask", concept=KV, history=[{"question": first}])[
        "question"
    ]
    assert first != followup
    feedback = request(
        api, "socratic/evaluate", concept=KV, question=first, answer="我不知道"
    )
    assert feedback["suggested_mastery"] == "weak" and feedback["feedback"]
    assert "mastery" not in feedback


def test_fusion_uses_lightweight_index_and_proposes_links(api):
    prior = dict(KV, id="old", title="kv cache")
    data = request(api, "consolidate", nodes=[KV, GQA], brain_index=[prior])
    assert data["merge_proposals"][0]["source"] == "kv"
    assert data["merge_proposals"][0]["target"] == "old"
    assert data["cross_links"][0]["source"] == "gqa"
    assert data["cross_links"][0]["target"] == "old"


def test_plan_honors_prerequisites_and_prioritizes_weaknesses(api):
    nodes = [
        dict(GQA, mastery="weak"),
        dict(KV, mastery="mastered"),
        dict(KV, id="other", mastery="vague"),
    ]
    edges = [{"source": "kv", "target": "gqa", "label": "前置"}]
    plan = request(api, "plan", nodes=nodes, edges=edges)
    assert [s["concept_id"] for s in plan["steps"]] == ["other", "kv", "gqa"]
    assert all(s["priority"] >= 1 and s["reason"] for s in plan["steps"])
    edges.append({"source": "gqa", "target": "kv", "label": "关联"})
    cycle = request(api, "plan", nodes=nodes, edges=edges)
    assert sorted(s["concept_id"] for s in cycle["steps"]) == ["gqa", "kv", "other"]


def model_api(handler):
    # Only the network boundary is replaced. Exercise the OpenAI SDK's actual protocol.
    client = AsyncOpenAI(
        api_key="private-key",
        max_retries=0,
        http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )
    return TestClient(create_app(model="study", client=client))


def completion(content):
    return httpx.Response(
        200,
        json={
            "id": "item",
            "object": "chat.completion",
            "created": 1,
            "model": "study",
            "choices": [
                {
                    "index": 0,
                    "message": {"content": content, "role": "assistant"},
                    "finish_reason": "stop",
                }
            ],
        },
    )


def test_model_health_and_one_validation_retry():
    calls = []

    def serve(req):
        assert req.method == "POST" and req.url.path.endswith("/chat/completions")
        body = json.loads(req.content)
        calls.append(body)
        if body.get("max_tokens") == 5:
            return completion("OK")
        messages = body["messages"]
        if len(messages) == 2:
            return completion('{"question": ""}')
        return completion('结果如下\n```json\n{"question":"如何验证缓存命中？"}\n```')

    with model_api(serve) as client:
        health = client.get("/api/health").json()
        assert health["mode"] == "model" and health["status"] == "ok"
        assert not calls
        result = client.post("/api/health/test").json()
        assert result["mode"] == "model" and result["status"] == "ok"
        assert (
            len(calls) == 1
            and calls[0]["max_tokens"] == 5
            and calls[0]["model"] == "study"
        )
        response = client.post("/api/agents/socratic/ask", json={"concept": KV}).json()
        assert response["question"] == "如何验证缓存命中？"
        assert response["trace"]["mode"] == "model"


@pytest.mark.parametrize(
    "bad",
    [
        "什么是缓存？为什么使用它？",
        "它是什么，又如何使用？",
        "请给出定义并解释如何实现？",
        "太长了" * 20 + "？",
        "这是一个回答。",
    ],
)
def test_critic_retries_multi_part_or_long_questions(bad):
    questions = iter([bad, "修改前缀后哪些缓存需要重算？"])
    with model_api(
        lambda req: completion(json.dumps({"question": next(questions)}))
    ) as client:
        response = client.post("/api/agents/socratic/ask", json={"concept": KV})
        assert response.json()["question"] == "修改前缀后哪些缓存需要重算？"


def graph_for_model(names, edges):
    return {
        "title": "背包学习",
        "nodes": [
            {
                "id": str(i),
                "title": name,
                "summary": name + "定义",
                "domain_tag": "算法",
            }
            for i, name in enumerate(names)
        ],
        "edges": [
            {"source": str(a), "target": str(b), "label": label}
            for a, b, label in edges
        ],
    }


@pytest.mark.parametrize(
    "invalid",
    [
        graph_for_model(["入门", "应用"], [(0, 1, "决定"), (1, 0, "影响")]),
        graph_for_model(["入门", "应用"], [(0, 1, "决定"), (0, 1, "影响")]),
        graph_for_model(["入门", "应用"], [(0, 1, "阅读顺序")]),
        graph_for_model(["入门", "应用"], [(0, 1, "enables")]),
        graph_for_model(["入门", "应用"], [(0, 1, "产生新的变体")]),
        graph_for_model(["01 背包", "0/1背包"], []),
        graph_for_model(["0-1 背包问题", "逆序遍历容量"], [(1, 0, "决定")]),
        graph_for_model(["01背包", "恰好装满背包"], [(1, 0, "衍生变体")]),
        graph_for_model([f"概念{i}" for i in range(11)], []),
    ],
)
def test_decomposer_retries_invalid_topology_titles_counts_and_labels(invalid):
    fixed = graph_for_model(
        ["01 背包", "逆序遍历容量", "恰好装满背包"],
        [(0, 1, "约束"), (0, 2, "衍生变体")],
    )
    answers = iter([invalid, fixed])
    with model_api(lambda req: completion(json.dumps(next(answers)))) as client:
        response = client.post(
            "/api/agents/decompose", json={"text": "01 背包的变体与实现"}
        )
        assert response.json()["edges"] == [
            dict(edge, relation_type="prerequisite", priority="core")
            for edge in fixed["edges"]
        ]


def test_substantial_material_needs_six_core_concepts():
    text = "\n".join(
        f"概念{i}：包括详细的定义、适用边界、推导过程和一个例子。" for i in range(20)
    )
    answers = iter(
        [graph_for_model([f"概念{i}" for i in range(size)], []) for size in [4, 7]]
    )
    with model_api(lambda req: completion(json.dumps(next(answers)))) as client:
        response = client.post("/api/agents/decompose", json={"text": text})
        assert len(response.json()["nodes"]) == 7


def test_model_cannot_merge_unknown_ids_or_send_long_notes():
    calls = []

    def serve(req):
        calls.append(json.loads(req.content))
        return completion(
            '{"merge_proposals":[{"source":"ghost","target":"old","reason":"同义"}],"cross_links":[]}'
        )

    with model_api(serve) as client:
        response = client.post(
            "/api/agents/consolidate",
            json={
                "nodes": [GQA],
                "brain_index": [
                    dict(KV, id="old", analogies=["secret-notes"], summary="摘要" * 400)
                ],
            },
        )
        assert response.status_code == 502
        assert len(calls) == 2 and "secret-notes" not in str(calls)
        assert "摘要" * 200 not in str(calls)


def test_model_cannot_ignore_dependency_order_or_invent_priorities():
    nodes = [dict(GQA, mastery="weak"), dict(KV, mastery="mastered")]
    edges = [{"source": "kv", "target": "gqa", "label": "前置"}]
    steps = [
        {"concept_id": "gqa", "priority": 1, "reason": "复习难点"},
        {"concept_id": "kv", "priority": 4, "reason": "复习基础"},
    ]

    def serve(req):
        return completion(json.dumps({"steps": steps}))

    with model_api(serve) as client:
        url = "/api/agents/plan"
        body = {"nodes": nodes, "edges": edges}
        assert client.post(url, json=body).status_code == 502
        steps.reverse()
        assert client.post(url, json=body).status_code == 200
        steps[0]["priority"] = 27
        assert client.post(url, json=body).status_code == 502


def test_decompose_keeps_explicit_title_and_refuses_dangling_model_edges():
    graph = {
        "title": "模型建议标题",
        "nodes": [dict(KV, domain_tag="推理")],
        "edges": [{"source": "kv", "target": "missing", "label": "错误引用"}],
    }

    def serve(req):
        return completion(json.dumps(graph))

    with model_api(serve) as client:
        url = "/api/agents/decompose"
        body = {"text": KV["summary"], "title": "用户标题"}
        assert client.post(url, json=body).status_code == 502
        graph["edges"].clear()
        assert client.post(url, json=body).json()["title"] == "用户标题"


def test_provider_errors_do_not_leak_secrets_or_fall_back():
    with model_api(
        lambda req: httpx.Response(401, json={"error": "private-key"})
    ) as client:
        health = client.post("/api/health/test")
        assert (
            health.json()["status"] == "degraded" and "private-key" not in health.text
        )
        response = client.post("/api/agents/analogy", json={"concept": KV})
        assert response.status_code == 502 and "private-key" not in response.text
        chunks = events(
            client.post("/api/agents/analogy?stream=true", json={"concept": KV})
        )
        assert chunks[-1]["error"] and "private-key" not in str(chunks)


def test_env_aliases_and_source_precedence(monkeypatch, tmp_path):
    monkeypatch.setattr("backend.main.PROJECT_ROOT", tmp_path, raising=False)
    for name in [
        "OPENAI_API_KEY",
        "OPENAI_MODEL",
        "OPENAI_BASE_URL",
        "LLM_API_KEY",
        "LLM_MODEL_ID",
        "LLM_BASE_URL",
    ]:
        monkeypatch.delenv(name, raising=False)
    (tmp_path / "backend").mkdir()
    (tmp_path / ".env").write_text(
        "LLM_API_KEY=test-key\nLLM_BASE_URL=http://localhost:1/v1\nLLM_MODEL_ID=root-model\n"
    )
    (tmp_path / "backend/.env").write_text(
        "LLM_MODEL_ID=backend-model\n", encoding="utf-8-sig"
    )
    with TestClient(configured_app()) as client:
        info = client.get("/api/health").json()
        assert info["model"] == "backend-model" and info["status"] == "ok"
        assert "test-key" not in str(info)
    monkeypatch.setenv("LLM_MODEL_ID", "shell-model")
    monkeypatch.setenv("OPENAI_MODEL", "openai-model")
    with TestClient(configured_app()) as client:
        assert client.get("/api/health").json()["model"] == "openai-model"


def test_invalid_service_url_does_not_disable_workspace(monkeypatch, tmp_path):
    monkeypatch.setattr("backend.main.PROJECT_ROOT", tmp_path)
    monkeypatch.setenv("MINDCANVAS_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setenv("OPENAI_MODEL", "study")
    monkeypatch.setenv("OPENAI_BASE_URL", "missing-scheme")
    with TestClient(configured_app()) as client:
        assert client.get("/api/health").json()["status"] == "degraded"
        assert client.get("/api/workspace").json() == {
            "workspace": None,
            "revision": None,
        }


def test_model_sse_streams_human_text_without_json_syntax():
    def serve(req):
        def chunk(text):
            data = {
                "id": "item",
                "object": "chat.completion.chunk",
                "created": 1,
                "model": "study",
                "choices": [
                    {"index": 0, "delta": {"content": text}, "finish_reason": None}
                ],
            }
            return f"data: {json.dumps(data)}\n\n"

        return httpx.Response(
            200,
            headers={"content-type": "text/event-stream"},
            text=(
                chunk('{"analogy":"像是翻页')
                + chunk('书签","counterexample":"不记忆全文"}')
                + "data: [DONE]\n\n"
            ),
        )

    with model_api(serve) as client:
        chunks = events(
            client.post("/api/agents/analogy?stream=true", json={"concept": KV})
        )
        assert chunks[0] == {"delta": "像是翻页"}
        assert chunks[-1]["result"]["counterexample"] == "不记忆全文"


def test_invalid_first_stream_is_cleared_before_retry():
    def serve(req):
        messages = json.loads(req.content)["messages"]
        text = (
            '{"comparison_note":"未完成"}'
            if len(messages) == 2
            else '{"label":"对照","comparison_note":"|维度|缓存|分组|"}'
        )
        chunk = {
            "id": "item",
            "object": "chat.completion.chunk",
            "created": 1,
            "model": "study",
            "choices": [
                {"index": 0, "delta": {"content": text}, "finish_reason": None}
            ],
        }
        return httpx.Response(
            200,
            headers={"content-type": "text/event-stream"},
            text=f"data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n",
        )

    with model_api(serve) as client:
        chunks = events(
            client.post(
                "/api/agents/analogy?stream=true", json={"concept": KV, "other": GQA}
            )
        )
        assert chunks[:3] == [
            {"delta": "未完成"},
            {"reset": True},
            {"delta": "|维度|缓存|分组|"},
        ]
        assert chunks[-1]["result"]["label"] == "对照"


def test_validation_retry_alternates_assistant_and_user_roles():
    captured = []

    def serve(req):
        messages = json.loads(req.content)["messages"]
        captured.append(messages)
        if len(messages) == 2:
            return completion('{"question": ""}')
        return completion('{"question": "修改前缀后缓存为何失效？"}')

    with model_api(serve) as client:
        response = client.post("/api/agents/socratic/ask", json={"concept": KV})
        assert response.status_code == 200
        assert response.json()["question"] == "修改前缀后缓存为何失效？"
    assert len(captured) == 2
    assert [m["role"] for m in captured[1]] == ["system", "user", "assistant", "user"]
    assert captured[1][2]["content"] == '{"question": ""}'


def test_model_json_parser_tolerates_intro_braces_and_latex_backslashes():
    raw = (
        r"说明：复杂度为 $O(\log n)$，示例 {note}。"
        + "\n```json\n"
        + r'{"analogy":"用 $\mathrm{dp}[j]$ 与 $a \cdot b$ 类比账本。","counterexample":"若 $\sum x_i$ 变化则失效。"}'
        + "\n```"
    )
    with model_api(lambda req: completion(raw)) as client:
        response = client.post("/api/agents/analogy", json={"concept": KV})
        assert response.status_code == 200
        body = response.json()
        assert r"\mathrm{dp}[j]" in body["analogy"]
        assert r"\cdot" in body["analogy"]
        assert r"\sum" in body["counterexample"]


def test_bare_math_commands_survive_valid_json_control_escapes():
    raw = (
        r'{"analogy":"$\frac{\beta}{\theta} \times \nabla \neq \rho$\n'
        r'$$\begin{matrix}0\end{matrix}$$","counterexample":"$\\frac{1}{2}$"}'
    )
    assert parse(raw) == {
        "analogy": (
            r"$\frac{\beta}{\theta} \times \nabla \neq \rho$" + "\n"
            r"$$\begin{matrix}0\end{matrix}$$"
        ),
        "counterexample": r"$\frac{1}{2}$",
    }
    valid = {"text": '前言\nnext\ttext\rrow\fback\bline "x" $\\frac{1}{2}$'}
    assert parse(json.dumps(valid)) == valid


def test_stream_preview_matches_final_math_including_split_escapes():
    raw = r'{"analogy":"\u4e2d$\frac{1}{2}\cdot \\beta \times \theta$"}'
    expected = r"中$\frac{1}{2}\cdot \beta \times \theta$"
    shown = ""
    for end in range(1, len(raw) + 1):
        part = parse(raw[:end], partial=True).get("analogy", "")
        assert part.startswith(shown) and expected.startswith(part)
        shown = part
    assert shown == expected == parse(raw)["analogy"]


@pytest.mark.parametrize(
    "first",
    [
        "",
        "  ",
        "private-diagnostic",
        '{"question":"","debug":"private-diagnostic"}',
        '{"question":{"debug":"private-diagnostic"}}',
    ],
)
def test_bad_completion_retries_keep_roles_and_omit_diagnostics(first):
    captured = []

    def serve(req):
        captured.append(json.loads(req.content)["messages"])
        return completion(
            first if len(captured) == 1 else '{"question":"缓存如何复用？"}'
        )

    with model_api(serve) as client:
        response = client.post("/api/agents/socratic/ask", json={"concept": KV})
        assert response.status_code == 200
    assert [m["role"] for m in captured[1]] == ["system", "user", "assistant", "user"]
    assert captured[1][2]["content"].strip()
    assert "private-diagnostic" not in str(captured[1])


def test_malformed_nontext_provider_content_is_a_safe_gateway_error():
    with model_api(lambda _: completion([{"bad": "private-diagnostic"}])) as client:
        response = client.post("/api/agents/socratic/ask", json={"concept": KV})
    assert response.status_code == 502
    assert "private-diagnostic" not in response.json()["detail"]


def test_local_consolidation_classifies_drafts_into_existing_brain_domains(api):
    draft = {
        "id": "paged",
        "title": "分页注意力",
        "summary": "将 KV Cache 按固定块分页管理，降低推理显存碎片。",
        "domain_tag": "对话摘录",
    }
    alias_draft = {
        "id": "bp_alias",
        "title": "反向传播（BP）",
        "summary": "按链式法则反向传递误差。",
        "domain_tag": "学习笔记",
    }
    brain = [
        {**KV, "domain_tag": "推理优化"},
        {
            "id": "bp_old",
            "title": "反向传播算法",
            "summary": "计算各层参数梯度。",
            "domain_tag": "深度学习",
        },
    ]
    data = request(api, "consolidate", nodes=[draft, alias_draft], brain_index=brain)
    assert data["merge_proposals"][0]["source"] == "bp_alias"
    assert data["merge_proposals"][0]["target"] == "bp_old"
    assert data["domain_proposals"] == [
        {
            "concept_id": "paged",
            "domain_tag": "推理优化",
            "reason": data["domain_proposals"][0]["reason"],
        }
    ]


def test_model_consolidation_rejects_unknown_domain_proposal_ids():
    with model_api(
        lambda req: completion(
            json.dumps(
                {
                    "merge_proposals": [],
                    "cross_links": [],
                    "domain_proposals": [
                        {
                            "concept_id": "ghost",
                            "domain_tag": "推理优化",
                            "reason": "不存在的节点",
                        }
                    ],
                }
            )
        )
    ) as client:
        response = client.post(
            "/api/agents/consolidate",
            json={"nodes": [GQA], "brain_index": [{**KV, "id": "old"}]},
        )
        assert response.status_code == 502


def test_local_consolidation_with_long_saved_domain_keeps_valid_links(api):
    old = dict(KV, domain_tag="超长的历史分类" * 5)
    result = request(api, "consolidate", nodes=[GQA], brain_index=[old])
    assert result["cross_links"][0]["target"] == "kv"
    assert result["domain_proposals"] == []


@pytest.mark.parametrize("duplicate", ["nodes", "brain_index"])
def test_consolidation_rejects_ambiguous_input_ids(api, duplicate):
    payload = {"nodes": [GQA], "brain_index": [KV]}
    payload[duplicate] *= 2
    assert api.post("/api/agents/consolidate", json=payload).status_code == 422


MERGE = {"source": "gqa", "target": "kv", "reason": "同义"}
LINK = {"source": "gqa", "target": "kv", "label": "共享键值"}
DOMAIN = {"concept_id": "gqa", "domain_tag": "推理优化", "reason": "与缓存关联"}


@pytest.mark.parametrize(
    "bad",
    [
        {"merge_proposals": [MERGE], "domain_proposals": [DOMAIN]},
        {"merge_proposals": [MERGE], "cross_links": [LINK]},
        {"cross_links": [LINK, LINK]},
        {"cross_links": [dict(LINK, label=" ")]},
        {"domain_proposals": [DOMAIN, DOMAIN]},
    ],
)
def test_conflicting_consolidation_proposals_trigger_one_correction(bad):
    fixed = {"merge_proposals": [], "cross_links": [LINK], "domain_proposals": [DOMAIN]}
    replies = iter([{"merge_proposals": [], "cross_links": [], **bad}, fixed])
    with model_api(lambda _: completion(json.dumps(next(replies)))) as client:
        response = client.post(
            "/api/agents/consolidate", json={"nodes": [GQA], "brain_index": [KV]}
        )
    assert response.status_code == 200
    for field, value in fixed.items():
        assert response.json()[field] == value


def test_unchanged_domain_proposals_are_omitted_without_losing_other_proposals():
    answer = {
        "merge_proposals": [],
        "cross_links": [LINK],
        "domain_proposals": [DOMAIN],
    }
    with model_api(lambda _: completion(json.dumps(answer))) as client:
        response = client.post(
            "/api/agents/consolidate",
            json={"nodes": [dict(GQA, domain_tag="推理优化")], "brain_index": [KV]},
        )
    assert response.status_code == 200
    assert response.json()["cross_links"] == [LINK]
    assert response.json()["domain_proposals"] == []
