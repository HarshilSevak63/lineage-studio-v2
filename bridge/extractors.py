"""Metadata & lineage extractors for SSMS, Snowflake, Databricks, and ADF."""

from __future__ import annotations

import json
from typing import Any

import requests

import sql_ast_lineage
from sql_ast_lineage import extract_view_column_lineage

try:
    import pyodbc
except ImportError:  # pragma: no cover
    pyodbc = None

try:
    import snowflake.connector as sf_connector
except ImportError:  # pragma: no cover
    sf_connector = None

try:
    import psycopg2
except ImportError:  # pragma: no cover
    psycopg2 = None


def _infer_layer(name: str, schema: str = "", mat: str = "") -> str:
    s = f"{schema}.{name}".lower()
    nm = name.lower()
    if nm.startswith(("raw_", "src_")) or "raw" in schema.lower():
        return "source"
    if nm.startswith(("stg_", "staging_")) or "staging" in schema.lower():
        return "staging"
    if nm.startswith(("int_", "inter_")) or "intermediate" in schema.lower():
        return "intermediate"
    if nm.startswith(("fin_", "finance_")) or "finance" in schema.lower():
        return "finance"
    if nm.startswith(("mkt_", "marketing_")) or "marketing" in schema.lower():
        return "marketing"
    if nm.startswith(("bi_", "rpt_", "vw_")) or mat.upper() == "VIEW":
        return "core" if nm.startswith(("dim_", "fct_")) else "final"
    if nm.startswith("mart_") or "mart" in s:
        return "mart"
    return "core"


def _layer_palette_for_tables(tables: list[dict[str, Any]]) -> dict[str, dict[str, str]]:
    catalog = {
        "source": {"label": "Source Systems", "color": "#71717a"},
        "staging": {"label": "Staging", "color": "#0ea5e9"},
        "intermediate": {"label": "Intermediate", "color": "#8b5cf6"},
        "core": {"label": "Core Marts", "color": "#2563eb"},
        "finance": {"label": "Finance", "color": "#d97706"},
        "marketing": {"label": "Marketing", "color": "#e11d48"},
        "mart": {"label": "Analytics Mart", "color": "#06b6d4"},
        "final": {"label": "BI / Report", "color": "#10b981"},
    }
    used = {t.get("layer", "core") for t in tables}
    out = {k: v for k, v in catalog.items() if k in used}
    return out or catalog


def _normalize_schema_filter(raw: Any) -> str:
    """Normalize optional schema filter; treat 'all' or '*' as unfiltered."""
    s = str(raw or "").strip()
    return "" if s.lower() in ("", "all", "*") else s


def extract_ssms(cfg: dict[str, Any]) -> dict[str, Any]:
    if not pyodbc:
        raise RuntimeError("pyodbc is not installed. Run: pip install pyodbc")
    server = str(cfg.get("server") or "").strip()
    database = str(cfg.get("database") or "").strip()
    if not server or not database:
        raise ValueError("SQL Server requires 'server' and 'database'.")

    driver = str(cfg.get("driver") or "ODBC Driver 17 for SQL Server").strip()
    schema_filter = _normalize_schema_filter(cfg.get("schema"))
    auth = str(cfg.get("auth") or "trusted").lower()
    if auth == "sql":
        uid = str(cfg.get("username") or "")
        pwd = str(cfg.get("password") or "")
        conn_str = (
            f"DRIVER={{{driver}}};SERVER={server};DATABASE={database};"
            f"UID={uid};PWD={pwd};Encrypt=yes;TrustServerCertificate=yes;"
        )
    else:
        conn_str = (
            f"DRIVER={{{driver}}};SERVER={server};DATABASE={database};"
            f"Trusted_Connection=yes;Encrypt=yes;TrustServerCertificate=yes;"
        )

    conn = pyodbc.connect(conn_str, timeout=15)
    try:
        cur = conn.cursor()
        schema_clause = "AND t.TABLE_SCHEMA = ?" if schema_filter else ""
        params = [schema_filter] if schema_filter else []

        cur.execute(
            f"""
            SELECT t.TABLE_SCHEMA, t.TABLE_NAME, t.TABLE_TYPE,
                   c.COLUMN_NAME, c.DATA_TYPE,
                   c.CHARACTER_MAXIMUM_LENGTH, c.NUMERIC_PRECISION, c.NUMERIC_SCALE,
                   c.IS_NULLABLE
            FROM INFORMATION_SCHEMA.TABLES t
            JOIN INFORMATION_SCHEMA.COLUMNS c
              ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
            WHERE t.TABLE_TYPE IN ('BASE TABLE', 'VIEW') {schema_clause}
            ORDER BY t.TABLE_SCHEMA, t.TABLE_NAME, c.ORDINAL_POSITION
            """,
            params,
        )
        rows = cur.fetchall()

        # Primary keys & Foreign keys
        cur.execute(
            """
            SELECT kcu.TABLE_SCHEMA, kcu.TABLE_NAME, kcu.COLUMN_NAME, tc.CONSTRAINT_TYPE
            FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
            JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
              ON tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
             AND tc.TABLE_SCHEMA = kcu.TABLE_SCHEMA
            WHERE tc.CONSTRAINT_TYPE IN ('PRIMARY KEY', 'FOREIGN KEY')
            """
        )
        pk_cols: set[tuple[str, str, str]] = set()
        fk_cols: set[tuple[str, str, str]] = set()
        for r in cur.fetchall():
            key = (str(r[0]), str(r[1]), str(r[2]))
            if r[3] == "PRIMARY KEY":
                pk_cols.add(key)
            else:
                fk_cols.add(key)

        # Foreign key edge pairs
        cur.execute(
            """
            SELECT ps.name AS src_schema, pt.name AS src_table, pc.name AS src_col,
                   rs.name AS ref_schema, rt.name AS ref_table, rc.name AS ref_col
            FROM sys.foreign_key_columns fkc
            JOIN sys.tables pt ON fkc.parent_object_id = pt.object_id
            JOIN sys.schemas ps ON pt.schema_id = ps.schema_id
            JOIN sys.columns pc ON fkc.parent_object_id = pc.object_id AND fkc.parent_column_id = pc.column_id
            JOIN sys.tables rt ON fkc.referenced_object_id = rt.object_id
            JOIN sys.schemas rs ON rt.schema_id = rs.schema_id
            JOIN sys.columns rc ON fkc.referenced_object_id = rc.object_id AND fkc.referenced_column_id = rc.column_id
            """
        )
        fk_edges_raw = cur.fetchall()

        # View SQL modules & expression dependencies
        cur.execute(
            """
            SELECT s.name, o.name, m.definition
            FROM sys.objects o
            JOIN sys.schemas s ON o.schema_id = s.schema_id
            JOIN sys.sql_modules m ON o.object_id = m.object_id
            WHERE o.type IN ('V', 'P', 'FN', 'IF', 'TF')
            """
        )
        view_defs = {(str(r[0]), str(r[1])): str(r[2] or "") for r in cur.fetchall()}

        cur.execute(
            """
            SELECT rs.name, ro.name, COALESCE(d.referenced_schema_name, 'dbo'), d.referenced_entity_name
            FROM sys.sql_expression_dependencies d
            JOIN sys.objects ro ON d.referencing_id = ro.object_id
            JOIN sys.schemas rs ON ro.schema_id = rs.schema_id
            WHERE d.referenced_entity_name IS NOT NULL
            """
        )
        dep_rows = cur.fetchall()
    finally:
        conn.close()

    tables_by_id: dict[str, dict[str, Any]] = {}
    lookup: dict[str, str] = {}
    for r in rows:
        sch, tname, ttype, cname, dtype, char_len, num_prec, num_scale, is_null = r
        tid = f"{sch}.{tname}"
        if tid not in tables_by_id:
            mat = "VIEW" if ttype == "VIEW" else "TABLE"
            tables_by_id[tid] = {
                "id": tid,
                "name": str(tname),
                "schema": f"{database}.{sch}",
                "layer": _infer_layer(str(tname), str(sch), mat),
                "platform": "ssms",
                "materialization": mat,
                "tags": ["view"] if mat == "VIEW" else ["table"],
                "meaning": f"SQL Server {mat.lower()} {sch}.{tname}",
                "columns": [],
            }
            lookup[f"{sch}.{tname}".lower()] = tid
            lookup[str(tname).lower()] = tid

        full_dt = str(dtype or "").upper()
        if char_len and int(char_len) > 0:
            full_dt = f"{full_dt}({char_len})"
        elif num_prec and str(dtype).lower() in ("decimal", "numeric"):
            full_dt = f"{full_dt}({num_prec},{num_scale or 0})"

        col_entry: dict[str, Any] = {
            "name": str(cname),
            "dataType": full_dt,
            "nullable": str(is_null).upper() == "YES",
        }
        if (str(sch), str(tname), str(cname)) in pk_cols:
            col_entry["isPk"] = True
        if (str(sch), str(tname), str(cname)) in fk_cols:
            col_entry["isFk"] = True
        tables_by_id[tid]["columns"].append(col_entry)

    edges: list[dict[str, Any]] = []
    seen_edge_keys: set[str] = set()

    for r in fk_edges_raw:
        dst_id = f"{r[0]}.{r[1]}"
        src_id = f"{r[3]}.{r[4]}"
        if src_id in tables_by_id and dst_id in tables_by_id:
            ek = f"{src_id}.{r[5]}->{dst_id}.{r[2]}"
            if ek not in seen_edge_keys:
                seen_edge_keys.add(ek)
                edges.append(
                    {
                        "from": f"{src_id}.{r[5]}",
                        "to": f"{dst_id}.{r[2]}",
                        "dotted": True,
                        "note": "SQL Server Foreign Key",
                    }
                )

    view_linked_pairs: set[tuple[str, str]] = set()
    for (sch, vname), sql_def in view_defs.items():
        vid = f"{sch}.{vname}"
        if vid not in tables_by_id:
            continue
        ast_edges, ups = extract_view_column_lineage(vid, sql_def, "tsql", lookup)
        for ed in ast_edges:
            key = f"{ed['from']}->{ed['to']}"
            if key not in seen_edge_keys:
                seen_edge_keys.add(key)
                edges.append(ed)
        for uid in ups:
            view_linked_pairs.add((uid, vid))

    for r in dep_rows:
        dst_id = f"{r[0]}.{r[1]}"
        src_id = lookup.get(f"{r[2]}.{r[3]}".lower()) or lookup.get(str(r[3]).lower())
        if src_id and dst_id in tables_by_id and src_id != dst_id:
            if (src_id, dst_id) in view_linked_pairs:
                continue
            s_cols = tables_by_id[src_id]["columns"]
            d_cols = tables_by_id[dst_id]["columns"]
            fc = s_cols[0]["name"] if s_cols else ""
            tc = d_cols[0]["name"] if d_cols else ""
            ek = f"{src_id}.{fc}->{dst_id}.{tc}"
            if ek not in seen_edge_keys:
                seen_edge_keys.add(ek)
                edges.append(
                    {
                        "from": f"{src_id}.{fc}" if fc else src_id,
                        "to": f"{dst_id}.{tc}" if tc else dst_id,
                        "dotted": True,
                        "note": "sys.sql_expression_dependencies",
                    }
                )

    tables = list(tables_by_id.values())
    return {
        "title": f"SSMS: {database}",
        "description": f"Extracted {len(tables)} objects & {len(edges)} lineage edges from SQL Server",
        "layers": _layer_palette_for_tables(tables),
        "tables": tables,
        "edges": edges,
    }


def extract_snowflake(cfg: dict[str, Any]) -> dict[str, Any]:
    if not sf_connector:
        raise RuntimeError("snowflake-connector-python is not installed.")
    account = str(cfg.get("account") or "").strip()
    user = str(cfg.get("user") or "").strip()
    database = str(cfg.get("database") or "").strip()
    if not account or not user or not database:
        raise ValueError("Snowflake requires 'account', 'user', and 'database'.")

    conn_kwargs: dict[str, Any] = {
        "account": account,
        "user": user,
        "database": database,
    }
    if cfg.get("authenticator") == "externalbrowser":
        conn_kwargs["authenticator"] = "externalbrowser"
    else:
        conn_kwargs["password"] = str(cfg.get("password") or "")
    schema_filter = _normalize_schema_filter(cfg.get("schema")).upper()
    if cfg.get("role"):
        conn_kwargs["role"] = str(cfg["role"])
    if cfg.get("warehouse"):
        conn_kwargs["warehouse"] = str(cfg["warehouse"])
    if schema_filter:
        conn_kwargs["schema"] = schema_filter
    conn = sf_connector.connect(**conn_kwargs)
    try:
        cur = conn.cursor()
        where_sch = "AND c.TABLE_SCHEMA = %s" if schema_filter else ""
        params = (schema_filter,) if schema_filter else ()
        cur.execute(
            f"""
            SELECT t.TABLE_SCHEMA, t.TABLE_NAME, t.TABLE_TYPE, t.COMMENT,
                   c.COLUMN_NAME, c.DATA_TYPE, c.IS_NULLABLE, c.COMMENT
            FROM {database}.INFORMATION_SCHEMA.TABLES t
            JOIN {database}.INFORMATION_SCHEMA.COLUMNS c
              ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
            WHERE t.TABLE_SCHEMA != 'INFORMATION_SCHEMA' {where_sch}
            ORDER BY t.TABLE_SCHEMA, t.TABLE_NAME, c.ORDINAL_POSITION
            """,
            params,
        )
        col_rows = cur.fetchall()

        cur.execute(
            f"""
            SELECT TABLE_SCHEMA, TABLE_NAME, VIEW_DEFINITION
            FROM {database}.INFORMATION_SCHEMA.VIEWS
            WHERE TABLE_SCHEMA != 'INFORMATION_SCHEMA'
            """
        )
        view_rows = cur.fetchall()

        tag_map: dict[str, list[str]] = {}
        try:
            cur.execute(
                """
                SELECT OBJECT_SCHEMA, OBJECT_NAME, TAG_NAME, TAG_VALUE
                FROM SNOWFLAKE.ACCOUNT_USAGE.TAG_REFERENCES
                WHERE OBJECT_DATABASE = %s AND DOMAIN = 'TABLE'
                LIMIT 2000
                """,
                (database.upper(),),
            )
            for tr in cur.fetchall():
                k = f"{tr[0]}.{tr[1]}".lower()
                tag_map.setdefault(k, []).append(f"{tr[2]}:{tr[3]}" if tr[3] else str(tr[2]))
        except Exception:
            pass
    finally:
        conn.close()

    tables_by_id: dict[str, dict[str, Any]] = {}
    lookup: dict[str, str] = {}
    for r in col_rows:
        sch, tname, ttype, tcomment, cname, dtype, is_null, ccomment = r
        tid = f"{sch}.{tname}"
        if tid not in tables_by_id:
            mat = "VIEW" if "VIEW" in str(ttype).upper() else "TABLE"
            tags = tag_map.get(tid.lower(), [])
            if mat == "VIEW" and "view" not in tags:
                tags = [*tags, "view"]
            tables_by_id[tid] = {
                "id": tid,
                "name": str(tname),
                "schema": f"{database}.{sch}",
                "layer": _infer_layer(str(tname), str(sch), mat),
                "platform": "snowflake",
                "materialization": mat,
                "tags": tags,
                "meaning": str(tcomment or f"Snowflake {mat.lower()} {sch}.{tname}"),
                "columns": [],
            }
            lookup[tid.lower()] = tid
            lookup[str(tname).lower()] = tid

        tables_by_id[tid]["columns"].append(
            {
                "name": str(cname),
                "dataType": str(dtype or ""),
                "nullable": str(is_null).upper() == "YES",
                **({"note": str(ccomment)} if ccomment else {}),
            }
        )

    edges: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    for sch, vname, vdef in view_rows:
        vid = f"{sch}.{vname}"
        if vid not in tables_by_id or not vdef:
            continue
        ast_edges, _ = extract_view_column_lineage(vid, str(vdef), "snowflake", lookup)
        for ed in ast_edges:
            key = f"{ed['from']}->{ed['to']}"
            if key not in seen_keys:
                seen_keys.add(key)
                edges.append(ed)

    tables = list(tables_by_id.values())
    return {
        "title": f"Snowflake: {database}",
        "description": f"Extracted {len(tables)} objects & {len(edges)} edges from Snowflake",
        "layers": _layer_palette_for_tables(tables),
        "tables": tables,
        "edges": edges,
    }


def _databricks_sql(host: str, warehouse_id: str, token: str, statement: str) -> list[list[Any]]:
    url = f"{host.rstrip('/')}/api/2.0/sql/statements"
    resp = requests.post(
        url,
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        json={"warehouse_id": warehouse_id, "statement": statement, "wait_timeout": "30s"},
        timeout=35,
    )
    if not resp.ok:
        raise RuntimeError(f"Databricks SQL API error {resp.status_code}: {resp.text[:300]}")
    body = resp.json()
    state = body.get("status", {}).get("state")
    if state != "SUCCEEDED":
        err = body.get("status", {}).get("error", {}).get("message") or state
        raise RuntimeError(f"Databricks query failed: {err}")
    return body.get("result", {}).get("data_array", []) or []


def extract_databricks(cfg: dict[str, Any]) -> dict[str, Any]:
    host = str(cfg.get("host") or "").strip()
    http_path = str(cfg.get("http_path") or "").strip()
    token = str(cfg.get("token") or "").strip()
    catalog = str(cfg.get("catalog") or "main").strip()
    schema = _normalize_schema_filter(cfg.get("schema"))
    if not host or not http_path or not token:
        raise ValueError("Databricks requires 'host', 'http_path', and 'token'.")

    warehouse_id = http_path.rstrip("/").split("/")[-1]
    sch_filter = f"AND table_schema = '{schema}'" if schema else ""
    rows = _databricks_sql(
        host,
        warehouse_id,
        token,
        f"""
        SELECT c.table_schema, c.table_name, t.table_type, t.comment,
               c.column_name, c.full_data_type, c.is_nullable, c.comment
        FROM {catalog}.information_schema.columns c
        JOIN {catalog}.information_schema.tables t
          ON c.table_catalog = t.table_catalog
         AND c.table_schema = t.table_schema
         AND c.table_name = t.table_name
        WHERE c.table_schema != 'information_schema' {sch_filter}
        ORDER BY c.table_schema, c.table_name, c.ordinal_position
        LIMIT 5000
        """,
    )

    tables_by_id: dict[str, dict[str, Any]] = {}
    lookup: dict[str, str] = {}
    for r in rows:
        sch, tname, ttype, tcomment, cname, dtype, is_null, ccomment = r
        tid = f"{catalog}.{sch}.{tname}"
        if tid not in tables_by_id:
            mat = "VIEW" if "VIEW" in str(ttype).upper() else "TABLE"
            tables_by_id[tid] = {
                "id": tid,
                "name": str(tname),
                "schema": f"{catalog}.{sch}",
                "layer": _infer_layer(str(tname), str(sch), mat),
                "platform": "databricks",
                "materialization": mat,
                "tags": ["unity-catalog", mat.lower()],
                "meaning": str(tcomment or f"Databricks {mat.lower()} {catalog}.{sch}.{tname}"),
                "columns": [],
            }
            lookup[tid.lower()] = tid
            lookup[f"{sch}.{tname}".lower()] = tid
            lookup[str(tname).lower()] = tid

        col_entry: dict[str, Any] = {
            "name": str(cname),
            "dataType": str(dtype or ""),
            "nullable": str(is_null).upper() in ("YES", "TRUE"),
        }
        if ccomment:
            col_entry["note"] = str(ccomment)
        tables_by_id[tid]["columns"].append(col_entry)

    edges: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    try:
        lin_rows = _databricks_sql(
            host,
            warehouse_id,
            token,
            f"""
            SELECT source_table_full_name, COALESCE(source_column_name, ''),
                   target_table_full_name, COALESCE(target_column_name, '')
            FROM system.access.column_lineage
            WHERE target_table_catalog = '{catalog}' OR source_table_catalog = '{catalog}'
            LIMIT 2000
            """,
        )
        for src_t, src_c, tgt_t, tgt_c in lin_rows:
            sid = lookup.get(str(src_t).lower()) or lookup.get(str(src_t).split(".")[-1].lower())
            did = lookup.get(str(tgt_t).lower()) or lookup.get(str(tgt_t).split(".")[-1].lower())
            if sid and did and sid != did:
                key = f"{sid}.{src_c}->{did}.{tgt_c}"
                if key not in seen_keys:
                    seen_keys.add(key)
                    edges.append(
                        {
                            "from": f"{sid}.{src_c}" if src_c else sid,
                            "to": f"{did}.{tgt_c}" if tgt_c else did,
                            "dotted": False,
                            "note": "Unity Catalog column_lineage",
                        }
                    )
    except Exception:
        pass

    tables = list(tables_by_id.values())
    return {
        "title": f"Databricks: {catalog}",
        "description": f"Extracted {len(tables)} objects & {len(edges)} lineage edges from Unity Catalog",
        "layers": _layer_palette_for_tables(tables),
        "tables": tables,
        "edges": edges,
    }


def _adf_get_token(cfg: dict[str, Any]) -> str:
    if cfg.get("bearer_token"):
        return str(cfg["bearer_token"]).strip()
    tenant = str(cfg.get("tenant_id") or "").strip()
    cid = str(cfg.get("client_id") or "").strip()
    secret = str(cfg.get("client_secret") or "").strip()
    if not tenant or not cid or not secret:
        raise ValueError("ADF requires either 'bearer_token' or Service Principal credentials.")
    resp = requests.post(
        f"https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token",
        data={
            "grant_type": "client_credentials",
            "client_id": cid,
            "client_secret": secret,
            "scope": "https://management.azure.com/.default",
        },
        timeout=20,
    )
    if not resp.ok:
        raise RuntimeError(f"Azure AD auth failed: {resp.text[:250]}")
    return str(resp.json()["access_token"])


def extract_adf(cfg: dict[str, Any]) -> dict[str, Any]:
    sub_id = str(cfg.get("subscription_id") or "").strip()
    rg = str(cfg.get("resource_group") or "").strip()
    factory = str(cfg.get("factory_name") or "").strip()
    if not sub_id or not rg or not factory:
        raise ValueError("ADF requires 'subscription_id', 'resource_group', and 'factory_name'.")

    token = _adf_get_token(cfg)
    headers = {"Authorization": f"Bearer {token}"}
    base = (
        f"https://management.azure.com/subscriptions/{sub_id}/resourceGroups/{rg}"
        f"/providers/Microsoft.DataFactory/factories/{factory}"
    )

    ds_resp = requests.get(f"{base}/datasets?api-version=2018-06-01", headers=headers, timeout=25)
    pl_resp = requests.get(f"{base}/pipelines?api-version=2018-06-01", headers=headers, timeout=25)
    if not ds_resp.ok or not pl_resp.ok:
        raise RuntimeError("Failed to fetch ADF datasets/pipelines from Azure ARM API.")

    datasets = {d["name"]: d for d in ds_resp.json().get("value", [])}
    pipelines = pl_resp.json().get("value", [])

    tables: dict[str, dict[str, Any]] = {}
    edges: list[dict[str, Any]] = []
    seen: set[str] = set()

    def ensure_dataset_node(ds_name: str, default_layer: str) -> str:
        ds = datasets.get(ds_name, {})
        props = ds.get("properties", {})
        ds_type = str(props.get("type") or "")
        tp = props.get("typeProperties", {})
        tbl_name = tp.get("tableName") or tp.get("table") or ds_name
        schema = tp.get("schema") or ds.get("properties", {}).get("linkedServiceName", {}).get("referenceName", factory)
        plat = (
            "snowflake"
            if "Snowflake" in ds_type
            else "ssms"
            if "SqlServer" in ds_type or "AzureSql" in ds_type
            else "databricks"
            if "Databricks" in ds_type
            else "adf"
        )
        tid = f"adf_ds.{ds_name}"
        if tid not in tables:
            cols = [
                {"name": str(c.get("name")), "dataType": str(c.get("type") or "")}
                for c in (props.get("schema") if isinstance(props.get("schema"), list) else props.get("structure") or [])
                if isinstance(c, dict) and c.get("name")
            ]
            tables[tid] = {
                "id": tid,
                "name": str(tbl_name),
                "schema": str(schema),
                "layer": default_layer,
                "platform": plat,
                "materialization": ds_type or "DATASET",
                "tags": ["adf-dataset"],
                "meaning": f"ADF Dataset {ds_name} ({ds_type})",
                "columns": cols or ["payload"],
            }
        return tid

    for pl in pipelines:
        pname = pl["name"]
        pid = f"adf_pl.{pname}"
        tables[pid] = {
            "id": pid,
            "name": pname,
            "schema": f"adf.{factory}",
            "layer": "staging",
            "platform": "adf",
            "materialization": "PIPELINE",
            "tags": ["adf-pipeline"],
            "meaning": f"Azure Data Factory pipeline: {pname}",
            "columns": [{"name": "execution_flow", "dataType": "PIPELINE"}],
        }
        for act in pl.get("properties", {}).get("activities", []):
            inputs = [i.get("referenceName") for i in act.get("inputs", []) if i.get("referenceName")]
            outputs = [o.get("referenceName") for o in act.get("outputs", []) if o.get("referenceName")]
            for inp in inputs:
                sid = ensure_dataset_node(inp, "source")
                ek = f"{sid}->{pid}"
                if ek not in seen:
                    seen.add(ek)
                    edges.append({"from": sid, "to": pid, "note": f"ADF Activity input ({act.get('name')})"})
            for outp in outputs:
                did = ensure_dataset_node(outp, "core")
                ek = f"{pid}->{did}"
                if ek not in seen:
                    seen.add(ek)
                    edges.append({"from": pid, "to": did, "note": f"ADF Activity sink ({act.get('name')})"})

    out_tables = list(tables.values())
    return {
        "title": f"ADF: {factory}",
        "description": f"Extracted {len(out_tables)} datasets & pipelines and {len(edges)} ADF flows",
        "layers": _layer_palette_for_tables(out_tables),
        "tables": out_tables,
        "edges": edges,
    }


def extract_postgres(cfg: dict[str, Any]) -> dict[str, Any]:
    if not psycopg2:
        raise RuntimeError("psycopg2 is not installed. Run: pip install psycopg2-binary")
    host = str(cfg.get("host") or "localhost").strip()
    port = int(cfg.get("port") or 5432)
    database = str(cfg.get("database") or "").strip()
    user = str(cfg.get("user") or "").strip()
    password = str(cfg.get("password") or "")
    if not database or not user:
        raise ValueError("PostgreSQL requires 'database' and 'user'.")

    schema_filter = _normalize_schema_filter(cfg.get("schema"))
    conn = psycopg2.connect(
        host=host,
        port=port,
        dbname=database,
        user=user,
        password=password,
        connect_timeout=15,
    )
    try:
        cur = conn.cursor()
        schema_clause = "AND t.table_schema = %s" if schema_filter else ""
        params: list[Any] = [schema_filter] if schema_filter else []

        cur.execute(
            f"""
            SELECT t.table_schema, t.table_name, t.table_type,
                   c.column_name, c.data_type,
                   c.character_maximum_length, c.numeric_precision, c.numeric_scale,
                   c.is_nullable
            FROM information_schema.tables t
            JOIN information_schema.columns c
              ON t.table_schema = c.table_schema AND t.table_name = c.table_name
            WHERE t.table_schema NOT IN ('pg_catalog', 'information_schema')
              {schema_clause}
            ORDER BY t.table_schema, t.table_name, c.ordinal_position
            """,
            params,
        )
        rows = cur.fetchall()

        cur.execute(
            """
            SELECT kcu.table_schema, kcu.table_name, kcu.column_name, tc.constraint_type
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage kcu
              ON tc.constraint_name = kcu.constraint_name
             AND tc.table_schema = kcu.table_schema
            WHERE tc.constraint_type IN ('PRIMARY KEY', 'FOREIGN KEY')
              AND tc.table_schema NOT IN ('pg_catalog', 'information_schema')
            """
        )
        pk_cols: set[tuple[str, str, str]] = set()
        fk_cols: set[tuple[str, str, str]] = set()
        for r in cur.fetchall():
            key = (str(r[0]), str(r[1]), str(r[2]))
            if r[3] == "PRIMARY KEY":
                pk_cols.add(key)
            else:
                fk_cols.add(key)

        cur.execute(
            """
            SELECT kcu.table_schema, kcu.table_name, kcu.column_name,
                   ccu.table_schema, ccu.table_name, ccu.column_name
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage kcu
              ON tc.constraint_name = kcu.constraint_name
             AND tc.table_schema = kcu.table_schema
            JOIN information_schema.constraint_column_usage ccu
              ON tc.constraint_name = ccu.constraint_name
             AND tc.table_schema = ccu.table_schema
            WHERE tc.constraint_type = 'FOREIGN KEY'
              AND tc.table_schema NOT IN ('pg_catalog', 'information_schema')
            """
        )
        fk_edges_raw = cur.fetchall()

        view_clause = "AND schemaname = %s" if schema_filter else ""
        cur.execute(
            f"""
            SELECT schemaname, viewname, definition
            FROM pg_views
            WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
              {view_clause}
            """,
            params,
        )
        view_rows = cur.fetchall()
    finally:
        conn.close()

    tables_by_id: dict[str, dict[str, Any]] = {}
    lookup: dict[str, str] = {}
    for r in rows:
        sch, tname, ttype, cname, dtype, char_len, num_prec, num_scale, is_null = r
        tid = f"{sch}.{tname}"
        if tid not in tables_by_id:
            mat = "VIEW" if "VIEW" in str(ttype).upper() else "TABLE"
            tables_by_id[tid] = {
                "id": tid,
                "name": str(tname),
                "schema": f"{database}.{sch}",
                "layer": _infer_layer(str(tname), str(sch), mat),
                "platform": "postgres",
                "materialization": mat,
                "tags": ["view"] if mat == "VIEW" else ["table"],
                "meaning": f"PostgreSQL {mat.lower()} {sch}.{tname}",
                "columns": [],
            }
            lookup[tid.lower()] = tid
            lookup[str(tname).lower()] = tid

        full_dt = str(dtype or "").upper()
        if char_len and int(char_len) > 0:
            full_dt = f"{full_dt}({char_len})"
        elif num_prec and str(dtype).lower() in ("numeric", "decimal"):
            full_dt = f"{full_dt}({num_prec},{num_scale or 0})"

        col_entry: dict[str, Any] = {
            "name": str(cname),
            "dataType": full_dt,
            "nullable": str(is_null).upper() == "YES",
        }
        if (str(sch), str(tname), str(cname)) in pk_cols:
            col_entry["isPk"] = True
        if (str(sch), str(tname), str(cname)) in fk_cols:
            col_entry["isFk"] = True
        tables_by_id[tid]["columns"].append(col_entry)

    edges: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    for r in fk_edges_raw:
        dst_id = f"{r[0]}.{r[1]}"
        src_id = f"{r[3]}.{r[4]}"
        if src_id in tables_by_id and dst_id in tables_by_id:
            ek = f"{src_id}.{r[5]}->{dst_id}.{r[2]}"
            if ek not in seen_keys:
                seen_keys.add(ek)
                edges.append(
                    {
                        "from": f"{src_id}.{r[5]}",
                        "to": f"{dst_id}.{r[2]}",
                        "dotted": True,
                        "note": "PostgreSQL Foreign Key",
                    }
                )

    for sch, vname, vdef in view_rows:
        vid = f"{sch}.{vname}"
        if vid not in tables_by_id or not vdef:
            continue
        ast_edges, _ = extract_view_column_lineage(vid, str(vdef), "postgres", lookup)
        for ed in ast_edges:
            key = f"{ed['from']}->{ed['to']}"
            if key not in seen_keys:
                seen_keys.add(key)
                edges.append(ed)

    tables = list(tables_by_id.values())
    return {
        "title": f"PostgreSQL: {database}",
        "description": f"Extracted {len(tables)} objects & {len(edges)} lineage edges from PostgreSQL",
        "layers": _layer_palette_for_tables(tables),
        "tables": tables,
        "edges": edges,
    }


def dispatch_extract(payload: dict[str, Any]) -> dict[str, Any]:
    plat = str(payload.get("platform") or "").lower()
    if plat == "ssms":
        return extract_ssms(payload)
    if plat == "snowflake":
        return extract_snowflake(payload)
    if plat == "postgres":
        return extract_postgres(payload)
    if plat == "databricks":
        return extract_databricks(payload)
    if plat == "adf":
        return extract_adf(payload)
    raise ValueError(f"Unsupported connector platform: {plat!r}")


def get_driver_capabilities() -> dict[str, bool]:
    return {
        "ssms": pyodbc is not None,
        "snowflake": sf_connector is not None,
        "postgres": psycopg2 is not None,
        "databricks": True,
        "adf": True,
        "sqlglot": sql_ast_lineage.sqlglot is not None,
    }
