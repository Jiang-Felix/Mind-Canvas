"""Deterministic offline exercises. No network calls, grading or automatic changes."""

import re
from heapq import heappop, heappush

from .lessons import LESSONS, lesson_for
from .schemas import (
    KNAPSACK_LINKS,
    Analogy,
    Ask,
    ChatReply,
    ChatRequest,
    Comparison,
    Concept,
    Consolidate,
    CrossLink,
    Evaluate,
    Explain,
    Feedback,
    Graph,
    GraphEdge,
    IncrementalGraph,
    Material,
    Merge,
    Node,
    Plan,
    Prerequisite,
    Proposals,
    Question,
    ReusedNode,
    ReviewPath,
    ReviewStep,
    topic_key,
)
from .taxonomy import (
    ALIASES,
    classify_for_brain,
    clean_heading,
    extract_subject,
    infer_domain,
    is_boilerplate_heading,
    is_non_concept_subject,
    key,
    shared_relation_label,
    titles_equivalent,
)

# Each entry maps the sample canvas's terminology to an exercise and its boundary.
EXERCISES = {
    "自回归": (
        "像走一条每到路口才能展开下一段的地图。你刚选的方向，也会改变下一步能看到的路线。",
        "如果整条路线早就画好，之后只是按顺序显示，并没有用上一步的结果预测下一步。",
        "如果把刚生成的词替换掉，为什么后面一整段话都可能改变？",
    ),
    "自注意力": (
        "像在同一场讨论里，每个人按自己的问题，给大家的发言分配权重，再综合成自己的笔记。",
        "如果每个人都只抄自己的发言，就没有从其他位置吸收信息。",
        "两个相同的词出现在不同上下文里，经过自注意力后的表示还会一样吗？",
    ),
    "kv": (
        "像图书馆保留了前面每本书的索引卡和内容摘要。带着新问题来，只要对照已有的索引卡，再补上新书的卡片。",
        "缓存不是直接存储问题的答案。新问题仍要和历史索引逐一比对，卡片也会占用空间。",
        "修改提示词首字后，为什么后续位置的键和值可能需要重算？",
    ),
    "mqa": (
        "像不同记者共用同一份受访人员名单和资料库，每人仍然可以提出不同的问题。",
        "共享的是键和值。若所有记者连问题也完全相同，就无法体现各查询头的差异。",
        "共享了所有键和值，为什么不同查询头仍然可以关注不同的位置？",
    ),
    "gqa": (
        "像把读书会分成几个小组。组内共用一套索引和书摘，组员各问各的问题，其他组可以使用不同的资料。",
        "如果每人都保留独立的一整套资料，就失去了分组共享带来的缓存节省。",
        "固定查询头数时，把组数从一组增到每个头一组，缓存大小会怎样变化？",
    ),
    "词嵌入": (
        "像把词典里的编号换成地图上的坐标。坐标之间的距离和方向可以用来比较词的特征。",
        "词典的页码也能用数字表示，但相邻页码并不保证两个词的语义相似。",
        "如果把每个词的字典序号直接当作它的向量，会引入怎样的人为远近关系？",
    ),
    "因果掩码": (
        "像读推理小说时用纸盖住后面的段落，推断下一步时只能查阅已经读过的线索。",
        "把答案读完后再遮住书页，无法消除之前已经获得的信息。",
        "训练时已经拿到了整段文本，为什么预测下一词时还要遮住未来位置？",
    ),
}

def compact(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[: limit - 1] + "…"


LOCAL_LINKS = {
    ("叶绿素", "光合作用"): "支持",
    ("自回归", "kv"): "驱动",
    ("自注意力", "kv"): "提供键值",
    ("kv", "mqa"): "推动优化",
    ("kv", "gqa"): "推动优化",
    ("词嵌入", "自注意力"): "提供输入",
    ("动态规划", "01背包"): "求解",
    ("01背包", "一维状态转移"): "推导",
    ("kv", "缓存开销"): "产生",
    ("广度优先搜索", "无权最短路径"): "求解",
    ("哈希表", "哈希冲突"): "引出",
    **{("01背包", detail): label for detail, label in KNAPSACK_LINKS.items()},
}


def lesson_key(title: str) -> str:
    cleaned = topic_key(title)
    return cleaned if cleaned in KNAPSACK_LINKS or cleaned == "01背包" else key(title)


def concept_key(title: str) -> str:
    # Match known aliases while keeping punctuation-sensitive titles (C and C++) distinct.
    alias = key(title)
    return alias if alias in ALIASES else topic_key(title)


def lesson_edges(nodes: list[Concept]) -> list[Prerequisite]:
    # Prefer established dependencies. Only infer further links from explicit references.
    indexed = {lesson_key(n.title): n for n in nodes}
    links = {}
    for (parent, child), action in LOCAL_LINKS.items():
        if parent in indexed and child in indexed:
            links[indexed[parent].id, indexed[child].id] = action
    for child in nodes:
        if lesson_key(child.title) == "01背包":
            continue
        for parent in nodes:
            if child is parent or len(parent.title) < 2:
                continue
            if not re.search(
                r"(?:基于|依赖|借助|利用|由|采用|使用|建立在|结合|扩展了|改进了|优化了)\s*"
                + re.escape(parent.title),
                child.summary,
            ):
                continue
            # Reject an addition if the child already leads to the proposed prerequisite.
            reachable = {child.id}
            for _ in nodes:
                reachable.update(t for s, t in links if s in reachable)
            if parent.id not in reachable:
                links.setdefault((parent.id, child.id), "支撑")
    return [
        Prerequisite(source=a, target=b, label=label) for (a, b), label in links.items()
    ]


def _chat_fact(sentence: str, allow_fragment: bool = False) -> str:
    """Retain assertions, including the corrected fact after an apology."""
    text = re.sub(
        r"^(?:用户|助手|助教|学生|老师|我|你|AI|user|assistant|Q|A)\s*[：:]\s*",
        "",
        sentence,
        flags=re.IGNORECASE,
    )
    if text.endswith(("?", "？", "吗", "呢")) or text.startswith(
        ("本地演示", "什么是")
    ):
        return ""
    text = re.split(
        r"(?:更正(?:一下|为)?|正确(?:的)?(?:说法|答案|结论)?是|准确地说|实际上|事实上)\s*[，,:：]?\s*",
        text,
    )[-1]
    # Skip conversational lead-ins, but keep an assertion after the comma.
    for part in re.split(r"[，,]", text):
        if not re.match(
            r"^(?:你好|您好|谢谢|多谢|好的|明白了|不客气|对不起|抱歉|不好意思|没错|"
            r"你说得对|刚才|之前|前面|我|接下来|下面|继续|请|再见|为什么|如何|怎么|"
            r"说错了|纠正|没问题|这个问题|再举|再说|能否|可以先用|hello\b|thanks\b|sorry\b|let's\b)",
            part.strip(),
            re.IGNORECASE,
        ):
            break
        text = text[len(part) + 1 :]
    text = text.strip()
    if not re.search(r"[a-zA-Z0-9\u3400-\u9fff]", text):
        return ""
    if allow_fragment and len(text) >= 6:
        return text
    if not re.search(
        r"[:：=]|指|是|用于|需要|要求|表示|可|必须|不能|允许|只能|依赖|通过|避免|"
        r"采用|使用|共享|称为|使|实现|决定|取决于|保存|记录|缓存|利用|有|将|"
        r"\b(?:is|are|means|uses|requires)\b",
        text,
        re.IGNORECASE,
    ):
        return ""
    return text


def _fragment_title(fragment: str, context: str) -> str | None:
    """Borrow the subject from a matching paragraph, never its unselected facts."""
    # The browser replaces a literal selection with a gap between its two
    # neighbours. A rendered KaTeX selection may instead have an intact quote.
    before, gap, _ = context.partition("\n…\n")
    if gap or before.rstrip().endswith(("：", ":")):
        paragraph = before.rstrip().split("\n")[-1]
        named = re.match(r"^(?:助手[：:]\s*)?\*\*([^*\n]{1,24})\*\*[：:]", paragraph)
        if named:
            return named[1].strip()
    for line in context.splitlines():
        plain = re.sub(
            r"^(?:助手|assistant)\s*[：:]\s*", "", line.strip(), flags=re.IGNORECASE
        ).replace("**", "")
        if fragment in plain:
            heading = re.match(r"^([^。？！：:]{1,24})[：:]", plain)
            if heading:
                return heading[1].strip()
    if re.search("每件物品|至多选一次", fragment):
        return "01 背包"
    if re.search("倒序|逆序|从大到小", fragment) and "容量" in fragment:
        return "逆序遍历容量"
    if re.search("队列|逐层", fragment):
        return "广度优先搜索"
    if re.search("回溯|沿一条分支", fragment):
        return "深度优先搜索"
    if re.search("键和值|键值对", fragment):
        return "KV Cache"
    if "子问题" in fragment:
        return "动态规划"
    if not re.match(
        r"^(?:它|这种|这个|其|从|用|把|将|通过|在|可|需要|避免|每|保存|复用|计算)",
        fragment,
    ):
        return None
    subject = re.search(
        r"(?:什么是|解释一下|介绍一下|请解释|请介绍)\s*([^？?。！!\n，,：:]{1,24})",
        context,
    )
    return (subject[1].strip() or None) if subject else lesson_for(context)


def _topics(text: str, excerpt: bool, incremental: bool, context: str = ""):
    material = text
    heading = re.match(r"^#[ \t]+([^\n]+)\n", material)
    if not heading:
        heading = re.match(r"^#{1,6}[ \t]+([^\n]+)\n", material)
    if heading:
        material = material[heading.end() :]

    # Preserve Markdown subheadings as structured concept anchors in documents.
    entries: list[tuple[str, str]] = []
    for line in material.splitlines():
        if not excerpt:
            sub = re.match(r"^#{2,6}[ \t]+(.+)$", line.strip())
            if sub:
                entries.append(("heading", sub.group(1).strip()))
                continue
        # A named Markdown paragraph can have several sentences and a formula.
        if excerpt and re.match(
            r"^\s*(?:助手[：:]\s*)?(?:[-*]\s*)?\*\*.+?\*\*\s*[：:]", line
        ):
            entries.append(("text", line))
        else:
            for chunk in re.split(r"(?<=[。！？；;!?])|(?<=\.)\s+", line):
                if chunk.strip():
                    entries.append(("text", chunk))

    text_entries = [raw for kind, raw in entries if kind == "text"]
    single = (
        excerpt
        and len(text_entries) == 1
        and not re.match(
            r"^(?:用户|助手|user|assistant)\s*[：:]", material, re.IGNORECASE
        )
    )
    topics: dict[str, tuple[str, str]] = {}
    scores: dict[str, int] = {}
    seen = set()
    previous: str | None = None
    pending_heading: str | None = None

    for kind, raw in entries:
        if kind == "heading":
            if is_boilerplate_heading(raw):
                pending_heading = None
                continue
            pending_heading = compact(clean_heading(raw), 24)
            continue

        sentence = (
            re.sub(r"^(?:[>#*\s-]+|\d+[.、)]\s*)+", "", raw.strip())
            .replace("**", "")
            .strip()
        )
        if excerpt:
            sentence = _chat_fact(sentence, allow_fragment=single)
        if not sentence or (not excerpt and sentence in seen):
            continue
        seen.add(sentence)

        subject, explicit_def = extract_subject(sentence, incremental)
        if pending_heading and not (
            explicit_def and subject and not titles_equivalent(subject, pending_heading)
        ):
            subject = pending_heading
            explicit_def = True
            pending_heading = None
        else:
            pending_heading = None

        if single and (
            re.match(r"^(?:它|这[个种些]|其)", sentence)
            or ("\n…\n" in context and not re.search("[:：]", sentence))
            or not re.search(r"[:：]|是指|指的是|是|表示", sentence)
        ):
            subject = _fragment_title(sentence, context) or subject

        title = compact(subject or sentence.strip("：:。.!?！？；; \t") or sentence, 24)
        term = concept_key(title) if incremental else lesson_key(title)
        # Fold equivalent titles (e.g. "反向传播算法" and "反向传播") into the existing topic.
        if term not in topics:
            for existing_term, (existing_title, _) in topics.items():
                if titles_equivalent(title, existing_title):
                    term = existing_term
                    break

        detail = bool(
            previous
            and (
                re.match(
                    r"^(?:例如|比如|注意[：:]|例[：:]|其中|它|这[个种些]|因此|此时|步骤\d)",
                    sentence,
                )
                or (not explicit_def and is_non_concept_subject(subject))
            )
        )
        if detail:
            term = previous
        # In a dialogue a later definition may correct a previous one.
        if term in topics and (not excerpt or detail):
            parent, summary = topics[term]
            topics[term] = parent, compact(f"{summary} {sentence}", 160)
            scores[term] = scores.get(term, 0) + 1
        else:
            topics[term] = title, compact(sentence, 160)
            scores[term] = (3 if explicit_def else 1) + (
                1 if 2 <= len(title) <= 14 else 0
            )
        previous = term

    if not topics and not excerpt:
        topics["main"] = compact(text, 24), compact(text, 160)
        scores["main"] = 1
    heading_title = clean_heading(heading.group(1)) if heading else ""
    return heading_title, topics, scores


def _select_core_terms(
    terms: list[str], topics: dict[str, tuple[str, str]], scores: dict[str, int]
) -> list[str]:
    if len(terms) <= 10:
        return terms
    pinned = {t for t in terms if t in KNAPSACK_LINKS or t == "01背包"}
    rest = [t for t in terms if t not in pinned]
    count = 10 - len(pinned)
    # Count cross-references across other summaries to identify central concepts.
    full_scores: dict[str, int] = {}
    for t in rest:
        title = topics[t][0]
        pattern = re.compile(rf"(?<![a-zA-Z0-9]){re.escape(title)}(?![a-zA-Z0-9])")
        mentions = sum(
            1
            for other, (other_title, summary) in topics.items()
            if other != t
            and len(title) >= 2
            and pattern.search(summary.removeprefix(other_title))
        )
        full_scores[t] = scores.get(t, 1) + mentions * 2
    # When all candidates have identical importance, keep uniform document coverage.
    if len(set(full_scores.values())) <= 1:
        selected = pinned | {
            rest[round(i * (len(rest) - 1) / (count - 1))] for i in range(count)
        }
    else:
        ranked = sorted(rest, key=lambda t: (-full_scores[t], rest.index(t)))
        selected = pinned | set(ranked[:count])
    return [t for t in terms if t in selected]


def decompose(data: Material) -> Graph | IncrementalGraph:
    excerpt = data.source_type == "chat_excerpt"
    heading_title, topics, scores = _topics(
        data.text, excerpt, data.mode == "append" or excerpt, data.excerpt_context or ""
    )
    title = (
        (data.title or "").strip()
        or heading_title
        or next(iter(topics.values()), ("对话摘录",))[0]
    )
    if data.mode == "append" or excerpt:
        return _incremental(data, title, topics)
    if (
        topic_key(heading_title) == "01背包"
        and "01背包" not in topics
        and topics.keys() & KNAPSACK_LINKS.keys()
    ):
        topics = {
            "01背包": (heading_title, "每件物品只能选取一次的背包问题。"),
            **topics,
        }

    terms = _select_core_terms(list(topics), topics, scores)
    fallback_domain = compact(title, 16)
    nodes = [
        Node(
            id=f"n{i}",
            title=topics[t][0],
            summary=topics[t][1],
            domain_tag=infer_domain(topics[t][0], topics[t][1], fallback_domain),
        )
        for i, t in enumerate(terms, 1)
    ]
    return Graph(title=title, nodes=nodes, edges=lesson_edges(nodes))


def _keywords(text: str) -> set[str]:
    """Chinese bigrams and whole Latin words, with no external tokenizer."""
    words = set(re.findall(r"(?=([\u3400-\u9fff]{2}))", text))
    words.update(re.findall(r"[a-z0-9]{2,}", text.casefold()))
    return words - _STOP_WORDS


_STOP_WORDS = {
    "这个",
    "什么",
    "如何",
    "可以",
    "通过",
    "概念",
    "一个",
    "用于",
    "问题",
    "定义",
    "方法",
    "使用",
    "需要",
    "表示",
    "以及",
    "the",
    "and",
    "is",
}


def _matches(nodes: list[Concept], text: str) -> list[Concept]:
    terms = _keywords(text)
    normalized = re.sub(r"[\W_]+", "", text.casefold()).replace("零一背包", "01背包")

    def score(node: Concept):
        topic = lesson_key(node.title)
        names = ALIASES.get(topic, (topic,))
        explicit = any(len(name) >= 2 and name in normalized for name in names)
        title_hits = terms & _keywords(node.title)
        summary_hits = terms & _keywords(node.summary)
        return 100 * explicit + 3 * len(title_hits) + min(2, len(summary_hits) // 2)

    ranked = [(score(node), node) for node in nodes]
    ranked.sort(key=lambda pair: -pair[0])
    return [node for points, node in ranked if points]


# Curated examples let a short append demonstrate an extension without copying
# the matching card. These suggestions are never injected into chat excerpts.
_EXTENSIONS = {
    "01背包": [
        (
            "一维状态转移",
            "用 `dp[j]` 记录容量 $j$ 下的最大价值，比较放入和不放入当前物品的结果。",
        ),
        ("逆序遍历容量", "从大到小更新容量，让每件物品至多参与一次转移。"),
        (
            "恰好装满背包",
            "仅容量 $0$ 初始可达，其他状态先设为不可达，最后检查目标容量。",
        ),
    ],
    "动态规划": [
        ("状态定义", "用状态参数区分子问题，明确每个状态所记录的量。"),
        ("状态转移", "从已求解的子问题及可选决策计算当前状态。"),
    ],
    "完全背包": [
        ("正序遍历容量", "从小到大更新容量，允许同一件物品在当前轮重复参与转移。"),
        ("一维状态转移", "使用 `dp[j]` 存储容量 $j$ 下的最优解。"),
    ],
    "kv": [
        ("多查询注意力 MQA", "所有查询头共用一组键和值，减少缓存需求。"),
        ("分组查询注意力 GQA", "按组共享键和值，在独立查询头和共用缓存之间折中。"),
    ],
}


def _incremental(
    data: Material, title: str, topics: dict[str, tuple[str, str]]
) -> IncrementalGraph:
    existing = data.existing_graph.nodes if data.existing_graph else []
    known = {concept_key(n.title): n for n in existing}
    excerpt = data.source_type == "chat_excerpt"
    if excerpt:
        topics = dict(list(topics.items())[:4])
    # Match both exact keys and bilingual/parenthetical/suffix equivalents.
    matched_existing: dict[str, Concept] = {}
    for k, (name, _) in topics.items():
        if k in known:
            matched_existing[k] = known[k]
        else:
            for old_node in existing:
                if titles_equivalent(name, old_node.title):
                    matched_existing[k] = old_node
                    break
    # Only score factual text: an unrelated question in the chat must not pull
    # one of the old concepts into a new graph.
    material = (
        " ".join(summary for _, summary in topics.values()) if excerpt else data.text
    )
    anchors = list(
        {node.id: node for node in matched_existing.values()}.values()
    ) or _matches(existing, material)[:1]
    fresh = {k: v for k, v in topics.items() if k not in matched_existing}

    if not excerpt and anchors and len(fresh) < 2:
        focus = next(iter(fresh), concept_key(anchors[0].title))
        subject = compact(fresh[focus][0] if focus in fresh else anchors[0].title, 16)
        suggestions = [
            *_EXTENSIONS.get(focus, _EXTENSIONS.get(concept_key(anchors[0].title), [])),
            (
                f"{subject}的适用条件",
                f"对照「{compact(material, 55)}」，列出结论成立所需的条件。",
            ),
            (
                f"{subject}的边界检验",
                f"尝试改变「{subject}」的一项条件，再判断原结论是否成立。",
            ),
        ]
        for name, summary in suggestions:
            term = concept_key(name)
            if term not in known and not any(
                titles_equivalent(name, old_node.title) for old_node in existing
            ):
                fresh.setdefault(term, (name, summary))
            if len(fresh) >= 2:
                break

    used = {n.id for n in existing}
    new = []
    index = 1
    fallback_domain = compact(title, 16)
    for name, summary in list(fresh.values())[: 4 if excerpt else 3]:
        while f"n{index}" in used:
            index += 1
        new.append(
            Node(
                id=f"n{index}",
                title=name,
                summary=summary,
                domain_tag=infer_domain(name, summary, fallback_domain),
            )
        )
        index += 1
    reused = []
    for node in anchors:
        entry = next(
            (topics[k] for k, old_node in matched_existing.items() if old_node.id == node.id),
            None,
        )
        note = entry[1] if entry and entry[1] != node.summary else None
        reused.append(ReusedNode(id=node.id, supplementary_note=note))

    edges = _propose_edges(anchors[0] if anchors else None, new)
    return IncrementalGraph(title=title, nodes=new, reused_nodes=reused, edges=edges)


def _propose_edges(anchor: Concept | None, new: list[Node]) -> list[GraphEdge]:
    candidates = ([anchor] if anchor else []) + new
    edges = [GraphEdge(**edge.model_dump()) for edge in lesson_edges(candidates)]
    search = {concept_key(node.title): node.id for node in candidates}
    if "广度优先搜索" in search and "深度优先搜索" in search:
        edges.append(
            GraphEdge(
                source=search["广度优先搜索"],
                target=search["深度优先搜索"],
                label="对比",
                relation_type="contrast",
                priority="core",
            )
        )
    if not anchor or not new:
        return edges

    # The full set includes shortcut edges. Both the offline demo and model
    # output pass through the same graph pruner before reaching the caller.
    progressions = [
        ("一维状态转移", "逆序遍历容量", "要求"),
        ("状态定义", "状态转移", "决定"),
        ("完全背包", "正序遍历容量", "允许"),
        ("mqa", "gqa", "推广"),
    ]
    if len(new) == 2 and new[1].title.endswith(("的适用条件", "的边界检验")):
        progressions.append(
            (concept_key(new[0].title), concept_key(new[1].title), "引出")
        )
    by_key = {concept_key(n.title): n.id for n in new}
    for first, second, action in progressions:
        if first not in by_key or second not in by_key:
            continue
        if any({e.source, e.target} == {by_key[first], by_key[second]} for e in edges):
            continue
        edges.append(
            GraphEdge(
                source=by_key[first],
                target=by_key[second],
                label=action,
                relation_type="evolution" if first == "mqa" else "prerequisite",
                priority="core",
            )
        )
    for node in new:
        if any({e.source, e.target} == {anchor.id, node.id} for e in edges):
            continue
        edges.append(
            GraphEdge(
                source=anchor.id,
                target=node.id,
                label="引申",
                relation_type="evolution",
                priority="secondary"
                if any(e.target == node.id for e in edges)
                else "core",
            )
        )
    return edges


def short_subject(title: str) -> str:
    return compact(re.sub(r"[「」?？。！!；;\s]+", " ", title).strip() or "该概念", 18)


def exercise(c: Concept) -> tuple[str, str, str]:
    topic = compact(c.summary.strip() or c.title, 80)
    return EXERCISES.get(
        key(c.title),
        (
            f"把「{c.title}」想成一个分类抽屉。标签写着“{topic}”。拿一个生活中的例子，对照标签逐条判断能否放进去。",
            "给例子换掉一个关键条件，再检查标签。只有名称相似，不能说明它仍属于同一概念。",
            f"改变哪个条件会让「{short_subject(c.title)}」的例子不再符合定义？",
        ),
    )


def cell(text: str) -> str:
    return text.replace("|", r"\|").replace("\n", " ").strip()


def chat(data: ChatRequest) -> ChatReply:
    manifest = {node.id: node for node in data.canvas_manifest}
    question = data.messages[-1].content
    focus = [manifest[node_id] for node_id in data.referenced_node_ids]
    lesson = lesson_for(question)
    followup = bool(re.search(r"再举|继续|例子|举个例|具体|展开|举例说明", question))
    if not focus:
        for turn in reversed(data.messages):
            if turn.role == "assistant" and "还没有概念" in turn.content:
                continue
            lesson = lesson_for(turn.content)
            if lesson:
                focus = [
                    node
                    for node in manifest.values()
                    if lesson_for(node.title) == lesson
                ][:1]
                followup |= turn is not data.messages[-1]
                break
            matches = _matches(data.canvas_manifest, turn.content)
            if matches:
                compare = re.search(
                    r"比较|区别|对比|异同|差异|和|与|\bvs\b", question, re.IGNORECASE
                )
                focus = matches[: 2 if compare else 1]
                break
    if not focus and not lesson:
        focus = data.canvas_manifest[:3]
    if len(focus) == 1:
        lesson = lesson_for(focus[0].title)
    if lesson and len(focus) <= 1:
        lines = ["**本地演示**"]
        if focus:
            lines.append(f"**{focus[0].title}**：{compact(focus[0].summary, 200)}")
        lines.append(LESSONS[lesson][int(followup)])
        return ChatReply(content="\n\n".join(lines))
    if not manifest:
        # A learner can bring their own definition even for a topic the offline
        # examples do not cover. Keep its attribution and invite a boundary check.
        definition = re.match(
            r"^([^。？！：:\n]{1,24}?)(?:是指|是|指的是|[:：])([^。？！\n]+)。(?:.*)?$",
            question,
        )
        if definition and not question.startswith(("我", "请", "什么是")):
            name, meaning = (piece.strip() for piece in definition.groups())
            return ChatReply(
                content=(
                    "**本地演示 · 根据你提供的定义**\n\n"
                    f"**{name}**：{compact(meaning, 160)}。\n\n"
                    f"如果删掉这条定义中的一个条件，哪种情况会被误认为是「{name}」？"
                )
            )
        return ChatReply(
            content=(
                "本地演示中，这张画布还没有概念。请试着问「什么是动态规划？」或「如何进行二分查找？」"
                "也欢迎粘贴一段定义。"
            )
        )

    lines = ["**本地演示 · 依据当前画布**"]
    for node in focus:
        lines.append(
            f"**{node.title}**：{compact(node.summary, 200) or '暂未填写定义。'}"
        )
    if len(focus) == 2 and {key(n.title) for n in focus} == {"mqa", "gqa"}:
        lines.append(
            "区别在于共享范围。MQA 的全部查询头共用一组键值，GQA 在组内共享。GQA 的组数为 $1$ 时等价于 MQA。"
        )
    elif len(focus) > 1:
        lines.append(
            "可以用同一个例子分别检查这些概念的适用条件，再比较它们给出的结果。"
        )
    else:
        node = focus[0]
        topic = lesson_key(node.title)
        if topic in {"gqa", "mqa"} and re.search("缓存|显存|大小|计算|开销", question):
            lines.append(
                r"每层缓存包含键和值，元素总数为 $2 L H_{kv} d$。"
                r"这里 $L$ 为序列长度，$H_{kv}$ 为键值头数量，$d$ 为头维度。"
                + (
                    "每组共用一个键值头，因此组数越少，缓存越小。"
                    if topic == "gqa"
                    else "所有查询头共用一个键值头，此时 $H_{kv}=1$。"
                )
            )
        elif topic in EXERCISES:
            analogy, boundary, _ = exercise(node)
            lines.extend([analogy, boundary])
        else:
            lines.append(f"可以先用一道问题自查。{exercise(node)[2]}")
    return ChatReply(content="\n\n".join(lines))


def explain(data: Explain) -> Analogy | Comparison:
    a, b = data.concept, data.other
    first = exercise(a)
    if not b:
        return Analogy(analogy=first[0], counterexample=first[1])
    second = exercise(b)
    table = (
        f"| 比较维度 | {cell(a.title)} | {cell(b.title)} |\n"
        "| --- | --- | --- |\n"
        f"| 定义 | {cell(a.summary)} | {cell(b.summary)} |\n"
        f"| 边界检验 | {cell(first[2])} | {cell(second[2])} |"
    )
    if data.intent == "cause":
        hypothesis = (
            f"只改变「{a.title}」相关条件，记录「{b.title}」是否发生变化。"
            "如果同步变化，还需排除共同原因。仅凭两条定义无法确认因果。"
        )
        if key(a.title) in {"gqa", "mqa"} and key(b.title) == "kv":
            hypothesis = "查询头共享键和值，减少了需要缓存的 KV 头数。在相同序列长度和头维度下，缓存占用也随之减少。"
        return Comparison(label="推导因果", comparison_note=f"{hypothesis}\n\n{table}")
    if {key(a.title), key(b.title)} == {"mqa", "gqa"}:
        table += "\n\n两者都共享键和值。GQA 分组共享，只有一组时与 MQA 等价。"
    return Comparison(label="对比异同", comparison_note=table)


def ask(data: Ask) -> Question:
    name = short_subject(data.concept.title)
    candidates = [
        exercise(data.concept)[2],
        f"如果不使用「{name}」，原来的过程里哪一步最先受到影响？",
        f"一个例子看起来像「{name}」却不符合定义，可能缺少了哪个必要条件？",
        f"要检验关于「{name}」的解释，你会固定哪些条件？",
    ]
    recent = [log.question for log in data.history]
    for q in candidates:
        if q not in recent:
            return Question(question=q)
    return Question(question=next(q for q in candidates if q not in recent[-3:]))


def evaluate(data: Evaluate) -> Feedback:
    answer = data.answer.strip(" 。，！.!?")
    ref = compact(data.concept.summary or data.concept.title, 160)
    if len(answer) < 3 or re.fullmatch(
        r"(?:我)?(?:不知道|不会|不清楚|不懂|没想好)", answer
    ):
        return Feedback(
            feedback=f"先回到定义「{ref}」。试着找出一个必要条件，再设想没有它时会发生什么。",
            suggested_mastery="weak",
        )
    if answer in ref or len(answer) < 12:
        return Feedback(
            feedback=f"对照定义「{ref}」，补充一个具体例子，说明条件改变前后的差别。",
            suggested_mastery="vague",
        )
    return Feedback(
        feedback=f"本地练习只提供自查提示。请对照「{ref}」核对关键条件，再尝试回答：{exercise(data.concept)[2]}",
        suggested_mastery=None,
    )


def related(a: Concept, b: Concept) -> str | None:
    return shared_relation_label(a, b)


def consolidate(data: Consolidate) -> Proposals:
    proposals = Proposals(merge_proposals=[], cross_links=[], domain_proposals=[])
    for node in data.nodes:
        match = next(
            (
                other
                for other in data.brain_index
                if other.id != node.id and titles_equivalent(node.title, other.title)
            ),
            None,
        )
        if match:
            proposals.merge_proposals.append(
                Merge(
                    source=node.id,
                    target=match.id,
                    reason="名称、中英文别名或等价术语一致，请核对定义",
                )
            )
            continue
        linked = None
        for other in data.brain_index:
            if other.id == node.id:
                continue
            label = related(node, other)
            if label:
                proposals.cross_links.append(
                    CrossLink(source=node.id, target=other.id, label=label)
                )
                linked = other
                break
        domain_proposal = classify_for_brain(node, data.brain_index, linked)
        if domain_proposal:
            proposals.domain_proposals.append(domain_proposal)
    return proposals


def plan(data: Plan) -> ReviewPath:
    # Kahn's algorithm with a stable mastery queue; break cycles at the weakest node.
    levels = {
        "weak": (1, "先补薄弱点，用自己的话重述定义并举例。"),
        "vague": (2, "找出易混淆的条件，比较一组正例和反例。"),
        "unlearned": (3, "读一遍定义，找出它与已有概念的联系。"),
        "mastered": (4, "合上笔记复述一遍，再检验边界情况。"),
    }
    order = {n.id: (levels[n.mastery][0], i, n.id) for i, n in enumerate(data.nodes)}
    requires = {node: set() for node in order}
    dependents = {node: set() for node in order}
    for edge in data.edges:
        if edge.source in order and edge.target in order and edge.source != edge.target:
            requires[edge.target].add(edge.source)
            dependents[edge.source].add(edge.target)
    ready = []
    for node, parents in requires.items():
        if not parents:
            heappush(ready, order[node])
    steps = []
    while requires:
        priority, i, node = heappop(ready) if ready else min(order[n] for n in requires)
        reason = levels[data.nodes[i].mastery][1]
        if requires.pop(node):
            reason = "存在循环关联，从这里开始。" + reason
        elif dependents[node]:
            reason = "后续概念需要这项基础。" + reason
        steps.append(ReviewStep(concept_id=node, priority=priority, reason=reason))
        for target in dependents[node]:
            if target in requires:
                requires[target].discard(node)
                if not requires[target]:
                    heappush(ready, order[target])
    return ReviewPath(steps=steps)
