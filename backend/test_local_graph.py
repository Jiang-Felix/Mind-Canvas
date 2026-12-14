"""Offline exercises for incremental extraction and canvas chat. No API or files."""

import pytest

from . import local
from .decomposition import graph_result, resolve_increment
from .schemas import ChatRequest, Graph, IncrementalGraph, Material
from .taxonomy import titles_equivalent

PACK = {"id": "n1", "title": "01 背包问题", "summary": "每件物品只能取一次。"}
CACHE = {"id": "n2", "title": "KV Cache 机制", "summary": "缓存键和值。"}


def append(text, nodes=(PACK, CACHE), source_type="document"):
    source = Material(
        text=text,
        mode="append",
        source_type=source_type,
        existing_graph={"nodes": list(nodes), "edges": []},
    )
    before = source.model_dump()
    graph = local.decompose(source)
    assert isinstance(graph, IncrementalGraph)
    assert source.model_dump() == before
    return graph_result(source, resolve_increment(source, graph))


@pytest.mark.parametrize(
    ("material", "reused"),
    [
        ("0/1背包：每件物品只能选一次，容量有限。", "n1"),
        ("键值缓存：复用历史计算。", "n2"),
    ],
)
def test_short_append_matches_aliases_and_exercises_pruning(material, reused):
    result = append(material)
    assert result["reused_nodes"] == [{"id": reused, "supplementary_note": material}]
    new_ids = {node["id"] for node in result["nodes"]}
    assert len(new_ids) == len(result["nodes"]) == 2
    assert not new_ids & {"n1", "n2"}
    assert result["stats"]["pruned_edges"] >= 1
    assert {e["target"] for e in result["edges"]} == new_ids
    assert any(e["source"] == reused for e in result["edges"])


def test_keywords_choose_existing_parent_and_preserve_material_definitions():
    basics = {"id": "n3", "title": "图论", "summary": "关注图中的顶点和边。"}
    result = append(
        "有向图是图论中区分边方向的图。入度是进入顶点的边数。出度是从顶点出发的边数。",
        [CACHE, basics],
    )
    assert [r["id"] for r in result["reused_nodes"]] == ["n3"]
    assert [n["title"] for n in result["nodes"]] == ["有向图", "入度", "出度"]
    assert result["nodes"][2]["id"] != "n3"
    assert any(e["source"] == "n3" for e in result["edges"])


def test_distinct_punctuation_and_unrelated_material():
    c = {"id": "c", "title": "C", "summary": "过程式编程语言"}
    result = append("C++ 是一种多范式语言。", [c])
    assert not result["reused_nodes"]
    assert result["nodes"][0]["title"] == "C++"


def test_create_still_uses_the_original_graph_and_handles_empty_subjects():
    graph = local.decompose(
        Material(text=":无主题\n叶绿素：吸收光能。光合作用：利用光能制造有机物。")
    )
    assert isinstance(graph, Graph)
    assert all(node.title.strip() for node in graph.nodes)
    assert [(e.source, e.target) for e in graph.edges] == [("n2", "n3")]


@pytest.mark.parametrize(
    "text",
    [
        "用户：你好！助手：你好，有什么问题？用户：谢谢。助手：不客气。",
        "User: Hi!\nAssistant: Hello!\nUser: Thanks!",
        "助手：接下来我们讲一下。用户：我没听懂。助手：刚才说错了。用户：好的。",
        "用户：KV Cache 是什么意思？",
    ],
)
def test_small_talk_does_not_create_a_placeholder_or_reuse_a_question_topic(text):
    result = append(text, source_type="chat_excerpt")
    assert not result["nodes"] and not result["edges"] and not result["reused_nodes"]


def test_excerpt_only_keeps_final_definition_no_padding():
    text = (
        "用户：你好。助手：01 背包是可以重复取物品的问题。用户：不对！"
        "助手：抱歉，刚才说错了。正确的是，01 背包每件物品只能取一次。"
        "逆序遍历容量是为了避免重复选取。用户：谢谢。"
    )
    result = append(text, source_type="chat_excerpt")
    assert result["reused_nodes"] == [
        {"id": "n1", "supplementary_note": "01 背包每件物品只能取一次。"}
    ]
    assert [n["title"] for n in result["nodes"]] == ["逆序遍历容量"]
    assert result["edges"][0]["source"] == "n1"


def test_new_chat_excerpt_ignores_chatter_and_caps_core_concepts():
    text = "你好！\n" + "\n".join(f"概念{i}：定义{i}。" for i in range(8))
    graph = local.decompose(Material(text=text, source_type="chat_excerpt"))
    assert isinstance(graph, IncrementalGraph)
    assert [n.title for n in graph.nodes] == [f"概念{i}" for i in range(4)]


def answer(question, references=(), manifest=(PACK, CACHE), history=()):
    request = ChatRequest(
        canvas_id="lesson",
        messages=[*history, {"role": "user", "content": question}],
        canvas_manifest=list(manifest),
        referenced_node_ids=list(references),
    )
    return local.chat(request).content


def test_explicit_references_override_implicit_topics_and_use_math_and_code():
    response = answer("KV Cache 会怎么实现？", ["n1"])
    assert "01 背包" in response and "KV Cache" not in response
    assert "`dp[j]`" in response and "$w_i$" in response
    both = answer("对照一下", ["n1", "n2"])
    assert PACK["summary"] in both and CACHE["summary"] in both


def test_chat_finds_topics_and_resolves_followup_without_a_model():
    history = [{"role": "user", "content": "说说键值缓存。"}]
    response = answer("再举个例子。", history=history)
    assert CACHE["title"] in response and "01 背包" not in response
    assert "本地演示" in response
    assert "没有概念" in answer("解释一下", manifest=[])


@pytest.mark.parametrize(
    ("starter", "titles"),
    [
        ("什么是动态规划？用 01 背包举例。", {"动态规划", "01 背包"}),
        ("KV Cache 为什么能加速推理？", {"KV Cache", "自回归生成"}),
        (
            "图的广度优先搜索和深度优先搜索有什么区别？",
            {"广度优先搜索", "深度优先搜索"},
        ),
    ],
)
def test_blank_canvas_starters_form_reusable_graphs(starter, titles):
    message = answer(starter, manifest=[])
    assert "本地演示" in message and "**" in message and "$" in message
    graph = append(message, nodes=[], source_type="chat_excerpt")
    cards = graph["nodes"]
    assert titles <= {n["title"] for n in cards}
    assert 2 <= len(cards) <= 4 and graph["edges"]
    assert all("本地演示" not in n["summary"] for n in cards)
    repeat = append(message, nodes=cards, source_type="chat_excerpt")
    assert not repeat["nodes"]
    assert {n["id"] for n in repeat["reused_nodes"]} == {n["id"] for n in cards}

    followup = answer(
        "能再举一个具体的例子吗？",
        manifest=[],
        history=[
            {"role": "user", "content": starter},
            {"role": "assistant", "content": message},
        ],
    )
    assert followup != message and any(name in followup for name in titles)
    combined = f"用户：{starter}\n助手：{message}\n用户：再举个例子。\n助手：{followup}"
    result = append(combined, nodes=[], source_type="chat_excerpt")
    assert titles <= {n["title"] for n in result["nodes"]}
    assert all(
        "用户：" not in n["summary"] and "助手：" not in n["summary"]
        for n in result["nodes"]
    )


def test_named_generic_topic_and_followup_do_not_require_a_manifest():
    first = answer("什么是二分查找？", manifest=[])
    assert "有序" in first and "二分查找" in first
    second = answer(
        "再举个例子", manifest=[], history=[{"role": "assistant", "content": first}]
    )
    assert "二分查找" in second and second != first
    assert "有序" in answer("二分查找是怎么工作的？", manifest=[CACHE])


def test_selection_gets_only_its_subject_from_surrounding_answer():
    text = "每件物品至多取一次"
    context = (
        "用户：解释动态规划\n助手：**动态规划**：复用子问题。\n**01 背包**："
        + text
        + "。"
    )
    data = Material(text=text, source_type="chat_excerpt", excerpt_context=context)
    graph = local.decompose(data)
    assert [(n.title, n.summary) for n in graph.nodes] == [("01 背包", text)]
    repeated = local.decompose(
        Material(
            text=text,
            source_type="chat_excerpt",
            excerpt_context=context,
            mode="append",
            existing_graph={"nodes": [PACK], "edges": []},
        )
    )
    assert not repeated.nodes and repeated.reused_nodes[0].id == "n1"
    assert repeated.reused_nodes[0].supplementary_note == text


@pytest.mark.parametrize(
    "fragment",
    [
        "通过保存子问题的结果来减少重复计算",
        "避免同一个物品被选取多次",
        "逐层访问相邻顶点",
    ],
)
def test_incomplete_but_meaningful_selections_are_retained(fragment):
    result = local.decompose(Material(text=fragment, source_type="chat_excerpt"))
    assert len(result.nodes) == 1 and result.nodes[0].summary == fragment


@pytest.mark.parametrize(
    "text",
    ["谢谢你的详细回答。", "能否再解释一次？", "好的，我明白了。", "再举个例子吧。"],
)
def test_background_alone_cannot_create_a_card(text):
    data = Material(
        text=text,
        source_type="chat_excerpt",
        excerpt_context="KV Cache：保存历史键和值。",
    )
    assert not local.decompose(data).nodes


def test_empty_canvas_uses_user_provided_definition_without_inventing_an_answer():
    message = answer("熵是描述不确定性的量。", manifest=[])
    assert "不确定性" in message
    result = append(message, nodes=[], source_type="chat_excerpt")
    assert [item["title"] for item in result["nodes"]] == ["熵"]


def test_non_answer_guidance_cannot_be_crystallized_as_a_fact():
    response = answer("解释一下", manifest=[])
    assert not append(response, nodes=[], source_type="chat_excerpt")["nodes"]


def test_pronoun_resolves_to_previous_custom_subject():
    data = Material(
        text="它描述的是随机变量的不确定程度",
        source_type="chat_excerpt",
        excerpt_context="用户：什么是信息熵？",
    )
    assert local.decompose(data).nodes[0].title == "信息熵"


def test_followup_can_use_the_only_card_without_a_reference_id():
    response = answer("再举一个例子", manifest=[PACK])
    assert "01 背包" in response and "dp[4]" in response


def test_excerpt_uses_nearest_paragraph_before_gap_in_rendered_selection():
    context = "**动态规划**：保存并复用子问题。\n\n**一维状态转移**：用\n…\n。\n\n**逆序遍历容量**：从大到小更新。"
    fragment = "容量下的最大价值"
    data = Material(text=fragment, source_type="chat_excerpt", excerpt_context=context)
    graph = local.decompose(data)
    assert [(n.title, n.summary) for n in graph.nodes] == [("一维状态转移", fragment)]


def test_generic_material_does_not_inherit_an_unrelated_question_topic():
    data = Material(
        text="叶绿素吸收光能并参与光反应",
        source_type="chat_excerpt",
        excerpt_context="什么是动态规划？",
    )
    assert local.decompose(data).nodes[0].title.startswith("叶绿素")


def test_prose_headings_and_adverbial_clauses_extract_clean_concepts_and_domains():
    text = (
        "# 学习笔记\n"
        "## 概述\n"
        "本文整理深度学习训练中的核心方法。\n"
        "## 1. 反向传播（Backpropagation）\n"
        "在深度学习中，反向传播算法通过链式法则计算每层参数的梯度。\n"
        "我们通常将其与优化器配合使用。\n"
        "## 2. 梯度下降法\n"
        "当损失函数可微时，梯度下降沿负梯度方向迭代更新参数。\n"
        "## 总结\n"
    )
    graph = local.decompose(Material(text=text))
    assert isinstance(graph, Graph)
    titles = [n.title for n in graph.nodes]
    assert "概述" not in titles and "总结" not in titles and "我们" not in titles
    assert any("反向传播" in t for t in titles)
    assert any("梯度下降" in t for t in titles)
    assert all(n.domain_tag == "深度学习" for n in graph.nodes if "反向传播" in n.title or "梯度下降" in n.title)


def test_bilingual_and_suffix_equivalents_merge_while_contrasts_stay_separate():
    bp = {"id": "bp", "title": "反向传播", "summary": "通过链式法则计算梯度。"}
    bfs = {"id": "bfs", "title": "广度优先搜索", "summary": "按队列逐层遍历图。"}
    result = append(
        "反向传播 (BP)：计算神经网络梯度。\n深度优先搜索 (DFS)：沿一条分支深入回溯。",
        nodes=[bp, bfs],
        source_type="chat_excerpt",
    )
    assert [r["id"] for r in result["reused_nodes"]] == ["bp"]
    assert [n["title"] for n in result["nodes"]] == ["深度优先搜索 (DFS)"]
    assert result["nodes"][0]["domain_tag"] == "图论算法"


@pytest.mark.parametrize(
    "prior,new",
    [
        ("梯度下降（批量）", "梯度下降（随机）"),
        ("线性回归（监督学习）", "决策树（监督学习）"),
        ("动态规划", "状态压缩（动态规划）"),
    ],
)
def test_parenthetical_qualifiers_do_not_merge_distinct_cards(prior, new):
    assert not titles_equivalent(prior, new)
    existing = {"id": "old", "title": prior, "summary": "旧概念"}
    result = append(
        f"{new}：新概念的定义与适用范围。", nodes=[existing], source_type="chat_excerpt"
    )
    assert [node["title"] for node in result["nodes"]] == [new]


@pytest.mark.parametrize(
    "prior,new",
    [
        ("支持向量机", "支持向量机（SVM）"),
        ("Support Vector Machine (SVM)", "SVM"),
        ("Linear regression", "线性回归（Linear regression）"),
        ("散列表", "哈希表（散列表）"),
    ],
)
def test_valid_parenthetical_aliases_keep_matching(prior, new):
    assert titles_equivalent(prior, new)
