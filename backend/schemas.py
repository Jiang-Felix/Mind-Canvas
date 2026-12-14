"""Request and response contracts shared by local and remote agents."""

import re
from graphlib import TopologicalSorter
from typing import Annotated, Literal, Self

from pydantic import (
    BaseModel,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
Mastery = Literal["unlearned", "weak", "vague", "mastered"]
RelationType = Literal["prerequisite", "causal", "evolution", "contrast"]
Priority = Literal["core", "secondary"]
ActionLabel = Annotated[
    str, StringConstraints(strip_whitespace=True, pattern=r"^\p{Han}{2,4}$")
]


class Concept(BaseModel):
    # Keep this projection deliberately small. Pydantic drops notes and other UI fields.
    id: Text
    title: Text
    summary: str


class Node(Concept):
    summary: Text
    domain_tag: Text


class Edge(BaseModel):
    source: Text
    target: Text
    label: str = ""


class ExistingEdge(Edge):
    relation_type: RelationType | Literal["cause", "compare", "cross"]


class ExistingGraph(BaseModel):
    nodes: list[Concept]
    edges: list[ExistingEdge]

    @field_validator("nodes")
    @classmethod
    def distinct_ids(cls, nodes):
        if len({n.id for n in nodes}) != len(nodes):
            raise ValueError("已有概念 ID 必须唯一")
        return nodes


class Material(BaseModel):
    text: Text = Field(max_length=100_000)
    title: str | None = None
    mode: Literal["create", "append"] = "create"
    source_type: Literal["document", "chat_excerpt"] = "document"
    excerpt_context: str | None = Field(default=None, max_length=4000)
    existing_graph: ExistingGraph | None = None

    @model_validator(mode="after")
    def require_graph(self) -> Self:
        if self.mode == "append" and self.existing_graph is None:
            raise ValueError("增量建图需要 existing_graph")
        if self.mode == "create":
            self.existing_graph = None
        if self.source_type != "chat_excerpt":
            self.excerpt_context = None
        return self

    @property
    def minimum_nodes(self):
        if self.mode == "append" or self.source_type == "chat_excerpt":
            return 0
        return 6 if len("".join(self.text.split())) >= 300 else 1


def topic_key(title: str) -> str:
    normalized = re.sub(r"[\s_/-]+", "", title.casefold()).replace("零一背包", "01背包")
    if re.fullmatch(r"(?:经典|基础)?01背包(?:问题|模型)?", normalized):
        return "01背包"
    if re.search(r"(?:倒序|逆序)遍历(?:背包)?容量|容量(?:倒序|逆序)遍历", normalized):
        return "逆序遍历容量"
    if re.search(r"恰好装满|刚好装满", normalized):
        return "恰好装满背包"
    return normalized or title


KNAPSACK_LINKS = {"逆序遍历容量": "约束", "恰好装满背包": "衍生变体"}


class Prerequisite(Edge):
    label: ActionLabel
    relation_type: Literal["prerequisite"] = "prerequisite"
    priority: Priority = "core"

    @field_validator("label")
    @classmethod
    def action_label(cls, label):
        if label in {
            "阅读顺序",
            "相关",
            "关联",
            "提及",
            "前置",
            "前置概念",
            "先修",
            "依赖于",
            "依赖",
            "变体",
            "关系",
            "后续",
            "下一步",
        }:
            raise ValueError(
                "请使用表示前置概念作用的动词，如决定、约束、衍生变体、优化"
            )
        return label


class Graph(BaseModel):
    title: Text
    nodes: list[Node] = Field(min_length=1, max_length=10)
    edges: list[Prerequisite]

    @model_validator(mode="after")
    def valid_topology(self) -> Self:
        ids = {n.id for n in self.nodes}
        if len(ids) != len(self.nodes) or any(
            e.source == e.target or e.source not in ids or e.target not in ids
            for e in self.edges
        ):
            raise ValueError("节点 ID 必须唯一，且关系必须引用两个不同的已有节点")
        by_topic = {topic_key(n.title): n.id for n in self.nodes}
        if len(by_topic) != len(self.nodes):
            raise ValueError("请将同名和同义概念合并到同一节点")
        links = {(e.source, e.target) for e in self.edges}
        if len(links) != len(self.edges):
            raise ValueError("同一对概念之间只能有一条前置依赖")
        if "01背包" in by_topic:
            for detail in KNAPSACK_LINKS.keys() & by_topic.keys():
                if (by_topic["01背包"], by_topic[detail]) not in links:
                    raise ValueError(f"必须从 01 背包指向{detail}，不能反向")
        topology = TopologicalSorter()
        for source, target in links:
            topology.add(target, source)
        topology.prepare()  # A cycle raises CycleError, a ValueError handled by Pydantic.
        return self


class GraphEdge(Edge):
    label: ActionLabel
    relation_type: RelationType
    priority: Priority


class ReusedNode(BaseModel):
    id: Text
    supplementary_note: str | None = None


class IncrementalGraph(BaseModel):
    # Edges can point into the existing canvas. Check them only after IDs
    # have been resolved against the request and redundant cards folded in.
    title: Text = "补充概念"
    nodes: list[Node] = Field(max_length=10)
    edges: list[GraphEdge]
    reused_nodes: list[ReusedNode] = Field(default_factory=list)


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: Text


class ChatRequest(BaseModel):
    canvas_id: Text
    messages: list[ChatTurn] = Field(min_length=1)
    canvas_manifest: list[Concept]
    referenced_node_ids: list[Text] = Field(default_factory=list)

    @model_validator(mode="after")
    def check_context(self) -> Self:
        ids = {item.id for item in self.canvas_manifest}
        if len(ids) != len(self.canvas_manifest):
            raise ValueError("画布概念 ID 必须唯一")
        if not set(self.referenced_node_ids) <= ids:
            raise ValueError("引用了当前画布以外的概念")
        if self.messages[-1].role != "user":
            raise ValueError("请以用户问题结束对话")
        self.messages = self.messages[-20:]
        self.referenced_node_ids = list(dict.fromkeys(self.referenced_node_ids))
        return self


class ChatReply(BaseModel):
    content: str = Field(pattern=r"\S")


class Explain(BaseModel):
    concept: Concept
    other: Concept | None = None
    intent: Literal["compare", "cause"] = "compare"

    @model_validator(mode="after")
    def distinct(self) -> Self:
        if self.other and self.other.id == self.concept.id:
            raise ValueError("请选择两个不同的概念")
        return self


class Analogy(BaseModel):
    analogy: Text
    counterexample: Text


class Comparison(BaseModel):
    label: Text
    comparison_note: Text


class Dialogue(BaseModel):
    question: str
    answer: str | None = None
    feedback: str | None = None


class Ask(BaseModel):
    concept: Concept
    history: list[Dialogue] = Field(default_factory=list)

    @field_validator("history")
    @classmethod
    def recent_only(cls, items):
        return items[-10:]


class Evaluate(Ask):
    question: Text
    answer: Text


class Question(BaseModel):
    question: Text = Field(max_length=60)

    @field_validator("question")
    @classmethod
    def single_focus(cls, value):
        if not re.fullmatch(r"[^?？。！!；;\r\n]+[?？]", value):
            raise ValueError("只提一个问题，以一个问号结尾，无铺垫或附加句")
        prose = re.sub(r"「[^」]*」|\$[^$]*\$", "", value)
        cues = re.findall(
            r"为什么|为何|如何|怎么|哪[个些种一里]|什么|多少|是否|能否|吗", prose
        )
        if len(cues) > 1 or re.search(
            r"(?:并且?|以及|再|同时)(?:请)?(?:解释|说明|分析|举例|给出|比较|回答)",
            prose,
        ):
            raise ValueError("一次只检验一个知识点，不能并列提问")
        return value


class Feedback(BaseModel):
    feedback: Text
    suggested_mastery: Literal["weak", "vague", "mastered"] | None


class ConsolidateNode(Concept):
    domain_tag: str = ""


class IndexEntry(Concept):
    domain_tag: str = ""

    @field_validator("summary")
    @classmethod
    def short_summary(cls, summary: str):
        return " ".join(summary.split())[:160]


class Consolidate(BaseModel):
    nodes: list[ConsolidateNode] = Field(min_length=1)
    brain_index: list[IndexEntry]

    @field_validator("nodes", "brain_index")
    @classmethod
    def distinct_ids(cls, nodes):
        if len({n.id for n in nodes}) != len(nodes):
            raise ValueError("草稿和大脑索引各自的概念 ID 必须唯一")
        return nodes


class Merge(BaseModel):
    source: Text
    target: Text
    reason: Text


class CrossLink(Edge):
    label: Text


MAX_PROPOSED_DOMAIN_LENGTH = 24


class DomainProposal(BaseModel):
    concept_id: Text
    domain_tag: Text = Field(max_length=MAX_PROPOSED_DOMAIN_LENGTH)
    reason: Text


class Proposals(BaseModel):
    merge_proposals: list[Merge]
    cross_links: list[CrossLink]
    domain_proposals: list[DomainProposal] = Field(default_factory=list)


class ReviewNode(Concept):
    mastery: Mastery


class Plan(BaseModel):
    nodes: list[ReviewNode] = Field(min_length=1)
    edges: list[Edge]

    @field_validator("nodes")
    @classmethod
    def unique_ids(cls, nodes):
        if len({n.id for n in nodes}) != len(nodes):
            raise ValueError("计划中存在重复的节点 ID")
        return nodes


class ReviewStep(BaseModel):
    concept_id: Text
    reason: Text
    priority: int = Field(ge=1, le=4)


class ReviewPath(BaseModel):
    steps: list[ReviewStep] = Field(min_length=1)

    def check_order(self, source: Plan):
        ids = {n.id for n in source.nodes}
        position = {step.concept_id: i for i, step in enumerate(self.steps)}
        if ids != position.keys() or len(self.steps) != len(ids):
            raise ValueError("复习计划必须包含每个输入节点且仅一次")
        successors = {node: set() for node in ids}
        for edge in source.edges:
            if edge.source in ids and edge.target in ids:
                successors[edge.source].add(edge.target)
        for node, targets in successors.items():
            for target in targets:
                if position[node] <= position[target]:
                    continue
                # An inverted edge is only acceptable inside a directed cycle.
                visited = set()
                pending = [target]
                while pending and node not in visited:
                    current = pending.pop()
                    if current not in visited:
                        visited.add(current)
                        pending.extend(successors[current] - visited)
                if node not in visited:
                    raise ValueError(f"复习顺序错误，{node} 必须排在 {target} 之前")


def validate_references(source: BaseModel, output: BaseModel):
    """Reject invented IDs before any model-generated actions can reach the UI."""
    if (
        isinstance(source, Material)
        and isinstance(output, Graph)
        and len(output.nodes) < source.minimum_nodes
    ):
        raise ValueError("长资料必须提炼为 6 至 10 个核心概念")
    if isinstance(source, Consolidate) and isinstance(output, Proposals):
        draft = {n.id: n.domain_tag.strip() for n in source.nodes}
        known = {n.id for n in source.brain_index}
        merged = {m.source for m in output.merge_proposals}
        if len(merged) != len(output.merge_proposals):
            raise ValueError("每个草稿最多匹配一个合并目标")
        pairs = set()
        for proposal in output.merge_proposals + output.cross_links:
            if (
                proposal.source not in draft
                or proposal.target not in known
                or proposal.source == proposal.target
            ):
                raise ValueError("提案必须从当前节点指向大脑中的另一个节点")
            pair = (proposal.source, proposal.target)
            if pair in pairs:
                raise ValueError("同一对概念只能提出一次合并或关联建议")
            pairs.add(pair)
        if len({d.concept_id for d in output.domain_proposals}) != len(
            output.domain_proposals
        ):
            raise ValueError("每个草稿最多对应一条领域分类提案")
        for item in output.domain_proposals:
            if item.concept_id not in draft:
                raise ValueError("分类提案必须引用当前待沉淀的草稿节点")
            if item.concept_id in merged:
                raise ValueError("已提议合并的草稿无需再分类")
        output.domain_proposals = [
            item
            for item in output.domain_proposals
            if item.domain_tag != draft[item.concept_id]
        ]
    if isinstance(source, Plan) and isinstance(output, ReviewPath):
        output.check_order(source)
