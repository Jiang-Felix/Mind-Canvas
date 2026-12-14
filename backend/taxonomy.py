"""Concept normalization, prose subject extraction, and domain classification."""

from __future__ import annotations

import re
from collections import Counter, defaultdict

from .schemas import (
    MAX_PROPOSED_DOMAIN_LENGTH,
    Concept,
    ConsolidateNode,
    DomainProposal,
    IndexEntry,
    topic_key,
)

# Curated canonical aliases spanning common STEM, CS, AI and study subjects.
ALIASES: dict[str, tuple[str, ...]] = {
    "kv": ("kvcache", "键值缓存", "kv缓存", "kv缓存机制"),
    "gqa": (
        "gqa",
        "分组查询注意力",
        "分组查询注意力gqa",
        "gqa分组查询",
        "gqa分组查询注意力",
        "groupedqueryattention",
    ),
    "mqa": (
        "mqa",
        "多查询注意力",
        "多查询注意力mqa",
        "mqa多查询",
        "mqa多查询注意力",
        "multiqueryattention",
    ),
    "mha": ("mha", "多头注意力", "多头自注意力", "multiheadattention"),
    "自回归": ("自回归生成", "自回归", "自回归解码", "autoregressive"),
    "自注意力": ("自注意力", "selfattention", "自注意力机制"),
    "词嵌入": ("词嵌入", "词向量", "wordembedding", "embedding"),
    "因果掩码": ("因果掩码", "causalmask", "上三角掩码"),
    "广度优先搜索": (
        "广度优先搜索",
        "广度优先遍历",
        "宽搜",
        "bfs",
        "广度优先搜索bfs",
        "breadthfirstsearch",
    ),
    "深度优先搜索": (
        "深度优先搜索",
        "深度优先遍历",
        "深搜",
        "dfs",
        "深度优先搜索dfs",
        "depthfirstsearch",
    ),
    "动态规划": ("动态规划", "动规", "dp", "dynamicprogramming"),
    "反向传播": ("反向传播", "误差反向传播", "bp", "backpropagation"),
    "梯度下降": ("梯度下降", "梯度下降法", "gradientdescent", "gd"),
    "哈希表": ("哈希表", "散列表", "hashtable", "hashmap"),
    "二分查找": ("二分查找", "折半查找", "二分搜索", "binarysearch"),
    "信息熵": ("信息熵", "香农熵", "shannonentropy"),
    "层归一化": ("层归一化", "层标准化", "layernorm", "layernormalization"),
    "批量归一化": ("批量归一化", "批归一化", "批标准化", "batchnorm", "batchnormalization"),
    "位置编码": ("位置编码", "positionalencoding"),
    "快速排序": ("快速排序", "快排", "quicksort"),
    "归并排序": ("归并排序", "mergesort"),
    "最小生成树": ("最小生成树", "mst", "minimumspanningtree"),
}

_ALIAS_LOOKUP: dict[str, str] = {
    alias: canonical for canonical, group in ALIASES.items() for alias in group
}

# Suffixes commonly attached to a Chinese concept name without changing its identity.
_TECH_SUFFIXES = ("机制", "算法", "方法", "原理", "技术", "模型", "问题", "概念", "思想", "理论", "法")

# Contrasting concept markers that must never be merged together.
_CONTRAST_PAIRS: tuple[tuple[tuple[str, ...], tuple[str, ...]], ...] = (
    (("广度", "宽搜", "bfs"), ("深度", "深搜", "dfs")),
    (("正序", "顺序"), ("逆序", "倒序")),
    (("01背包",), ("完全背包", "多重背包", "分组背包")),
    (("mqa", "多查询"), ("gqa", "分组查询"),),
    (("mqa", "多查询"), ("mha", "多头")),
    (("gqa", "分组查询"), ("mha", "多头")),
    (("入度",), ("出度",)),
    (("有向",), ("无向",)),
    (("最大",), ("最小",)),
    (("编码器", "encoder"), ("解码器", "decoder")),
    (("同步",), ("异步",)),
    (("静态",), ("动态",)),
    (("进程",), ("线程",)),
    (("tcp",), ("udp",)),
    (("层归一化", "layernorm"), ("批量归一化", "batchnorm", "批归一化")),
    (("过拟合",), ("欠拟合",)),
    (("监督学习",), ("无监督学习",)),
    (("光反应",), ("暗反应",)),
)

_BOILERPLATE_HEADINGS = {
    "概述",
    "引言",
    "前言",
    "简介",
    "背景",
    "背景介绍",
    "导言",
    "导论",
    "总结",
    "小结",
    "结语",
    "结论",
    "参考",
    "参考资料",
    "参考文献",
    "附录",
    "目录",
    "示例",
    "举例",
    "例子",
    "案例",
    "练习",
    "习题",
    "思考题",
    "注意事项",
    "常见问题",
    "扩展阅读",
}

_NON_CONCEPT_SUBJECTS = {
    "我们",
    "大家",
    "本文",
    "这里",
    "上述",
    "以上",
    "以下",
    "下面",
    "接下来",
    "首先",
    "其次",
    "然后",
    "最后",
    "总之",
    "综上",
    "此外",
    "另外",
    "同时",
    "因此",
    "所以",
    "但是",
    "然而",
    "注意",
    "例如",
    "比如",
    "其中",
    "它",
    "它们",
    "这",
    "这个",
    "这种",
    "这些",
    "该",
    "此",
    "此时",
    "本节",
    "本章",
}

_GENERIC_DOMAIN_RE = re.compile(
    r"^(?:未分类|未命名画布|对话摘录|补充概念|新材料|学习资料|学习笔记|课堂笔记|复习笔记|"
    r"笔记|资料|摘录|汇总|总结|演示|示例|测试|临时.*|.*测试|.*冲刺.*|.*学习.*|我的画布)$"
)

# Multi-discipline taxonomy for automatic domain tagging and Brain classification.
DOMAIN_TAXONOMY: dict[str, tuple[str, ...]] = {
    "推理优化": (
        "kv cache",
        "kvcache",
        "kv缓存",
        "键值缓存",
        "mqa",
        "多查询注意力",
        "gqa",
        "分组查询注意力",
        "分页注意力",
        "pagedattention",
        "vllm",
        "量化",
        "投机采样",
        "推测解码",
        "推理加速",
        "推理优化",
        "显存占用",
        "缓存开销",
        "自回归",
        "flashattention",
        "连续批处理",
        "prefill",
        "decode",
    ),
    "模型架构": (
        "transformer",
        "自注意力",
        "多头注意力",
        "注意力机制",
        "词嵌入",
        "embedding",
        "因果掩码",
        "位置编码",
        "rope",
        "层归一化",
        "layernorm",
        "rmsnorm",
        "残差连接",
        "前馈网络",
        "ffn",
        "混合专家",
        "moe",
        "编码器",
        "解码器",
        "卷积神经网络",
        "循环神经网络",
        "lstm",
    ),
    "深度学习": (
        "深度学习",
        "神经网络",
        "反向传播",
        "梯度下降",
        "梯度消失",
        "梯度爆炸",
        "损失函数",
        "激活函数",
        "relu",
        "softmax",
        "dropout",
        "批量归一化",
        "batchnorm",
        "优化器",
        "adam",
        "sgd",
        "过拟合",
        "欠拟合",
        "正则化",
        "学习率",
        "微调",
        "lora",
        "rlhf",
    ),
    "机器学习": (
        "机器学习",
        "决策树",
        "随机森林",
        "支持向量机",
        "svm",
        "逻辑回归",
        "线性回归",
        "聚类",
        "kmeans",
        "主成分分析",
        "pca",
        "交叉验证",
        "特征工程",
        "集成学习",
        "boosting",
        "xgboost",
        "监督学习",
        "无监督学习",
        "强化学习",
    ),
    "动态规划": (
        "动态规划",
        "01背包",
        "01 背包",
        "完全背包",
        "多重背包",
        "背包问题",
        "状态转移",
        "状态定义",
        "最优子结构",
        "重叠子问题",
        "逆序遍历容量",
        "正序遍历容量",
        "恰好装满",
        "记忆化搜索",
        "dp[",
    ),
    "图论算法": (
        "图论",
        "图遍历",
        "广度优先",
        "深度优先",
        "bfs",
        "dfs",
        "最短路径",
        "dijkstra",
        "bellman",
        "floyd",
        "最小生成树",
        "拓扑排序",
        "有向图",
        "无向图",
        "入度",
        "出度",
        "邻接表",
        "邻接矩阵",
        "连通分量",
        "二分图",
        "并查集",
    ),
    "数据结构": (
        "数据结构",
        "哈希表",
        "散列表",
        "哈希冲突",
        "链表",
        "二叉树",
        "红黑树",
        "平衡树",
        "b+树",
        "优先队列",
        "布隆过滤器",
        "跳表",
        "字典树",
        "线段树",
        "树状数组",
    ),
    "算法基础": (
        "二分查找",
        "折半查找",
        "快速排序",
        "归并排序",
        "堆排序",
        "贪心算法",
        "分治算法",
        "回溯算法",
        "双指针",
        "滑动窗口",
        "时间复杂度",
        "空间复杂度",
    ),
    "操作系统": (
        "操作系统",
        "进程",
        "线程",
        "协程",
        "死锁",
        "虚拟内存",
        "页面置换",
        "进程调度",
        "互斥锁",
        "信号量",
        "系统调用",
        "文件系统",
        "内核态",
        "用户态",
        "上下文切换",
    ),
    "计算机网络": (
        "计算机网络",
        "tcp",
        "udp",
        "http",
        "https",
        "dns",
        "三次握手",
        "四次挥手",
        "拥塞控制",
        "流量控制",
        "路由协议",
        "tls",
        "ssl",
        "websocket",
        "cdn",
        "arp",
    ),
    "数据库": (
        "数据库",
        "事务",
        "acid",
        "mvcc",
        "隔离级别",
        "脏读",
        "幻读",
        "不可重复读",
        "分库分表",
        "关系型数据库",
        "主从复制",
        "raft",
        "paxos",
        "wal",
    ),
    "编程语言": (
        "编程语言",
        "多范式语言",
        "过程式编程",
        "面向对象",
        "函数式编程",
        "闭包",
        "泛型",
        "垃圾回收",
        "所有权",
        "编译器",
        "解释器",
        "类型系统",
    ),
    "概率统计": (
        "概率论",
        "统计学",
        "信息熵",
        "交叉熵",
        "kl散度",
        "条件概率",
        "贝叶斯定理",
        "正态分布",
        "高斯分布",
        "极大似然",
        "假设检验",
        "马尔可夫",
        "随机变量",
        "不确定性",
    ),
    "线性代数": (
        "线性代数",
        "特征值",
        "特征向量",
        "奇异值分解",
        "svd",
        "矩阵分解",
        "行列式",
        "线性变换",
        "向量空间",
        "正交矩阵",
    ),
    "生物学": (
        "光合作用",
        "叶绿素",
        "光反应",
        "暗反应",
        "细胞呼吸",
        "有丝分裂",
        "减数分裂",
        "dna",
        "rna",
        "基因表达",
        "蛋白质",
        "生态系统",
        "植物",
    ),
    "物理学": (
        "牛顿定律",
        "动量守恒",
        "能量守恒",
        "热力学",
        "麦克斯韦",
        "电磁感应",
        "量子力学",
        "相对论",
        "加速度",
        "电场",
        "磁场",
    ),
    "经济学": (
        "经济学",
        "边际效用",
        "机会成本",
        "通货膨胀",
        "供需关系",
        "纳什均衡",
        "博弈论",
        "比较优势",
        "市场失灵",
        "货币政策",
        "财政政策",
    ),
}

_STOP_TOKENS = {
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
    "机制",
    "算法",
    "原理",
    "过程",
    "方式",
    "进行",
    "实现",
    "利用",
    "采用",
    "基于",
    "主要",
    "包括",
    "不同",
    "相同",
    "一种",
    "或者",
    "其中",
    "如果",
    "因为",
    "所以",
    "之间",
    "时候",
    "结果",
    "情况",
    "the",
    "and",
    "for",
    "with",
    "that",
    "this",
    "from",
    "are",
    "is",
}


def _strip_suffix(token: str) -> str:
    for suffix in _TECH_SUFFIXES:
        if token.endswith(suffix):
            stem = token[: -len(suffix)]
            if len(re.findall(r"[\u3400-\u9fff]", stem)) >= 2 or len(stem) >= 4:
                return stem
    return token


def _compact_norm(text: str) -> str:
    return re.sub(r"[\W_]+", "", text.casefold())


def _parenthetical_aliases(title: str) -> tuple[str, ...]:
    """A qualifier like 梯度下降（随机） is not an alternate name."""
    match = re.fullmatch(r"([^（）()]+)[（(]([^（）()]{1,40})[）)]", title.strip())
    if not match:
        return ()
    base, inner = (part.strip() for part in match.groups())
    names = _compact_norm(base), _compact_norm(inner)
    known = [_ALIAS_LOOKUP.get(_strip_suffix(part)) for part in names]
    if all(known):
        return names if known[0] == known[1] else ()
    for term, alias in ((base, inner), (inner, base)):
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9 .-]+", alias):
            continue
        # Bilingual names or an acronym matching the expanded name.
        if re.search(r"[\u3400-\u9fff]", term):
            return names
        initials = "".join(word[0] for word in re.findall(r"[A-Za-z]+", term))
        if initials.casefold() == alias.casefold():
            return names
    return ()


def key(title: str) -> str:
    """Canonical alias key for offline matching and consolidation."""
    cleaned = _compact_norm(title)
    if cleaned in _ALIAS_LOOKUP:
        return _ALIAS_LOOKUP[cleaned]
    stripped = cleaned.removesuffix("机制")
    if stripped in _ALIAS_LOOKUP:
        return _ALIAS_LOOKUP[stripped]
    for part in _parenthetical_aliases(title):
        for candidate in (part, _strip_suffix(part)):
            if candidate in _ALIAS_LOOKUP:
                return _ALIAS_LOOKUP[candidate]
    stem = _strip_suffix(stripped)
    if stem in _ALIAS_LOOKUP:
        return _ALIAS_LOOKUP[stem]
    return stem or stripped or title


def title_variants(title: str) -> set[str]:
    """Return normalized match keys for a title, preserving punctuation-sensitive short names."""
    variants: set[str] = set()
    tkey = topic_key(title)
    if tkey:
        variants.add(tkey)
    alias = key(title)
    if alias in ALIASES:
        variants.add(alias)
        return variants
    # Keep punctuation-sensitive short Latin tokens (e.g. C vs C++, C#) intact.
    if re.search(r"[a-zA-Z][+#*]+$", title.strip()):
        variants.add(title.strip().casefold())
        return variants
    for norm in (_compact_norm(title), *_parenthetical_aliases(title)):
        if not norm:
            continue
        variants.add(norm)
        stem = _strip_suffix(norm)
        if stem:
            variants.add(stem)
    return variants


def is_contrasting_pair(title_a: str, title_b: str) -> bool:
    a, b = _compact_norm(title_a), _compact_norm(title_b)
    if a == b:
        return False
    for left, right in _CONTRAST_PAIRS:
        a_left = any(w in a for w in left)
        a_right = any(w in a for w in right)
        b_left = any(w in b for w in left)
        b_right = any(w in b for w in right)
        if (a_left and not a_right and b_right and not b_left) or (
            a_right and not a_left and b_left and not b_right
        ):
            return True
    return False


def titles_equivalent(title_a: str, title_b: str) -> bool:
    if is_contrasting_pair(title_a, title_b):
        return False
    va, vb = title_variants(title_a), title_variants(title_b)
    return bool(va & vb)


def is_boilerplate_heading(heading: str) -> bool:
    clean = re.sub(r"^(?:第[一二三四五六七八九十\d]+[章节部分讲课]\s*|\d+(?:\.\d+)*[.、\s]+|[一二三四五六七八九十]+[、.\s]+)", "", heading.strip())
    clean = clean.strip("*_`：: ")
    return not clean or clean in _BOILERPLATE_HEADINGS


def clean_heading(heading: str) -> str:
    clean = re.sub(
        r"^(?:第[一二三四五六七八九十\d]+[章节部分讲课][：:\s]*|\d+(?:\.\d+)*[.、\s]+|[一二三四五六七八九十]+[、.\s]+)",
        "",
        heading.strip(),
    )
    return clean.replace("**", "").strip("《》「」“”：: \t")


_LEADING_CLAUSE_RE = re.compile(
    r"^(?:在[^，,]{1,18}(?:中|里|下|时|方面|领域|场景下?)|"
    r"当[^，,]{1,18}时|"
    r"对于[^，,]{1,18}(?:来说|而言)?|"
    r"针对[^，,]{1,16}|"
    r"通常(?:来说|情况下)?|一般(?:来说|而言)?|简单(?:来说|而言)?|具体(?:来说|而言)?|"
    r"本质上|实际上|事实上|此外|另外|同时|因此|所以|然而|但是|不过|换句话说|也就是说)"
    r"[，,]\s*"
)


def extract_subject(sentence: str, incremental: bool) -> tuple[str, bool]:
    """Extract a clean concept subject from prose; return (subject, is_explicit_def)."""
    trimmed = sentence.rstrip("。.!?！？；;")
    # 1. Explicit "术语：定义" / "术语: 定义"
    colon = re.match(r"^([^：:\r\n]{1,26})[：:]\s*(.+)$", trimmed)
    if colon and not re.match(r"^https?$", colon.group(1), re.IGNORECASE):
        subject = colon.group(1).strip("《》「」“” \t")
        if subject:
            return subject, True

    # 2. Explicit naming: "所谓 X，是指..."
    sowei = re.match(
        r"^(?:所谓|所谓的)\s*[「“《\"']?([^，,。！？；：:」”》\"']{2,20})[」”》\"']?\s*[，,]?(?:就是|是指|指的是|指|是)",
        trimmed,
    )
    if sowei:
        return sowei.group(1).strip(), True

    # 3. Strip leading adverbial clauses before predicate splitting, e.g. "在深度学习中，反向传播..."
    core = trimmed
    for _ in range(2):
        stripped = _LEADING_CLAUSE_RE.sub("", core, count=1)
        if stripped == core or len(stripped) < 4:
            break
        core = stripped

    # 4. "...称为/叫做/定义为 X" when subject starts with pronoun/generic opener
    named = re.search(
        r"(?:称为|叫做|称作|定义为|简称为)\s*[「“《\"']?([^，,。！？；：:」”》\"'（）()]{2,18})[」”》\"']?",
        core,
    )
    if named and re.match(r"^(?:我们|大家|通常|一般|把|将|这|这种|该|这种现象|这一过程)", core):
        return named.group(1).strip(), True

    explicit_def = bool(re.search(r"是指|指的是|\brefers to\b|\bmeans\b", core, re.IGNORECASE))
    phrase = re.split(
        r"[:：]|是指|指的是|是|用于|通过|能够|可以|包括|将|把|在|，|,|\bis\b|\bare\b|\brefers to\b|\bmeans\b",
        core,
        maxsplit=1,
        flags=re.IGNORECASE,
    )
    subject = phrase[0].strip("《》「」“” \t")
    if incremental:
        subject = (
            re.split(
                r"要求|依赖|表示|代表|只能|需要|避免|允许|用来|称为|使用|能让|使得|每件物品|每个物品|"
                r"必须|不能|支持|采用|利用|共享|保存|记录|实现|决定",
                subject,
                maxsplit=1,
            )[0].strip()
            or subject
        )
    return subject, explicit_def


def is_non_concept_subject(subject: str) -> bool:
    return subject.strip() in _NON_CONCEPT_SUBJECTS


def is_generic_domain(tag: str) -> bool:
    cleaned = tag.strip()
    return not cleaned or bool(_GENERIC_DOMAIN_RE.match(cleaned))


def _token_bag(text: str) -> set[str]:
    words = set(re.findall(r"(?=([\u3400-\u9fff]{2}))", text))
    words.update(re.findall(r"[a-z0-9+#]{2,}", text.casefold()))
    return words - _STOP_TOKENS


def infer_domain(title: str, summary: str, fallback: str = "") -> str:
    """Infer a stable discipline/topic domain tag from concept text."""
    title_low = title.casefold()
    body_low = (summary or "").casefold()
    best_domain = ""
    best_score = 0
    for domain, cues in DOMAIN_TAXONOMY.items():
        score = 0
        for cue in cues:
            if cue in title_low:
                score += 6
            elif cue in body_low:
                score += 2
        if score > best_score:
            best_score = score
            best_domain = domain
    if best_score >= 4:
        return best_domain
    if fallback and not is_generic_domain(fallback):
        return fallback[:16]
    if best_score >= 2:
        return best_domain
    return (fallback or title or "未分类")[:16]


def shared_relation_label(a: Concept, b: Concept) -> str | None:
    """Find a meaningful semantic relation label between two non-identical concepts."""
    ta, tb = key(a.title), key(b.title)
    pair = {ta, tb}
    if "kv" in pair:
        if pair & {"gqa", "mqa"}:
            return "共享键值，降低缓存开销"
        if "自回归" in pair:
            return "复用历史计算"
    if pair == {"mqa", "gqa"}:
        return "共享粒度不同"
    if "自注意力" in pair and pair & {"mqa", "gqa", "mha"}:
        return "注意力变体"
    if "动态规划" in pair and pair & {"01背包", "完全背包", "逆序遍历容量", "恰好装满背包"}:
        return "经典背包模型"
    if pair == {"广度优先搜索", "深度优先搜索"}:
        return "图遍历策略对比"
    if "反向传播" in pair and "梯度下降" in pair:
        return "梯度计算与参数更新"
    if "词嵌入" in pair and pair & {"自注意力", "位置编码"}:
        return "Transformer 输入表示"
    # Direct mention by title or normalized parenthetical base
    base_a = re.sub(r"[（(][^）)]{1,40}[）)]", "", a.title).strip()
    base_b = re.sub(r"[（(][^）)]{1,40}[）)]", "", b.title).strip()
    if (len(base_b) > 1 and base_b.casefold() in a.summary.casefold()) or (
        len(base_a) > 1 and base_a.casefold() in b.summary.casefold()
    ):
        return "定义中提及"
    # Semantic keyword overlap in same inferred domain (avoid noisy unrelated links)
    da = infer_domain(a.title, a.summary)
    db = infer_domain(b.title, b.summary)
    if da == db and da in DOMAIN_TAXONOMY:
        tokens_a = _token_bag(f"{a.title} {a.summary}")
        tokens_b = _token_bag(f"{b.title} {b.summary}")
        overlap = tokens_a & tokens_b
        if len(overlap) >= 3:
            return f"同属{da}关联"
    return None


def classify_for_brain(
    node: ConsolidateNode,
    brain_index: list[IndexEntry],
    linked_target: IndexEntry | None = None,
) -> DomainProposal | None:
    """Propose a consistent Brain domain_tag, preferring existing Brain taxonomy."""
    current = (node.domain_tag or "").strip()
    inferred = infer_domain(node.title, node.summary)
    inferred_known = inferred in DOMAIN_TAXONOMY

    # Gather existing non-generic Brain domains and their keyword profiles.
    domain_members: dict[str, list[IndexEntry]] = defaultdict(list)
    for entry in brain_index:
        tag = (entry.domain_tag or "").strip()
        if tag and not is_generic_domain(tag):
            domain_members[tag].append(entry)

    # If the node already carries an existing Brain domain that matches its inferred domain, keep it.
    if current in domain_members and (not inferred_known or current == inferred):
        return None

    # 1. Score existing Brain domains to reuse taxonomy and prevent lane fragmentation.
    node_tokens = _token_bag(f"{node.title} {node.summary}")
    scores: Counter[str] = Counter()
    for domain, members in domain_members.items():
        if inferred_known and domain == inferred:
            scores[domain] += 10
        if linked_target and (linked_target.domain_tag or "").strip() == domain:
            scores[domain] += 6
        # Check domain name itself appearing in node title/summary or current tag
        if domain.casefold() in f"{node.title} {node.summary} {current}".casefold():
            scores[domain] += 5
        # Overlap with members of this Brain domain
        domain_tokens: set[str] = set()
        for m in members:
            domain_tokens.update(_token_bag(f"{m.title} {m.summary}"))
        shared = len(node_tokens & domain_tokens)
        if shared >= 2:
            scores[domain] += min(6, shared)

    if scores:
        best_domain, best_score = scores.most_common(1)[0]
        # Historical labels can exceed the proposal limit. Never truncate a
        # saved domain into a new, near-duplicate lane or abort consolidation.
        if best_domain == current or len(best_domain) > MAX_PROPOSED_DOMAIN_LENGTH:
            return None
        # Reclassify into an existing Brain domain when clearly aligned or current tag is generic/title-copy.
        weak_current = is_generic_domain(current) or current == node.title
        if best_score >= 6 or (weak_current and best_score >= 3):
            if linked_target and (linked_target.domain_tag or "").strip() == best_domain:
                reason = f"与大脑已有概念「{linked_target.title}」关联紧密，建议归入已有领域「{best_domain}」"
            else:
                reason = f"与大脑已有领域「{best_domain}」主题一致，归入同一分类避免泳道分散"
            return DomainProposal(
                concept_id=node.id, domain_tag=best_domain, reason=reason
            )

    # 2. Otherwise, replace generic / canvas-title-like tags with a clean semantic discipline tag.
    if inferred_known and inferred != current and (is_generic_domain(current) or current == node.title):
        return DomainProposal(
            concept_id=node.id,
            domain_tag=inferred,
            reason=f"原标签「{current or '未分类'}」不够明确，按概念主题归类为「{inferred}」",
        )
    return None
