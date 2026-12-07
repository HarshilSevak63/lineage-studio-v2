"""Column-level SQL lineage extraction powered by sqlglot AST parsing."""

from __future__ import annotations

from typing import Any

try:
    import sqlglot
    from sqlglot import exp
except ImportError:  # pragma: no cover
    sqlglot = None
    exp = None


def extract_view_column_lineage(
    target_id: str,
    view_sql: str,
    dialect: str,
    known_ids_by_lower_name: dict[str, str],
) -> tuple[list[dict[str, Any]], set[str]]:
    """Parse view SQL into column-level edges and upstream table IDs."""
    edges: list[dict[str, Any]] = []
    upstream_ids: set[str] = set()
    if not sqlglot or not exp or not view_sql or not view_sql.strip():
        return edges, upstream_ids

    try:
        parsed_list = sqlglot.parse(view_sql, read=dialect)
    except Exception:
        return edges, upstream_ids

    seen_edges: set[str] = set()
    for tree in parsed_list:
        if tree is None:
            continue

        cte_names: set[str] = set()
        alias_to_id: dict[str, str] = {}

        for cte in tree.find_all(exp.CTE):
            if cte.alias_or_name:
                cte_names.add(cte.alias_or_name.lower())

        for tbl in tree.find_all(exp.Table):
            raw_name = tbl.name.lower() if tbl.name else ""
            if not raw_name or raw_name in cte_names:
                continue
            full_name = f"{tbl.db}.{raw_name}".lower() if tbl.db else raw_name
            resolved = known_ids_by_lower_name.get(full_name) or known_ids_by_lower_name.get(raw_name)
            if not resolved or resolved == target_id:
                continue
            upstream_ids.add(resolved)
            alias = (tbl.alias_or_name or raw_name).lower()
            alias_to_id[alias] = resolved
            alias_to_id[raw_name] = resolved

        default_src = next(iter(alias_to_id.values()), None)
        for select in tree.find_all(exp.Select):
            for proj in select.expressions:
                target_col = ""
                expr_node = proj
                if isinstance(proj, exp.Alias):
                    target_col = proj.alias
                    expr_node = proj.this
                elif isinstance(proj, exp.Column):
                    target_col = proj.name
                if not target_col:
                    continue

                cols_in_expr = list(expr_node.find_all(exp.Column)) if expr_node else []
                matched = False
                for col_ref in cols_in_expr:
                    src_col = col_ref.name
                    if not src_col:
                        continue
                    tbl_alias = (col_ref.table or "").lower()
                    src_id = alias_to_id.get(tbl_alias) if tbl_alias else default_src
                    if not src_id or src_id == target_id:
                        continue
                    key = f"{src_id}.{src_col}->{target_id}.{target_col}"
                    if key not in seen_edges:
                        seen_edges.add(key)
                        edges.append(
                            {
                                "from": f"{src_id}.{src_col}",
                                "to": f"{target_id}.{target_col}",
                                "dotted": False,
                                "note": expr_node.sql(dialect=dialect)[:120] if src_col != target_col else "",
                            }
                        )
                    matched = True

                if not matched and isinstance(expr_node, exp.Column) and default_src:
                    src_col = expr_node.name
                    key = f"{default_src}.{src_col}->{target_id}.{target_col}"
                    if src_col and key not in seen_edges:
                        seen_edges.add(key)
                        edges.append(
                            {
                                "from": f"{default_src}.{src_col}",
                                "to": f"{target_id}.{target_col}",
                                "dotted": False,
                                "note": "",
                            }
                        )

    return edges, upstream_ids
