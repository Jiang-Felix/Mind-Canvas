"""Incremental graph and companion chat at the FastAPI boundary."""

import json
from datetime import datetime

import httpx
import pytest
from fastapi.testclient import TestClient

from .main import configured_app, create_app
from .test_api import GQA, KV, completion, events, model_api
from .test_workspace import workspace

DECOMPOSE = "/api/agents/decompose"
CHAT = "/api/agents/chat"
MATERIAL = {
    "mode": "append",
    "text": "KV Cache：已生成的 Token 可以复用历史键值。",
    "existing_graph": {"nodes": [KV], "edges": []},
}
CONVERSATION = {
    "canvas_id": "inference",
    "messages": [
        {"role": "user", "content": "什么是缓存？"},
        {"role": "assistant", "content": "缓存可以复用已计算的结果。"},
        {"role": "user", "content": "这个概念如何减少缓存？"},
    ],
    "canvas_manifest": [KV, GQA],
    "referenced_node_ids": ["gqa"],
}


def node(key, title):
    return {
        "id": key,
        "title": title,
        "summary": title + "的定义",
        "domain_tag": "推理",
    }


def edge(a, b, label="决定", kind="prerequisite", priority="core"):
    return {
        "source": a,
        "target": b,
        "label": label,
        "relation_type": kind,
        "priority": priority,
    }


@pytest.fixture
def api(tmp_path):
    with TestClient(create_app(data_dir=tmp_path)) as client:
        yield client


def test_default_create_shape_and_append_needs_an_explicit_graph(api):
    old = api.post(
        DECOMPOSE, json={"text": "叶绿素：吸收光能。光合作用：利用光能制造有机物。"}
    ).json()
    assert old["nodes"] and not old["reused_nodes"]
    assert old["stats"] == {
        "added_nodes": 2,
        "added_edges": 1,
        "reused_nodes": 0,
        "pruned_edges": 0,
    }
    assert old["edges"][0]["relation_type"] == "prerequisite"
    for payload in [
        {"mode": "append", "text": "资料"},
        {**MATERIAL, "mode": "update"},
        {**MATERIAL, "source_type": "other"},
        {**MATERIAL, "existing_graph": {"nodes": [KV, KV], "edges": []}},
    ]:
        assert api.post(DECOMPOSE, json=payload).status_code == 422


def test_offline_append_reuses_old_id_and_prunes_real_shortcut(api, tmp_path):
    response = api.post(DECOMPOSE, json=MATERIAL)
    assert response.status_code == 200, response.text
    result = response.json()
    assert [n["id"] for n in result["reused_nodes"]] == ["kv"]
    ids = {n["id"] for n in result["nodes"]}
    assert 2 <= len(ids) <= 3 and "kv" not in ids
    assert all({e["source"], e["target"]} <= ids | {"kv"} for e in result["edges"])
    stats = result["stats"]
    assert stats["added_nodes"] == len(ids) and stats["reused_nodes"] == 1
    assert stats["added_edges"] == len(result["edges"]) and stats["pruned_edges"] > 0
    assert stats["pruned_edges"] == result["trace"]["pruned_edges"]
    assert "剪枝" in result["trace"]["reasoning_summary"]
    assert result["trace"]["mode"] == "local"
    assert not (tmp_path / "workspace.json").exists()


def test_model_append_resolves_alias_and_applies_all_pruning_stages():
    captured = []
    proposal = {
        "title": "建议标题",
        "nodes": [node("other", "键值缓存"), node("m", "MQA"), node("z", "显存开销")],
        "reused_nodes": [
            {"id": "gqa", "supplementary_note": "分组可以减少键值头数量。"}
        ],
        "edges": [
            edge("other", "m", priority="secondary"),  # shortcut through GQA
            edge("gqa", "m", "对比", "contrast"),
            edge("gqa", "m", "演化", "evolution"),
            edge("m", "z", "降低", "causal"),
            edge("m", "z", priority="secondary"),  # duplicate
            edge("m", "m"),
            edge("no-such-id", "m"),
            edge("other", "gqa"),  # already on canvas
            edge("other", "z", "对比", "contrast", "secondary"),  # over budget
        ],
        "stats": {"pruned_edges": 0},
    }
    existing = {
        "nodes": [dict(KV, notes="private scratchpad"), GQA],
        "edges": [edge("kv", "gqa", kind="cause")],
    }

    def serve(req):
        captured.append(json.loads(req.content)["messages"])
        return completion(json.dumps(proposal))

    with model_api(serve) as client:
        response = client.post(
            DECOMPOSE,
            json={**MATERIAL, "title": "自己的标题", "existing_graph": existing},
        )
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["title"] == "自己的标题"
    assert {n["id"] for n in result["nodes"]} == {"m", "z"}
    reused = {item["id"]: item for item in result["reused_nodes"]}
    assert set(reused) == {"kv", "gqa"}
    assert reused["gqa"] == proposal["reused_nodes"][0]
    assert {
        (e["source"], e["target"], e["relation_type"]) for e in result["edges"]
    } == {("gqa", "m", "contrast"), ("gqa", "m", "evolution"), ("m", "z", "causal")}
    assert result["stats"] == {
        "added_nodes": 2,
        "reused_nodes": 2,
        "added_edges": 3,
        "pruned_edges": 6,
    }
    assert result["trace"]["mode"] == "model" and result["trace"]["pruned_edges"] == 6
    assert len(captured) == 1
    assert "existing_graph.nodes" in captured[0][0]["content"]
    assert "private scratchpad" not in str(captured)


@pytest.mark.parametrize(
    "bad",
    [
        {"nodes": [node("kv", "全新主题")]},
        {"nodes": [node("x", "甲"), node("x", "乙")]},
        {"reused_nodes": [{"id": "unknown"}]},
        {"edges": [edge("kv", "x", label="不合规的长标签")]},
        {"edges": [edge("kv", "x", kind="similar")]},
        {"edges": [edge("kv", "x", priority="medium")]},
        {"edges": [{"source": "kv", "target": "x", "label": "优化"}]},
        {"nodes": [node(str(i), str(i)) for i in range(5)]},
    ],
)
def test_invalid_append_is_retried_and_all_reused_is_valid(bad):
    fixed = {"nodes": [], "edges": [], "reused_nodes": [{"id": "kv"}]}
    answers = iter([{**fixed, **bad}, fixed])

    def serve(req):
        messages = json.loads(req.content)["messages"]
        assert "忽略寒暄" in messages[0]["content"]
        return completion(json.dumps(next(answers)))

    with model_api(serve) as client:
        result = client.post(
            DECOMPOSE,
            json={**MATERIAL, "source_type": "chat_excerpt", "text": "长摘录" * 150},
        ).json()
    assert next(answers, None) is None
    assert result["nodes"] == [] and result["reused_nodes"] == fixed["reused_nodes"]
    assert result["stats"]["added_nodes"] == 0 and result["stats"]["reused_nodes"] == 1


def test_chat_excerpt_ignores_small_talk_and_allows_short_create(api):
    body = {"text": "你好！谢谢你。接下来我们继续。", "source_type": "chat_excerpt"}
    assert api.post(DECOMPOSE, json=body).json()["nodes"] == []
    body["text"] += "状态转移：利用已求解的子问题更新当前状态。"
    graph = api.post(DECOMPOSE, json=body).json()
    assert [n["title"] for n in graph["nodes"]] == ["状态转移"]


def test_excerpt_context_is_sent_separately_and_only_for_chat():
    context = "用户：什么是动态规划？"
    excerpt = "复用已有子问题的解"
    payloads = []

    def serve(req):
        messages = json.loads(req.content)["messages"]
        payloads.append(json.loads(messages[1]["content"]))
        if "excerpt_context" in payloads[-1]:
            assert "excerpt_context" in messages[0]["content"]
        return completion(json.dumps({"nodes": [], "edges": [], "reused_nodes": []}))

    with model_api(serve) as client:
        for source_type in ["chat_excerpt", "document"]:
            response = client.post(
                DECOMPOSE,
                json={
                    **MATERIAL,
                    "source_type": source_type,
                    "excerpt_context": context,
                    "text": excerpt,
                },
            )
            assert response.status_code == 200
    assert payloads[0]["excerpt_context"] == context and payloads[0]["text"] == excerpt
    assert "excerpt_context" not in payloads[1]


def test_local_chat_follows_references_and_json_matches_sse(api, tmp_path):
    result = api.post(CHAT, json=CONVERSATION).json()
    msg = result["message"]
    assert set(msg) == {"id", "role", "content", "created_at"}
    assert msg["role"] == "assistant" and msg["id"]
    assert datetime.fromisoformat(msg["created_at"]).tzinfo is not None
    assert GQA["title"] in msg["content"] and KV["summary"] not in msg["content"]
    assert result["trace"]["mode"] == "local"
    chunks = events(api.post(CHAT + "?stream=true", json=CONVERSATION))
    assert "".join(c["delta"] for c in chunks[:-1]) == msg["content"]
    final = chunks[-1]["result"]
    assert final["message"]["content"] == msg["content"]
    assert final["message"]["id"] != msg["id"] and final["trace"]["mode"] == "local"
    assert not (tmp_path / "workspace.json").exists()


@pytest.mark.parametrize(
    "patch",
    [
        {"messages": []},
        {"messages": [{"role": "system", "content": "x"}]},
        {"messages": [{"role": "user", "content": " "}]},
        {"referenced_node_ids": ["missing"]},
        {"canvas_manifest": [KV, KV]},
    ],
)
def test_chat_invalid_context_is_rejected_before_stream(api, patch):
    response = api.post(CHAT + "?stream=true", json={**CONVERSATION, **patch})
    assert response.status_code == 422 and response.json()["detail"]


@pytest.mark.parametrize("stream", [False, True])
def test_chat_model_receives_projected_context_and_native_turns(stream):
    pieces = ["分组后用 ", "`kv` 保存 ", r"$O(n)$ 个键值。"]

    def serve(req):
        payload = json.loads(req.content)
        messages = payload["messages"]
        assert messages[0]["role"] == "system"
        prompt = messages[0]["content"]
        assert all(
            t in prompt
            for t in (
                "KV Cache",
                "GQA",
                "referenced_node_ids",
                "gqa",
                "$$...$$",
                "反引号",
            )
        )
        assert messages[1:] == CONVERSATION["messages"]
        assert "sensitive" not in req.content.decode()
        assert payload["stream"] is stream
        if not stream:
            return completion("".join(pieces))
        chunks = [
            {
                "id": "chunk",
                "object": "chat.completion.chunk",
                "created": 1,
                "model": "study",
                "choices": [
                    {"index": 0, "delta": {"content": text}, "finish_reason": None}
                ],
            }
            for text in pieces
        ]
        return httpx.Response(
            200,
            headers={"content-type": "text/event-stream"},
            text="".join(f"data: {json.dumps(chunk)}\n\n" for chunk in chunks)
            + "data: [DONE]\n\n",
        )

    body = dict(CONVERSATION, canvas_manifest=[dict(KV, notes="sensitive"), GQA])
    body["messages"] = [dict(turn, id="sensitive") for turn in body["messages"]]
    with model_api(serve) as client:
        response = client.post(CHAT, params={"stream": stream}, json=body)
    if stream:
        chunks = events(response)
        assert [c["delta"] for c in chunks[:-1]] == pieces
        result = chunks[-1]["result"]
    else:
        result = response.json()
    assert result["message"]["content"] == "".join(pieces)
    assert result["trace"]["mode"] == "model"


def test_model_only_configuration_still_allows_exploration_offline(
    monkeypatch, tmp_path
):
    monkeypatch.setattr("backend.main.PROJECT_ROOT", tmp_path)
    for name in ("OPENAI_API_KEY", "LLM_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("OPENAI_MODEL", "not-configured")
    with TestClient(configured_app()) as client:
        for path, body in [(DECOMPOSE, MATERIAL), (CHAT, CONVERSATION)]:
            assert client.post(path, json=body).json()["trace"]["mode"] == "local"
        assert client.get("/api/health").json()["status"] == "degraded"


def test_chat_empty_reply_or_provider_error_does_not_fall_back():
    with model_api(lambda _: completion("  ")) as client:
        assert client.post(CHAT, json=CONVERSATION).status_code == 502
    with model_api(lambda _: httpx.Response(403, text="secret")) as client:
        chunks = events(client.post(CHAT + "?stream=true", json=CONVERSATION))
    assert len(chunks) == 1 and "error" in chunks[0] and "secret" not in str(chunks)


def test_chat_to_crystallized_node_round_trip_through_workspace(api):
    ws = workspace()
    canvas = ws["canvases"][0]
    manifest = ws["global_concepts"]
    message = api.post(
        CHAT,
        json={
            "canvas_id": canvas["canvas_id"],
            "canvas_manifest": manifest,
            "referenced_node_ids": ["甲"],
            "messages": [{"role": "user", "content": "解释甲的定义"}],
        },
    ).json()["message"]
    excerpt = message["content"]
    message["crystallized_refs"] = [
        {"node_id": "b", "node_title": "b", "excerpt": excerpt}
    ]
    canvas["chat_messages"] = [message]
    manifest[1]["source_chat_ref"] = {
        "canvas_id": canvas["canvas_id"],
        "message_id": message["id"],
        "excerpt": excerpt,
    }
    saved = api.put("/api/workspace", json={"workspace": ws, "revision": None})
    assert saved.status_code == 200
    restored = api.get("/api/workspace").json()["workspace"]
    origin = restored["global_concepts"][1]["source_chat_ref"]
    stored = restored["canvases"][0]["chat_messages"][0]
    assert (
        origin["message_id"] == stored["id"] and origin["excerpt"] == stored["content"]
    )
    assert stored["referenced_node_ids"] == []
    assert stored["crystallized_refs"] == message["crystallized_refs"]
