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


if __name__ == "__main__":
    unittest.main()
