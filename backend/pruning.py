"""Deterministic pruning of proposed edges for incremental graph updates."""

from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Any

_LEGACY = {"cause": "causal", "compare": "contrast"}
_DIRECTED = {"prerequisite", "causal", "evolution"}
_UNDIRECTED = {"contrast", "cross"}


def _field(item, name, default=None):
    if isinstance(item, Mapping):
        return item.get(name, default)
    return getattr(item, name, default)


def _node_ids(nodes):
    result = set()
    for node in nodes:
        key = node if isinstance(node, str) else _field(node, "id")
        if isinstance(key, str) and key.strip():
            result.add(key)
    return result


@dataclass(frozen=True)
class _Link:
    """Normalized keys for graph operations, preserving the caller's actual object."""

    source: str
    target: str
    kind: str
    raw: Any

    @property
    def signature(self):
        if self.kind in _DIRECTED:
            return ("directed", self.source, self.target)
        return (self.kind, *sorted((self.source, self.target)))

    @property
    def secondary(self):
        return _field(self.raw, "priority") != "core"

    @property
    def order(self):
        label = str(_field(self.raw, "label", ""))
        return (
            self.source,
            self.target,
            str(_field(self.raw, "id", "")),
            self.kind,
            len(label),
            label,
        )


def _clean(edges, valid_nodes):
    winners = {}
    for raw in edges:
        a, b = _field(raw, "source"), _field(raw, "target")
        relation = _field(raw, "relation_type", "prerequisite")
        if not all(isinstance(v, str) for v in (a, b, relation)):
            continue
        kind = _LEGACY.get(relation, relation)
        if a == b or a not in valid_nodes or b not in valid_nodes:
            continue
        if kind not in _DIRECTED and kind not in _UNDIRECTED:
            continue
        link = _Link(a, b, kind, raw)
        previous = winners.get(link.signature)
        if previous is None or (link.secondary, link.order) < (previous.secondary, previous.order):
            winners[link.signature] = link
    return winners


def _reachable(graph, source, target):
    pending = [source]
    seen = {source}
    while pending:
        node = pending.pop()
        for neighbor in graph.get(node, ()):
            if neighbor == target:
                return True
            if neighbor not in seen:
                seen.add(neighbor)
                pending.append(neighbor)
    return False


def _reduce(existing, proposals):
    graph = defaultdict(set)
    for link in [*existing, *proposals]:
        if link.kind in _DIRECTED:
            graph[link.source].add(link.target)

    # Check one shortcut at a time, trying secondary edges first. In a cycle,
    # two simultaneous deletions could otherwise use each other as witnesses.
    kept = []
    for link in sorted(proposals, key=lambda e: (e.secondary, e.order), reverse=True):
        if link.kind in _DIRECTED:
            graph[link.source].remove(link.target)
            # Duplicates are gone, so any remaining path uses at least two hops.
            if _reachable(graph, link.source, link.target):
                continue
            graph[link.source].add(link.target)
        kept.append(link)
    return kept


def prune_sparse_edges[T](
    existing_nodes: Iterable, new_nodes: Iterable, existing_edges: Iterable, new_edges: Iterable[T]
) -> list[T]:
    """Return surviving proposals only. Existing edges and all inputs stay unchanged."""
    old = _node_ids(existing_nodes)
    new = _node_ids(new_nodes) - old
    existing = _clean(existing_edges, old)
    candidates = _clean(new_edges, old | new)
    fresh = [link for key, link in candidates.items() if key not in existing]
    reduced = _reduce(existing.values(), fresh)

    # Degree is measured on the cleaned combined graph, before spending the budget.
    degree = Counter()
    for link in [*existing.values(), *reduced]:
        degree[link.source] += 1
        degree[link.target] += 1

    def rank(link):
        return (link.secondary, degree[link.source] + degree[link.target], link.order)

    remaining = min(4, max(1, len(new)))
    counts = Counter()
    kept = []
    for link in sorted(reduced, key=rank):
        if (link.source in new) != (link.target in new):
            node = link.source if link.source in new else link.target
            if not remaining or counts[node] >= 2:
                continue
            counts[node] += 1
            remaining -= 1
        kept.append(link)
    return [link.raw for link in sorted(kept, key=lambda e: e.order)]
