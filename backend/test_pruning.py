"""Isolated pruning tests. No API initialization, model calls or file operations."""

from copy import deepcopy
from itertools import permutations

import pytest
from pydantic import BaseModel

from .pruning import prune_sparse_edges


class Node(BaseModel):
    id: str


class Edge(BaseModel):
    source: str
    target: str
    relation_type: str
    priority: str
    label: str


def edge(source, target, relation="prerequisite", priority="secondary", **attributes):
    return {
        "source": source,
        "target": target,
        "relation_type": relation,
        "priority": priority,
        "label": "约束",
        **attributes,
    }


def test_remove_dirty_references_and_prefer_core_without_mutating_inputs():
    core = Edge(**edge("a", "b", "causal", "core"))
    candidates = [
        edge("a", "b"),
        edge("a", "a", "evolution"),
        edge("c", "unknown", "contrast"),
        edge("missing", "a"),
        {"source": "a"},
        core,
    ]
    before = deepcopy(candidates)
    result = prune_sparse_edges([], ["a", Node(id="b"), {"id": "c"}], [], candidates)
    assert result == [core] and result[0] is core
    assert candidates == before


def test_existing_aliases_block_duplicates_and_only_directed_edges_form_paths():
    old = [edge("a", "b", "cause"), edge("b", "c", "compare"), edge("c", "d", "cross")]
    before = deepcopy(old)
    additions = [
        edge("a", "b", "evolution", "core"),
        edge("c", "b", "contrast"),
        edge("c", "y"),
        edge("b", "y"),
        edge("d", "z"),
        edge("c", "z"),
    ]
    result = prune_sparse_edges(["a", "b", "c", "d"], ["x", "y", "z", "w"], old, additions)
    assert old == before
    assert all(e in additions for e in result)
    assert additions[0] not in result and additions[1] not in result
    assert sum(e["target"] == "y" for e in result) == 2
    assert sum(e["target"] == "z" for e in result) == 2


def test_ignore_bad_existing_edges_in_reachability_and_degree_counts():
    old = [edge("a", "ghost"), edge("ghost", "b"), edge("a", "a"), {}, None]
    new = [edge("a", "x"), edge("b", "x")]
    assert prune_sparse_edges(["a", "b"], ["x", "y"], old, new) == new


def test_combined_legacy_and_new_path_removes_only_the_directed_shortcut():
    old = [edge("a", "b", "cause"), edge("b", "c", "evolution")]
    chain = [edge("c", "x", "causal"), edge("x", "y")]
    contrast = edge("a", "y", "contrast", "core")
    candidates = [*chain, edge("a", "y", "evolution", "core"), contrast, edge("y", "a", "contrast")]
    result = prune_sparse_edges(["a", "b", "c"], ["x", "y"], old, candidates)
    assert len(result) == 3
    assert all(item in result for item in [*chain, contrast])


def test_contrast_never_supplies_a_directed_path():
    triangle = [edge("a", "b"), edge("b", "c", "contrast"), edge("a", "c")]
    result = prune_sparse_edges([], ["a", "b", "c"], [], triangle)
    assert len(result) == 3


def test_cycle_does_not_destroy_both_routes_and_outcome_is_order_independent():
    ab = edge("a", "b", priority="core")
    ac = edge("a", "c")
    bc = edge("b", "c")
    cb = edge("c", "b")
    for order in permutations([ab, ac, bc, cb]):
        result = prune_sparse_edges([], ["a", "b", "c"], [], order)
        assert result == [ab, bc, cb]


def test_reachability_is_preserved_in_every_three_node_directed_graph():
    # Independent closure check, including graphs where multiple cycles overlap.
    nodes = ["a", "b", "c"]
    possible = [edge(a, b) for a, b in permutations(nodes, 2)]

    def closure(links):
        reachable = {(item["source"], item["target"]) for item in links}
        for via in nodes:
            for start, end in permutations(nodes, 2):
                if (start, via) in reachable and (via, end) in reachable:
                    reachable.add((start, end))
        return reachable

    for mask in range(1 << len(possible)):
        links = [item for i, item in enumerate(possible) if mask & (1 << i)]
        reduced = prune_sparse_edges([], nodes, [], links)
        expected = closure(links)
        assert closure(reduced) == expected
        for i in range(len(reduced)):
            assert closure(reduced[:i] + reduced[i + 1 :]) != expected


@pytest.mark.parametrize("count", [1, 2, 3, 4, 8])
def test_bridge_budget_counts_both_directions_but_not_internal_edges(count):
    new_nodes = [f"n{i}" for i in range(count)]
    bridges = [edge(n, "a", "contrast") for n in new_nodes] + [edge("b", n) for n in new_nodes]
    internal = [edge(n, "n0", "contrast") for n in new_nodes[1:]]
    result = prune_sparse_edges(["a", "b"], new_nodes, [], [*bridges, *internal])
    assert all(e in result for e in internal)
    assert sum(e in bridges for e in result) == min(4, count)


def test_cap_two_bridges_per_new_node_even_below_global_budget():
    bridges = [edge("n", "a"), edge("n", "b", "contrast"), edge("c", "n", "causal", "core")]
    result = prune_sparse_edges(["a", "b", "c"], ["n", "x", "y", "z"], [], bridges)
    assert len(result) == 2 and bridges[2] in result


def test_core_wins_then_lower_total_degree_then_stable_ids():
    existing = [edge("a", "b", "contrast"), edge("a", "c", "contrast")]
    candidates = [edge("a", "new"), edge("b", "new"), edge("c", "new")]
    for order in permutations(candidates):
        assert prune_sparse_edges(["a", "b", "c"], ["new"], existing, order) == [candidates[1]]
    candidates[0]["priority"] = "core"
    assert prune_sparse_edges(["a", "b", "c"], ["new"], existing, candidates) == [candidates[0]]


def test_parallel_equal_priority_candidates_use_stable_edge_id():
    later = edge("a", "b", id="later")
    first = edge("a", "b", id="first")
    for order in [[later, first], [first, later]]:
        result = prune_sparse_edges([], ["a", "b"], [], order)
        assert result == [first] and result[0] is first
