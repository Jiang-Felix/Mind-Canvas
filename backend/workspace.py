"""Validated, atomically replaced project JSON. The JSON itself is a portable backup."""

import hashlib
import os
import tempfile
from datetime import datetime
from pathlib import Path
from threading import Lock
from typing import Annotated, Literal, Self

from fastapi import APIRouter, HTTPException, Response
from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationError,
    model_validator,
)

from .schemas import Mastery, Priority, RelationType


def safe_id(value: str) -> str:
    # Same restrictions as the frontend's JS object keys and React Flow handles.
    if value in {
        "__proto__",
        "constructor",
        "isPrototypeOf",
        "hasOwnProperty",
        "toString",
        "valueOf",
        "toLocaleString",
        "propertyIsEnumerable",
        "__defineGetter__",
        "__defineSetter__",
        "__lookupGetter__",
        "__lookupSetter__",
    }:
        raise ValueError("请更换保留的 ID")
    return value


def iso_date(value: str) -> str:
    datetime.fromisoformat(value)
    return value


Id = Annotated[str, StringConstraints(pattern=r"^[\p{L}\p{N}_-]+$"), AfterValidator(safe_id)]
Title = Annotated[str, StringConstraints(pattern=r"\S")]
CreatedAt = Annotated[str, AfterValidator(iso_date)]


class Record(BaseModel):
    model_config = ConfigDict(strict=True, allow_inf_nan=False, extra="forbid")

    def retain_missing(self, previous: Self, *names: str):
        # Omission by an older client is different from an explicit [] or null.
        for name in names:
            if name not in self.model_fields_set and name in previous.model_fields_set:
                setattr(self, name, getattr(previous, name))


class Point(Record):
    x: float
    y: float


class NodeRef(Point):
    concept_id: Id
    status: Literal["draft", "synced"]


class CrystallizedRef(Record):
    node_id: Id
    node_title: Title
    excerpt: str = ""


class ChatMessage(Record):
    id: Id
    role: Literal["user", "assistant"]
    content: str
    referenced_node_ids: list[Id] = Field(default_factory=list)
    created_at: CreatedAt
    crystallized_refs: list[CrystallizedRef] = Field(default_factory=list)


class SourceChatRef(Record):
    canvas_id: Id
    message_id: Id
    excerpt: str


class ReviewStepRecord(Record):
    model_config = ConfigDict(strict=True, allow_inf_nan=False, extra="ignore")

    concept_id: Id
    reason: str = ""
    priority: int = Field(default=2, ge=1, le=4)

    @model_validator(mode="before")
    @classmethod
    def normalize_fields(cls, value):
        if not isinstance(value, dict):
            return value
        data = dict(value)
        if data.get("reason") is None:
            data["reason"] = ""
        if data.get("priority") is None:
            data["priority"] = 2
        elif isinstance(data["priority"], float) and data["priority"].is_integer():
            data["priority"] = max(1, min(4, int(data["priority"])))
        elif isinstance(data["priority"], int) and not isinstance(data["priority"], bool):
            data["priority"] = max(1, min(4, data["priority"]))
        return data


class ReviewSession(Record):
    model_config = ConfigDict(strict=True, allow_inf_nan=False, extra="ignore")

    plan_id: Id
    node_ids: list[Id]
    steps: list[ReviewStepRecord] = Field(default_factory=list)
    current_index: int = Field(default=0, ge=0)
    completed_node_ids: list[Id] = Field(default_factory=list)
    initial_mastery: dict[Id, Mastery] = Field(default_factory=dict)
    status: Literal["idle", "active", "completed"] = "idle"

    @model_validator(mode="before")
    @classmethod
    def normalize_defaults(cls, value):
        if not isinstance(value, dict):
            return value
        data = dict(value)
        for key, default in (
            ("steps", []),
            ("completed_node_ids", []),
            ("initial_mastery", {}),
            ("current_index", 0),
            ("status", "idle"),
        ):
            if key in data and data[key] is None:
                data[key] = default
        idx = data.get("current_index")
        if isinstance(idx, float) and idx.is_integer():
            data["current_index"] = int(idx)
        return data


class Canvas(Record):
    canvas_id: Id
    title: Title
    created_at: CreatedAt
    node_refs: list[NodeRef]
    edge_ids: list[Id]
    chat_messages: list[ChatMessage] = Field(default_factory=list)
    review_session: ReviewSession | None = None


class AnalogyRecord(Record):
    id: Id
    analogy: str
    counterexample: str


class SocraticLog(Record):
    id: Id
    question: str
    answer: str = ""
    feedback: str = ""
    suggested_mastery: Mastery | None = None


class StoredConcept(Record):
    id: Id
    title: Title
    summary: str
    domain_tag: str
    mastery: Mastery
    notes: str = ""
    analogies: list[AnalogyRecord]
    socratic_logs: list[SocraticLog]
    source_canvas_ids: list[Id]
    source_chat_ref: SourceChatRef | None = None


class StoredEdge(Record):
    id: Id
    source: Id
    target: Id
    label: str
    relation_type: RelationType | Literal["cross", "compare", "cause"]
    priority: Priority = "core"
    comparison_note: str = ""


def unique(values: list[str]) -> set[str]:
    ids = set(values)
    if len(ids) != len(values):
        raise ValueError("工作区中存在重复的 ID")
    return ids


class Workspace(Record):
    global_concepts: list[StoredConcept]
    global_edges: list[StoredEdge]
    canvases: list[Canvas]
    brain_positions: dict[Id, Point] = Field(default_factory=dict)
    brain_review_session: ReviewSession | None = None

    @model_validator(mode="after")
    def validate_references(self) -> Self:
        concepts = unique([c.id for c in self.global_concepts])
        canvases = unique([c.canvas_id for c in self.canvases])
        unique([e.id for e in self.global_edges])
        edges = {e.id: e for e in self.global_edges}
        for item in self.global_concepts:
            unique([a.id for a in item.analogies])
            unique([q.id for q in item.socratic_logs])
            if not unique(item.source_canvas_ids) <= canvases:
                raise ValueError("找不到概念的来源画布")
        for edge in self.global_edges:
            if edge.source == edge.target or not {edge.source, edge.target} <= concepts:
                raise ValueError("关系两端必须是不同的有效概念")
        for canvas in self.canvases:
            # Chat is historical. IDs can outlive a removed card or source canvas.
            unique([msg.id for msg in canvas.chat_messages])
            nodes = unique([ref.concept_id for ref in canvas.node_refs])
            if not nodes <= concepts:
                raise ValueError("画布包含无效的概念引用")
            for key in unique(canvas.edge_ids):
                edge = edges.get(key)
                if not edge or not {edge.source, edge.target} <= nodes:
                    raise ValueError("画布包含无效的关系引用")
        if not self.brain_positions.keys() <= concepts:
            raise ValueError("坐标对应的概念不存在")
        return self

    def client_view(self) -> dict:
        # Supply the new defaults without changing the on-disk bytes, revision,
        # or the presence of unrelated optional fields in older workspaces.
        data = self.model_dump(exclude_unset=True)
        if self.brain_review_session is not None:
            data["brain_review_session"] = self.brain_review_session.model_dump()
        for canvas, record in zip(data["canvases"], self.canvases, strict=True):
            for message in canvas.setdefault("chat_messages", []):
                message.setdefault("referenced_node_ids", [])
                message.setdefault("crystallized_refs", [])
            if record.review_session is not None:
                canvas["review_session"] = record.review_session.model_dump()
        for concept in data["global_concepts"]:
            concept.setdefault("source_chat_ref", None)
        return data

    def preserve_omitted_fields(self, previous: Self):
        self.retain_missing(previous, "brain_review_session")
        canvases = {c.canvas_id: c for c in previous.canvases}
        for canvas in self.canvases:
            old = canvases.get(canvas.canvas_id)
            if not old:
                continue
            canvas.retain_missing(old, "review_session")
            if "chat_messages" not in canvas.model_fields_set:
                canvas.retain_missing(old, "chat_messages")
                continue
            messages = {m.id: m for m in old.chat_messages}
            for msg in canvas.chat_messages:
                if msg.id in messages:
                    msg.retain_missing(messages[msg.id], "referenced_node_ids", "crystallized_refs")
        concepts = {c.id: c for c in previous.global_concepts}
        for concept in self.global_concepts:
            if concept.id in concepts:
                concept.retain_missing(concepts[concept.id], "source_chat_ref")
        edges = {e.id: e for e in previous.global_edges}
        for edge in self.global_edges:
            if edge.id in edges:
                edge.retain_missing(edges[edge.id], "priority")

    def encoded(self) -> bytes:
        return (self.model_dump_json(indent=2, exclude_unset=True) + "\n").encode("utf-8")


class SaveWorkspace(Record):
    workspace: Workspace
    revision: str | None
    backup: bool = False
    backup_workspace: Workspace | None = None


def atomic_write(path: Path, data: bytes):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp_path = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
            temp_path = Path(temp.name)
            temp.write(data)
            temp.flush()
            os.fsync(temp.fileno())
        temp_path.replace(path)
    finally:
        if temp_path:
            temp_path.unlink(missing_ok=True)


def revision(data: bytes | None):
    return hashlib.sha256(data).hexdigest() if data is not None else None


def workspace_router(directory: Path) -> APIRouter:
    router = APIRouter()
    path = directory / "workspace.json"
    # Serialize the revision check, optional backup, and replacement in the local API.
    lock = Lock()

    def read():
        try:
            raw = path.read_bytes()
            workspace = Workspace.model_validate_json(raw)
            return raw, workspace
        except FileNotFoundError:
            return None, None
        except ValidationError as exc:
            raise HTTPException(
                500, "工作区文件损坏或引用无效，已停止写入。请检查 workspace.json。"
            ) from exc
        except OSError as exc:
            raise HTTPException(500, "无法读取工作区。请检查文件权限。") from exc

    @router.get("/api/workspace")
    def load_workspace(response: Response):
        response.headers["Cache-Control"] = "no-store"
        with lock:
            raw, workspace = read()
        return {
            "workspace": workspace.client_view() if workspace else None,
            "revision": revision(raw),
        }

    @router.put("/api/workspace")
    def save_workspace(payload: SaveWorkspace):
        backup_path = None
        with lock:
            raw, previous = read()
            if revision(raw) != payload.revision:
                raise HTTPException(409, "工作区已被其他窗口修改。请先导出本地副本，再刷新页面。")
            if previous is not None and not payload.backup:
                payload.workspace.preserve_omitted_fields(previous)
            new = payload.workspace.encoded()
            try:
                if payload.backup:
                    if raw is None:
                        initial = payload.backup_workspace or Workspace(
                            global_concepts=[], global_edges=[], canvases=[], brain_positions={}
                        )
                        raw = initial.encoded()
                    stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
                    backup = directory / "backups" / f"workspace-{stamp}.json"
                    atomic_write(backup, raw)
                    backup_path = backup.as_posix()
                atomic_write(path, new)
            except OSError as exc:
                raise HTTPException(
                    500, "无法备份或保存工作区。请检查目录权限和可用空间。"
                ) from exc
        return {"revision": revision(new), "backup_path": backup_path}

    return router
