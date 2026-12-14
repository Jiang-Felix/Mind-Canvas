"""Reconcile model proposals with a canvas, then compute the returned graph delta."""

from .local import concept_key
from .pruning import prune_sparse_edges
from .schemas import Graph, IncrementalGraph, Material, ReusedNode
from .taxonomy import titles_equivalent


def resolve_increment(data: Material, graph: IncrementalGraph) -> IncrementalGraph:
    """Fold equivalent concepts into their original IDs before pruning any edges."""
    existing = data.existing_graph.nodes if data.existing_graph else []
    old = {n.id: n for n in existing}
    by_title = {}
    for node in existing:
        by_title.setdefault(concept_key(node.title), node.id)

    reused = {}
    for item in graph.reused_nodes:
        if item.id not in old or item.id in reused:
            raise ValueError("reused_nodes 必须引用互不重复的已有概念 ID")
        reused[item.id] = item
        by_title[concept_key(old[item.id].title)] = item.id

    redirect = {}
    added = []
    for node in graph.nodes:
        key = concept_key(node.title)
        if node.id in redirect:
            raise ValueError("新增概念存在重复 ID")
        if node.id in old and not titles_equivalent(old[node.id].title, node.title):
            raise ValueError("新增概念的 ID 与已有概念冲突")
        target = by_title.get(key)
        if target is None:
            # Also fold bilingual, parenthetical, or suffix-equivalent titles.
            for candidate in existing:
                if titles_equivalent(node.title, candidate.title):
                    target = candidate.id
                    break
        if target is None:
            for prev in added:
                if titles_equivalent(node.title, prev.title):
                    target = prev.id
                    break
        if target is None:
            by_title[key] = node.id
            added.append(node)
            target = node.id
        elif target in old and target not in reused:
            note = node.summary if node.summary != old[target].summary else None
            reused[target] = ReusedNode(id=target, supplementary_note=note)
        redirect[node.id] = target

    if data.source_type == "chat_excerpt" and len(added) > 4:
        raise ValueError("每段对话最多提炼四个新的核心概念")
    edges = [
        edge.model_copy(
            update={
                "source": redirect.get(edge.source, edge.source),
                "target": redirect.get(edge.target, edge.target),
            }
        )
        for edge in graph.edges
    ]
    return IncrementalGraph(
        title=graph.title, nodes=added, edges=edges, reused_nodes=list(reused.values())
    )


def graph_result(data: Material, graph: Graph | IncrementalGraph) -> dict:
    """Only newly proposed edges are candidates for deletion, even on a large canvas."""
    current = data.existing_graph
    kept = prune_sparse_edges(
        existing_nodes=current.nodes if current else [],
        new_nodes=graph.nodes,
        existing_edges=current.edges if current else [],
        new_edges=graph.edges,
    )
    reused = graph.reused_nodes if isinstance(graph, IncrementalGraph) else []
    return {
        "title": (data.title or "").strip() or graph.title,
        "nodes": [item.model_dump() for item in graph.nodes],
        "edges": [edge.model_dump() for edge in kept],
        "reused_nodes": [item.model_dump(exclude_none=True) for item in reused],
        "stats": {
            "added_nodes": len(graph.nodes),
            "reused_nodes": len(reused),
            "added_edges": len(kept),
            "pruned_edges": len(graph.edges) - len(kept),
        },
    }
