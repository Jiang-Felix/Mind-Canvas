import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from .main import create_app

URL = "/api/workspace"
EMPTY = {"canvases": [], "global_concepts": [], "global_edges": [], "brain_positions": {}}


def workspace(title="知识网络"):
    concepts = [
        {
            "id": key,
            "title": key,
            "summary": "概念定义",
            "domain_tag": "演示",
            "mastery": "weak",
            "notes": "学习笔记",
            "source_canvas_ids": ["canvas"],
            "analogies": [{"id": "a", "analogy": "类比", "counterexample": "反例"}],
            "socratic_logs": [{"id": "q", "question": "如何理解？", "suggested_mastery": None}],
        }
        for key in ["甲", "b"]
    ]
    return {
        "global_concepts": concepts,
        "global_edges": [
            {
                "id": "edge",
                "source": "甲",
                "target": "b",
                "label": "前置",
                "relation_type": "prerequisite",
            }
        ],
        "brain_positions": {"甲": {"x": 0, "y": 0}},
        "canvases": [
            {
                "canvas_id": "canvas",
                "title": title,
                "created_at": "2026-10-10T12:00:00Z",
                "edge_ids": ["edge"],
                "node_refs": [
                    {"concept_id": "甲", "x": 0.0, "y": 0, "status": "synced"},
                    {"concept_id": "b", "x": 123.45, "y": 12, "status": "draft"},
                ],
            }
        ],
    }


def expected_legacy_view(title="知识网络"):
    ws = workspace(title)
    ws["canvases"][0]["chat_messages"] = []
    for item in ws["global_concepts"]:
        item["source_chat_ref"] = None
    return ws


def with_chat(title="知识网络"):
    ws = expected_legacy_view(title)
    ws["canvases"][0]["chat_messages"] = [
        {
            "id": "ask",
            "role": "user",
            "content": "请解释甲和 b。",
            "referenced_node_ids": ["甲", "b"],
            "created_at": "2026-12-12T09:42:00+08:00",
            "crystallized_refs": [],
        },
        {
            "id": "reply",
            "role": "assistant",
            "content": "甲提供了基础。\nb 是应用。",
            "referenced_node_ids": [],
            "created_at": "2026-12-12T09:42:01+08:00",
            "crystallized_refs": [
                {"node_id": "甲", "node_title": "甲"},
                {"node_id": "b", "node_title": "b", "excerpt": "b 是应用。"},
            ],
        },
    ]
    ws["global_concepts"][1]["source_chat_ref"] = {
        "canvas_id": "canvas",
        "message_id": "reply",
        "excerpt": "b 是应用。",
    }
    ws["global_edges"][0]["priority"] = "secondary"
    return ws


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setenv("MINDCANVAS_DATA_DIR", str(tmp_path / "data"))
    with TestClient(create_app()) as client:
        yield client


def put(api, ws, revision=None, **options):
    return api.put(URL, json={"workspace": ws, "revision": revision, **options})


def test_missing_workspace_reads_without_creating_files(api, tmp_path):
    assert api.get(URL).json() == {"workspace": None, "revision": None}
    assert not (tmp_path / "data").exists()


def test_workspace_survives_restart_without_wrapping_the_json(api, tmp_path):
    initial = workspace()
    saved = put(api, initial)
    assert saved.status_code == 200 and not saved.json()["backup_path"]
    revision = saved.json()["revision"]
    assert revision and json.loads((tmp_path / "data/workspace.json").read_bytes()) == initial
    with TestClient(create_app(data_dir=tmp_path / "data")) as reopened:
        assert reopened.get(URL).json() == {
            "workspace": expected_legacy_view(),
            "revision": revision,
        }
        assert put(reopened, EMPTY, revision).json()["revision"] != revision
    assert api.get(URL).json()["workspace"] == EMPTY


def test_old_revision_and_create_only_cannot_clobber_data(api, tmp_path):
    revision = put(api, workspace()).json()["revision"]
    assert put(api, workspace("新版本"), revision).status_code == 200
    for stale in [revision, None]:
        rejected = put(api, workspace("过期版本"), stale, backup=True)
        assert rejected.status_code == 409 and rejected.json()["detail"]
    assert api.get(URL).json()["workspace"] == expected_legacy_view("新版本")
    assert not (tmp_path / "data/backups").exists()


def test_concurrent_updates_preserve_one_winner(api):
    revision = put(api, workspace()).json()["revision"]
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda i: put(api, workspace(f"更新{i}"), revision), range(4)))
    assert sorted(r.status_code for r in results) == [200, 409, 409, 409]
    winner = next(i for i, r in enumerate(results) if r.status_code == 200)
    assert api.get(URL).json()["workspace"] == expected_legacy_view(f"更新{winner}")


@pytest.mark.parametrize("prior", [None, workspace("首次导入前")])
def test_import_always_records_previous_snapshot(api, tmp_path, prior):
    first = put(api, workspace(), backup=True, backup_workspace=prior).json()
    backup_dir = tmp_path / "data/backups"
    path = backup_dir / Path(first["backup_path"]).name
    assert path.match("workspace-*.json") and json.loads(path.read_bytes()) == (prior or EMPTY)
    second = put(api, EMPTY, first["revision"], backup=True, backup_workspace=EMPTY).json()
    assert first["backup_path"] != second["backup_path"]
    assert json.loads((backup_dir / Path(second["backup_path"]).name).read_bytes()) == workspace()
    assert len(list(backup_dir.glob("workspace-*.json"))) == 2


@pytest.mark.parametrize(
    "invalidate",
    [
        lambda w: w["global_concepts"].append(w["global_concepts"][0]),
        lambda w: w["global_edges"][0].update(source="b"),
        lambda w: w["global_edges"][0].update(target="missing"),
        lambda w: w["global_edges"][0].update(comparison_note=None),
        lambda w: w["global_concepts"][0]["socratic_logs"][0].update(answer=None),
        lambda w: w["global_concepts"][0].update(mastery="ok"),
        lambda w: w["global_concepts"][0].update(id="__proto__"),
        lambda w: w["global_concepts"][0].update(source_canvas_ids=["unknown"]),
        lambda w: w["canvases"][0].update(created_at="yesterday"),
        lambda w: w["canvases"][0]["node_refs"].pop(),
        lambda w: w["canvases"][0]["node_refs"][0].update(x="oops"),
        lambda w: w["canvases"][0].update(title="   "),
        lambda w: w["brain_positions"].update(unknown={"x": 0, "y": 0}),
    ],
)
def test_validation_runs_before_any_file_change(api, tmp_path, invalidate):
    invalid = workspace()
    invalidate(invalid)
    response = put(api, invalid, backup=True)
    assert response.status_code == 422 and response.json()["detail"]
    assert not (tmp_path / "data").exists()


def test_damaged_file_is_never_replaced_implicitly(api, tmp_path):
    path = tmp_path / "data/workspace.json"
    path.parent.mkdir()
    path.write_bytes(b'{"damaged"')
    assert api.get(URL).status_code == 500
    assert put(api, workspace()).status_code == 500
    assert path.read_bytes() == b'{"damaged"'


def test_failed_backup_cancels_import(api, tmp_path):
    revision = put(api, workspace()).json()["revision"]
    (tmp_path / "data/backups").write_bytes(b"not a directory")
    assert put(api, EMPTY, revision, backup=True).status_code == 500
    assert api.get(URL).json() == {"workspace": expected_legacy_view(), "revision": revision}


def test_failed_replace_keeps_old_data_and_cleans_tempfile(api, tmp_path, monkeypatch):
    revision = put(api, workspace()).json()["revision"]
    data = tmp_path / "data"
    before = set(data.iterdir())

    def block_replace(*args):
        raise PermissionError

    monkeypatch.setattr(Path, "replace", block_replace)
    assert put(api, EMPTY, revision).status_code == 500
    assert api.get(URL).json() == {"workspace": expected_legacy_view(), "revision": revision}
    assert set(data.iterdir()) == before


def test_get_projects_chat_defaults_without_rewriting_legacy_file(api, tmp_path):
    path = tmp_path / "data/workspace.json"
    path.parent.mkdir()
    raw = json.dumps(workspace(), ensure_ascii=False, sort_keys=True).encode()
    path.write_bytes(raw)
    before = path.stat().st_mtime_ns
    assert api.get(URL).json() == {
        "workspace": expected_legacy_view(),
        "revision": hashlib.sha256(raw).hexdigest(),
    }
    assert path.stat().st_mtime_ns == before and path.read_bytes() == raw


def test_get_supplies_missing_message_lists(api):
    ws = with_chat()
    first, second = ws["canvases"][0]["chat_messages"]
    del first["crystallized_refs"], second["referenced_node_ids"]
    assert put(api, ws).status_code == 200
    assert api.get(URL).json()["workspace"] == with_chat()


def test_ordinary_legacy_edits_preserve_omitted_chat_fields_by_id(api):
    revision = put(api, with_chat()).json()["revision"]
    older = workspace("改名")
    older["global_concepts"].reverse()
    revision = put(api, older, revision).json()["revision"]
    expected = with_chat("改名")
    expected["global_concepts"].reverse()
    assert api.get(URL).json()["workspace"] == expected

    partial = with_chat()
    partial["canvases"][0]["chat_messages"][0].pop("referenced_node_ids")
    partial["canvases"][0]["chat_messages"][1].pop("crystallized_refs")
    partial["canvases"][0]["chat_messages"].reverse()
    assert put(api, partial, revision).status_code == 200
    expected = with_chat()
    expected["canvases"][0]["chat_messages"].reverse()
    assert api.get(URL).json()["workspace"] == expected


def test_omitted_chat_is_not_copied_to_a_different_canvas_or_concept(api):
    revision = put(api, with_chat()).json()["revision"]
    ws = workspace()
    canvas = ws["canvases"][0]
    canvas["canvas_id"] = "other"
    for concept in ws["global_concepts"]:
        concept["source_canvas_ids"] = ["other"]
    ws["global_concepts"][1]["id"] = "replacement"
    canvas["node_refs"][1]["concept_id"] = "replacement"
    ws["global_edges"][0]["target"] = "replacement"
    assert put(api, ws, revision).status_code == 200
    result = api.get(URL).json()["workspace"]
    assert result["canvases"][0]["chat_messages"] == []
    assert result["global_concepts"][1]["source_chat_ref"] is None


def test_historical_node_titles_and_excerpts_survive_card_removal(api):
    ws = with_chat()
    ws["global_concepts"].pop()
    ws["global_edges"].clear()
    ws["canvases"][0]["node_refs"].pop()
    ws["canvases"][0]["edge_ids"].clear()
    assert put(api, ws).status_code == 200
    assert api.get(URL).json()["workspace"] == ws


def test_explicit_empty_history_and_null_provenance_clear_old_data(api):
    revision = put(api, with_chat()).json()["revision"]
    cleared = expected_legacy_view()
    cleared["global_edges"][0]["priority"] = "core"
    assert put(api, cleared, revision).status_code == 200
    assert api.get(URL).json()["workspace"] == cleared


def test_replacement_backs_up_history_without_copying_it_into_incoming_workspace(api, tmp_path):
    revision = put(api, with_chat()).json()["revision"]
    path = tmp_path / "data/workspace.json"
    before = path.read_bytes()
    result = put(api, workspace(), revision, backup=True).json()
    assert Path(result["backup_path"]).read_bytes() == before
    assert json.loads(before) == with_chat()
    assert json.loads(path.read_bytes()) == workspace()
    assert api.get(URL).json()["workspace"] == expected_legacy_view()


@pytest.mark.parametrize(
    "relation", ["prerequisite", "cause", "cross", "compare", "causal", "evolution", "contrast"]
)
def test_legacy_and_new_relations_round_trip_with_priority(api, relation):
    ws = with_chat()
    ws["global_edges"][0]["relation_type"] = relation
    assert put(api, ws).status_code == 200
    assert api.get(URL).json()["workspace"] == ws


@pytest.mark.parametrize(
    "invalidate",
    [
        lambda w: w["canvases"][0].update(chat_messages=None),
        lambda w: w["canvases"][0]["chat_messages"][1].update(id="ask"),
        lambda w: w["canvases"][0]["chat_messages"][0].update(role="system"),
        lambda w: w["canvases"][0]["chat_messages"][1].update(created_at="yesterday"),
        lambda w: w["canvases"][0]["chat_messages"][0].update(referenced_node_ids=["__proto__"]),
        lambda w: w["canvases"][0]["chat_messages"][1]["crystallized_refs"][0].pop("node_title"),
        lambda w: w["global_concepts"][1]["source_chat_ref"].pop("message_id"),
        lambda w: w["global_edges"][0].update(priority="highest"),
        lambda w: w["global_edges"][0].update(relation_type="bad"),
    ],
)
def test_invalid_chat_or_edge_metadata_is_rejected_before_backup(api, tmp_path, invalidate):
    ws = with_chat()
    invalidate(ws)
    assert put(api, ws, backup=True).status_code == 422
    assert not (tmp_path / "data").exists()


def test_brain_review_is_independent_and_survives_legacy_saves(api):
    ws = workspace()
    ws["canvases"][0]["review_session"] = {"plan_id": "local", "node_ids": ["b"]}
    ws["brain_review_session"] = {
        "plan_id": "brain",
        "node_ids": ["甲", "deleted"],
        "steps": [{"concept_id": "甲", "reason": "回顾定义", "priority": 1}],
        "current_index": 1,
        "completed_node_ids": ["甲"],
        "initial_mastery": {"甲": "weak"},
        "status": "active",
    }
    saved = put(api, ws)
    assert saved.status_code == 200
    restored = api.get(URL).json()["workspace"]
    assert restored["brain_review_session"] == ws["brain_review_session"]
    assert restored["canvases"][0]["review_session"]["plan_id"] == "local"

    legacy = put(api, workspace("旧版保存"), saved.json()["revision"])
    assert legacy.status_code == 200
    updated = api.get(URL).json()["workspace"]
    assert updated["brain_review_session"] == ws["brain_review_session"]
    updated["brain_review_session"] = None
    assert put(api, updated, legacy.json()["revision"]).status_code == 200
    cleared = api.get(URL).json()["workspace"]
    assert cleared["brain_review_session"] is None
    assert cleared["canvases"][0]["review_session"] == restored["canvases"][0]["review_session"]


def test_brain_review_defaults_match_canvas_and_import_can_replace_it(api):
    ws = workspace()
    session = {"plan_id": "plan", "node_ids": ["甲"], "steps": [{"concept_id": "甲"}]}
    ws["canvases"][0]["review_session"] = session
    ws["brain_review_session"] = session
    saved = put(api, ws)
    assert saved.status_code == 200
    restored = api.get(URL).json()["workspace"]
    assert restored["brain_review_session"] == restored["canvases"][0]["review_session"]
    assert restored["brain_review_session"]["current_index"] == 0
    assert restored["brain_review_session"]["steps"][0]["priority"] == 2

    replaced = put(api, workspace(), saved.json()["revision"], backup=True)
    assert replaced.status_code == 200
    assert api.get(URL).json()["workspace"] == expected_legacy_view()


@pytest.mark.parametrize(
    "bad_fields",
    [
        {"private-input": "value"},
        {"brain_positions": {"private-input": {"x": "invalid", "y": 1}}},
    ],
)
def test_workspace_errors_do_not_echo_untrusted_keys(api, bad_fields):
    rejected = put(api, {**workspace(), **bad_fields})
    assert rejected.status_code == 422
    assert "private-input" not in rejected.json()["detail"]
    assert "workspace" in rejected.json()["detail"]


def test_review_session_round_trips_and_remains_backward_compatible(api):
    ws = with_chat()
    ws["canvases"][0]["review_session"] = {
        "plan_id": "plan-1",
        "node_ids": ["甲", "b", "deleted-node"],
        "steps": [
            {"concept_id": "甲", "reason": "先补薄弱点", "priority": 1},
            {"concept_id": "b", "reason": "检验边界", "priority": 2},
        ],
        "current_index": 1,
        "completed_node_ids": ["甲"],
        "initial_mastery": {"甲": "weak", "b": "vague"},
        "status": "active",
    }
    saved = put(api, ws)
    assert saved.status_code == 200
    revision = saved.json()["revision"]
    restored = api.get(URL).json()["workspace"]
    assert restored["canvases"][0]["review_session"] == ws["canvases"][0]["review_session"]

    # Older clients that omit review_session keep the stored session intact.
    older = workspace("保持复习进度")
    res = put(api, older, revision)
    assert res.status_code == 200
    revision = res.json()["revision"]
    assert (
        api.get(URL).json()["workspace"]["canvases"][0]["review_session"]
        == ws["canvases"][0]["review_session"]
    )

    # Explicit null clears review_session.
    cleared = with_chat("清空复习进度")
    cleared["canvases"][0]["review_session"] = None
    assert put(api, cleared, revision).status_code == 200
    assert api.get(URL).json()["workspace"]["canvases"][0]["review_session"] is None


def test_frontend_review_session_payload_saves_and_reads_back(api):
    """Simulate the exact JSON payload emitted by the frontend review controller."""
    ws = with_chat("XCPC")
    frontend_session = {
        "plan_id": "361097aa-7677-4cf9-ab4d-0babe5725b08",
        "node_ids": ["甲", "b"],
        "steps": [
            {
                "concept_id": "甲",
                "reason": "先复习 $O(V)$ 空间压缩与 $\\max$ 状态转移边界。",
                "priority": 1,
            },
            {
                "concept_id": "b",
                "reason": "结合反例检验边界条件。",
                "priority": 2,
            },
        ],
        "current_index": 0,
        "completed_node_ids": [],
        "initial_mastery": {"甲": "weak", "b": "weak"},
        "status": "active",
    }
    ws["canvases"][0]["review_session"] = frontend_session
    first = put(api, ws)
    assert first.status_code == 200
    rev = first.json()["revision"]
    loaded = api.get(URL).json()["workspace"]
    assert loaded["canvases"][0]["review_session"] == frontend_session

    # Simulate advancing, updating mastery, jumping, and completing the review session + benign tolerance.
    loaded["global_concepts"][0]["mastery"] = "mastered"
    loaded["canvases"][0]["review_session"] = {
        **frontend_session,
        "current_index": 1,
        "completed_node_ids": ["甲"],
        "status": "active",
    }
    stepped = put(api, loaded, rev)
    assert stepped.status_code == 200
    rev = stepped.json()["revision"]
    mid = api.get(URL).json()["workspace"]
    assert mid["global_concepts"][0]["mastery"] == "mastered"
    assert mid["canvases"][0]["review_session"]["current_index"] == 1
    assert mid["canvases"][0]["review_session"]["completed_node_ids"] == ["甲"]
    assert mid["canvases"][0]["review_session"]["initial_mastery"] == {"甲": "weak", "b": "weak"}

    mid["canvases"][0]["review_session"] = {
        **frontend_session,
        "current_index": 1,
        "completed_node_ids": ["甲", "b"],
        "status": "completed",
        "steps": [
            {"concept_id": "甲", "reason": None, "priority": 1.0, "extra_meta": "ignored"},
            {"concept_id": "b", "reason": "复盘完成", "priority": 4},
        ],
    }
    second = put(api, mid, rev)
    assert second.status_code == 200
    restored = api.get(URL).json()["workspace"]["canvases"][0]["review_session"]
    assert restored["status"] == "completed"
    assert restored["completed_node_ids"] == ["甲", "b"]
    assert restored["steps"] == [
        {"concept_id": "甲", "reason": "", "priority": 1},
        {"concept_id": "b", "reason": "复盘完成", "priority": 4},
    ]
