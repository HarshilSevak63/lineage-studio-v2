import os
import sys
import unittest
from unittest.mock import MagicMock, patch

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import extractors
from sql_ast_lineage import extract_view_column_lineage


class TestConnectorBridge(unittest.TestCase):
    def test_sqlglot_tsql_view_lineage(self) -> None:
        sql = """
        CREATE VIEW dbo.vw_order_totals AS
        SELECT o.order_id, c.customer_name, o.subtotal + o.tax AS grand_total
        FROM dbo.raw_orders o
        JOIN dbo.raw_customers c ON o.customer_id = c.customer_id
        """
        edges, ups = extract_view_column_lineage(
            "dbo.vw_order_totals",
            sql,
            "tsql",
            {"dbo.raw_orders": "dbo.raw_orders", "dbo.raw_customers": "dbo.raw_customers"},
        )
        self.assertEqual(ups, {"dbo.raw_orders", "dbo.raw_customers"})
        self.assertTrue(any(e["from"] == "dbo.raw_orders.subtotal" and e["to"] == "dbo.vw_order_totals.grand_total" for e in edges))
        self.assertTrue(any(e["from"] == "dbo.raw_customers.customer_name" for e in edges))

    def test_extract_ssms_mocked(self) -> None:
        cur = MagicMock()
        cur.fetchall.side_effect = [
            # Columns
            [
                ("dbo", "raw_orders", "BASE TABLE", "order_id", "int", None, 10, 0, "NO"),
                ("dbo", "raw_orders", "BASE TABLE", "amount", "decimal", None, 18, 2, "YES"),
                ("dbo", "vw_orders", "VIEW", "order_id", "int", None, 10, 0, "NO"),
            ],
            # PK/FK constraints
            [("dbo", "raw_orders", "order_id", "PRIMARY KEY")],
            # FK edges
            [],
            # View definitions
            [("dbo", "vw_orders", "CREATE VIEW dbo.vw_orders AS SELECT order_id FROM dbo.raw_orders")],
            # sys.sql_expression_dependencies
            [("dbo", "vw_orders", "dbo", "raw_orders")],
        ]
        conn = MagicMock()
        conn.cursor.return_value = cur
        mock_pyodbc = MagicMock()
        mock_pyodbc.connect.return_value = conn

        with patch.object(extractors, "pyodbc", mock_pyodbc):
            res = extractors.extract_ssms({"server": "localhost", "database": "SalesDB"})

        self.assertEqual(res["title"], "SSMS: SalesDB")
        self.assertEqual(len(res["tables"]), 2)
        self.assertEqual(res["tables"][0]["platform"], "ssms")
        self.assertEqual(res["tables"][0]["columns"][0]["isPk"], True)
        self.assertEqual(res["tables"][0]["columns"][1]["dataType"], "DECIMAL(18,2)")
        self.assertTrue(any(e["from"] == "dbo.raw_orders.order_id" and e["to"] == "dbo.vw_orders.order_id" for e in res["edges"]))

    def test_extract_adf_mocked(self) -> None:
        ds_payload = {
            "value": [
                {
                    "name": "ds_ssms_orders",
                    "properties": {
                        "type": "SqlServerTable",
                        "typeProperties": {"schema": "dbo", "tableName": "raw_orders"},
                        "structure": [{"name": "order_id", "type": "Int32"}],
                    },
                },
                {
                    "name": "ds_sf_stg_orders",
                    "properties": {
                        "type": "SnowflakeTable",
                        "typeProperties": {"schema": "STAGING", "table": "STG_ORDERS"},
                    },
                },
            ]
        }
        pl_payload = {
            "value": [
                {
                    "name": "pl_ingest_orders",
                    "properties": {
                        "activities": [
                            {
                                "name": "CopyOrders",
                                "inputs": [{"referenceName": "ds_ssms_orders"}],
                                "outputs": [{"referenceName": "ds_sf_stg_orders"}],
                            }
                        ]
                    },
                }
            ]
        }

        def fake_get(url: str, **_kwargs):
            m = MagicMock(ok=True)
            m.json.return_value = ds_payload if "datasets" in url else pl_payload
            return m

        with patch("extractors.requests.get", side_effect=fake_get):
            res = extractors.extract_adf(
                {
                    "subscription_id": "sub-1",
                    "resource_group": "rg-data",
                    "factory_name": "adf-prod",
                    "bearer_token": "tok",
                }
            )

        self.assertEqual(res["title"], "ADF: adf-prod")
        self.assertEqual(len(res["tables"]), 3)
        self.assertEqual(len(res["edges"]), 2)
        platforms = {t["id"]: t["platform"] for t in res["tables"]}
        self.assertEqual(platforms["adf_ds.ds_ssms_orders"], "ssms")
        self.assertEqual(platforms["adf_pl.pl_ingest_orders"], "adf")
        self.assertEqual(platforms["adf_ds.ds_sf_stg_orders"], "snowflake")

    def test_normalize_schema_filter(self) -> None:
        self.assertEqual(extractors._normalize_schema_filter(""), "")
        self.assertEqual(extractors._normalize_schema_filter("all"), "")
        self.assertEqual(extractors._normalize_schema_filter(" ALL "), "")
        self.assertEqual(extractors._normalize_schema_filter("*"), "")
        self.assertEqual(extractors._normalize_schema_filter("PUBLIC"), "PUBLIC")

    def test_extract_snowflake_all_schema_unfiltered(self) -> None:
        cur = MagicMock()
        cur.fetchall.side_effect = [
            [("PUBLIC", "MOVIES", "BASE TABLE", None, "ID", "NUMBER", "NO", None)],
            [],
            [],
        ]
        conn = MagicMock()
        conn.cursor.return_value = cur
        mock_sf = MagicMock()
        mock_sf.connect.return_value = conn

        with patch.object(extractors, "sf_connector", mock_sf):
            res = extractors.extract_snowflake(
                {
                    "account": "ACC",
                    "user": "USR",
                    "password": "PWD",
                    "database": "MOVIES_DATA",
                    "schema": "all",
                }
            )

        self.assertEqual(len(res["tables"]), 1)
        connect_kwargs = mock_sf.connect.call_args.kwargs
        self.assertNotIn("schema", connect_kwargs)

    def test_extract_postgres_mocked(self) -> None:
        cur = MagicMock()
        cur.fetchall.side_effect = [
            # Columns
            [
                ("public", "customers", "BASE TABLE", "customer_id", "integer", None, 32, 0, "NO"),
                ("public", "orders", "BASE TABLE", "order_id", "integer", None, 32, 0, "NO"),
                ("public", "orders", "BASE TABLE", "customer_id", "integer", None, 32, 0, "NO"),
                ("public", "v_orders", "VIEW", "order_id", "integer", None, 32, 0, "NO"),
            ],
            # PK/FK constraints
            [
                ("public", "customers", "customer_id", "PRIMARY KEY"),
                ("public", "orders", "order_id", "PRIMARY KEY"),
                ("public", "orders", "customer_id", "FOREIGN KEY"),
            ],
            # FK edges
            [("public", "orders", "customer_id", "public", "customers", "customer_id")],
            # pg_views
            [("public", "v_orders", "SELECT order_id FROM public.orders")],
        ]
        conn = MagicMock()
        conn.cursor.return_value = cur
        mock_pg = MagicMock()
        mock_pg.connect.return_value = conn

        with patch.object(extractors, "psycopg2", mock_pg):
            res = extractors.extract_postgres({"host": "localhost", "database": "appdb", "user": "postgres"})

        self.assertEqual(res["title"], "PostgreSQL: appdb")
        self.assertEqual(len(res["tables"]), 3)
        self.assertEqual(res["tables"][0]["platform"], "postgres")
        self.assertTrue(any(e["from"] == "public.customers.customer_id" and e["to"] == "public.orders.customer_id" for e in res["edges"]))
        self.assertTrue(any(e["from"] == "public.orders.order_id" and e["to"] == "public.v_orders.order_id" for e in res["edges"]))


if __name__ == "__main__":
    unittest.main()
