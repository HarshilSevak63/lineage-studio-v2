import { describe, expect, it } from 'vitest';
import {
  STATIC_EXTRACTOR_QUERIES,
  isAdfObj,
  isCatalogRowArray,
  looksLikeCatalogCsv,
  mergeParsedIntoExisting,
  normalizeModel,
  parseAdfJson,
  parseImportTextToRaw
} from '../index';

describe('Static Platform Catalog Extractors (SSMS / Snowflake / Databricks)', () => {
  it('parses SSMS metadata CSV with column data types, PK/FK flags, tags, and view lineage', () => {
    const ssmsCsv = [
      'platform,schema_name,table_name,table_type,column_name,data_type,is_nullable,key_type,tags,upstream_ref',
      'ssms,dbo,orders,BASE TABLE,order_id,BIGINT,NO,PK,pii|core,',
      'ssms,dbo,orders,BASE TABLE,customer_id,INT,NO,FK,pii|core,',
      'ssms,dbo,orders,BASE TABLE,amount_usd,"DECIMAL(18,2)",YES,,pii|core,',
      'ssms,dbo,vw_recent_orders,VIEW,order_id,BIGINT,NO,,,dbo.orders.order_id',
      'ssms,dbo,vw_recent_orders,VIEW,amount_usd,"DECIMAL(18,2)",YES,,,dbo.orders.amount_usd'
    ].join('\n');

    expect(looksLikeCatalogCsv(ssmsCsv)).toBe(true);
    const raw = parseImportTextToRaw(ssmsCsv);
    const model = normalizeModel(raw);

    expect(model.tables).toHaveLength(2);
    const orders = model.byId.get('dbo.orders');
    const vw = model.byId.get('dbo.vw_recent_orders');
    expect(orders?.platform).toBe('ssms');
    expect(orders?.materialization).toBe('TABLE');
    expect(orders?.tags).toEqual(['pii', 'core', 'table']);
    expect(orders?.cols.find(c => c.name === 'order_id')).toMatchObject({
      dataType: 'BIGINT',
      isPk: true,
      nullable: false
    });
    expect(orders?.cols.find(c => c.name === 'customer_id')?.isFk).toBe(true);

    expect(vw?.materialization).toBe('VIEW');
    expect(model.edges).toHaveLength(2);
    expect(model.edges[0]).toMatchObject({
      fromNode: 'dbo.orders',
      fromCol: 'order_id',
      toNode: 'dbo.vw_recent_orders',
      toCol: 'order_id'
    });
  });

  it('parses Snowflake & Databricks JSON row arrays via parseImportTextToRaw', () => {
    const sfRows = [
      {
        platform: 'snowflake',
        schema_name: 'ANALYTICS.MART',
        table_name: 'mart_revenue',
        table_type: 'TABLE',
        column_name: 'order_id',
        data_type: 'NUMBER',
        key_type: 'PK',
        tags: 'finance;certified',
        upstream_ref: 'RAW.STG_ORDERS.order_id'
      },
      {
        platform: 'databricks',
        schema_name: 'gold.sales',
        table_name: 'fct_sales',
        table_type: 'TABLE',
        column_name: 'order_id',
        data_type: 'BIGINT',
        upstream_ref: 'ANALYTICS.MART.mart_revenue.order_id'
      }
    ];

    expect(isCatalogRowArray(sfRows)).toBe(true);
    const raw = parseImportTextToRaw(JSON.stringify(sfRows));
    const model = normalizeModel(raw);

    expect(model.byId.get('ANALYTICS.MART.mart_revenue')?.platform).toBe('snowflake');
    expect(model.byId.get('ANALYTICS.MART.mart_revenue')?.tags).toContain('finance');
    expect(model.byId.get('gold.sales.fct_sales')?.platform).toBe('databricks');
    expect(model.edges.some(e => e.fromNode === 'ANALYTICS.MART.mart_revenue' && e.toNode === 'gold.sales.fct_sales')).toBe(
      true
    );
  });
});

describe('Azure Data Factory (ADF) Parser & Cross-Platform End-to-End Merge', () => {
  it('parses ADF ARM template export including ExecutePipeline dotted edges', () => {
    const arm = {
      $schema: 'https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#',
      resources: [
        {
          name: 'ds_sql_orders',
          type: 'Microsoft.DataFactory/factories/datasets',
          properties: {
            type: 'SqlServerTable',
            typeProperties: { tableName: 'dbo.orders' },
            structure: [{ name: 'order_id', type: 'Int64' }]
          }
        },
        {
          name: 'ds_sf_stg_orders',
          type: 'Microsoft.DataFactory/factories/datasets',
          properties: {
            type: 'SnowflakeTable',
            typeProperties: { table: 'STG_ORDERS', schema: 'ANALYTICS.STAGING' },
            schema: [{ name: 'order_id', type: 'NUMBER' }]
          }
        },
        {
          name: 'pl_ingest_orders',
          type: 'Microsoft.DataFactory/factories/pipelines',
          properties: {
            activities: [
              {
                name: 'CopyOrders',
                type: 'Copy',
                inputs: [{ referenceName: 'ds_sql_orders' }],
                outputs: [{ referenceName: 'ds_sf_stg_orders' }]
              },
              {
                name: 'RunSilverNotebook',
                type: 'ExecutePipeline',
                typeProperties: {
                  pipeline: { referenceName: 'pl_child_transform' }
                }
              }
            ]
          }
        },
        {
          name: 'pl_child_transform',
          type: 'Microsoft.DataFactory/factories/pipelines',
          properties: { activities: [] }
        }
      ]
    };

    expect(isAdfObj(arm)).toBe(true);
    const raw = parseAdfJson(arm);
    const model = normalizeModel(raw);

    expect(model.byId.get('adf_pl.pl_ingest_orders')?.platform).toBe('adf');
    expect(model.byId.get('dbo.orders')?.platform).toBe('ssms');
    expect(model.byId.get('ANALYTICS.STAGING.STG_ORDERS')?.platform).toBe('snowflake');
    expect(
      model.edges.some(e => e.fromNode === 'dbo.orders' && e.toNode === 'adf_pl.pl_ingest_orders')
    ).toBe(true);
    expect(
      model.edges.some(
        e => e.fromNode === 'adf_pl.pl_ingest_orders' && e.toNode === 'adf_pl.pl_child_transform' && e.dotted
      )
    ).toBe(true);
  });

  it('stiches SSMS CSV -> ADF bundle JSON -> Snowflake catalog JSON into one end-to-end lineage graph', () => {
    const ssmsCsv = [
      'platform,schema_name,table_name,table_type,column_name,data_type,key_type,tags',
      'ssms,dbo,orders,BASE TABLE,order_id,BIGINT,PK,oltp',
      'ssms,dbo,orders,BASE TABLE,net_total,DECIMAL(18,2),,oltp'
    ].join('\n');

    const adfBundle = {
      datasets: [
        {
          name: 'ds_ssms_orders',
          properties: {
            type: 'SqlServerTable',
            typeProperties: { tableName: 'dbo.orders' }
          }
        },
        {
          name: 'ds_sf_raw_orders',
          properties: {
            type: 'SnowflakeV2Table',
            typeProperties: { schema: 'RAW', table: 'raw_orders' }
          }
        }
      ],
      pipelines: [
        {
          name: 'pl_ssms_to_snowflake',
          properties: {
            activities: [
              {
                name: 'CopyToSnowflake',
                type: 'Copy',
                inputs: [{ referenceName: 'ds_ssms_orders' }],
                outputs: [{ referenceName: 'ds_sf_raw_orders' }]
              }
            ]
          }
        }
      ]
    };

    const sfCatalog = [
      {
        platform: 'snowflake',
        schema_name: 'RAW',
        table_name: 'raw_orders',
        table_type: 'TABLE',
        column_name: 'order_id',
        data_type: 'NUMBER',
        key_type: 'PK',
        tags: 'bronze'
      },
      {
        platform: 'snowflake',
        schema_name: 'MARTS',
        table_name: 'mart_orders',
        table_type: 'VIEW',
        column_name: 'order_id',
        data_type: 'NUMBER',
        tags: 'gold',
        upstream_ref: 'RAW.raw_orders.order_id'
      }
    ];

    let model = normalizeModel(parseImportTextToRaw(ssmsCsv));
    const adfRaw = parseImportTextToRaw(JSON.stringify(adfBundle), model.tables);
    model = normalizeModel(mergeParsedIntoExisting(model, adfRaw).mergedRaw);
    const sfRaw = parseImportTextToRaw(JSON.stringify(sfCatalog), model.tables);
    model = normalizeModel(mergeParsedIntoExisting(model, sfRaw).mergedRaw);

    expect(model.byId.get('dbo.orders')?.platform).toBe('ssms');
    expect(model.byId.get('adf_pl.pl_ssms_to_snowflake')?.platform).toBe('adf');
    expect(model.byId.get('MARTS.mart_orders')?.platform).toBe('snowflake');

    // SSMS -> ADF Pipeline -> Snowflake dataset -> Snowflake Mart
    expect(
      model.edges.some(e => e.fromNode === 'dbo.orders' && e.toNode === 'adf_pl.pl_ssms_to_snowflake')
    ).toBe(true);
    expect(
      model.edges.some(e => e.fromNode === 'RAW.raw_orders' && e.toNode === 'MARTS.mart_orders')
    ).toBe(true);
    expect(STATIC_EXTRACTOR_QUERIES.postgres.sql).toContain('information_schema.tables');
  });

  it('parses headerless SSMS CSV exports (when column headers are omitted)', () => {
    const headerlessSsmsCsv = [
      'ssms,cdc,captured_columns,BASE TABLE,object_id,int,NO,PK,',
      'ssms,cdc,captured_columns,BASE TABLE,column_name,nvarchar(128),NO,,',
      'ssms,cdc,captured_columns,BASE TABLE,is_computed,bit,YES,,'
    ].join('\n');

    expect(looksLikeCatalogCsv(headerlessSsmsCsv)).toBe(true);
    const model = normalizeModel(parseImportTextToRaw(headerlessSsmsCsv));
    const tbl = model.byId.get('cdc.captured_columns');
    expect(tbl?.platform).toBe('ssms');
    expect(tbl?.cols).toHaveLength(3);
    expect(tbl?.cols.find(c => c.name === 'object_id')).toMatchObject({
      dataType: 'int',
      isPk: true,
      nullable: false
    });
  });

  it('parses Snowflake CSV with view_sql (multiline) and pipe-separated upstream_ref edges', () => {
    const sfCsv = [
      'PLATFORM,SCHEMA_NAME,TABLE_NAME,TABLE_TYPE,COLUMN_NAME,DATA_TYPE,IS_NULLABLE,TAGS,DESCRIPTION,UPSTREAM_REF,VIEW_SQL',
      'snowflake,RAW,ORDERS,BASE TABLE,ORDER_ID,NUMBER,NO,bronze,,,',
      'snowflake,RAW,CUSTOMERS,BASE TABLE,CUSTOMER_ID,NUMBER,NO,bronze,,,',
      'snowflake,MARTS,VW_ORDER_SUMMARY,VIEW,ORDER_ID,NUMBER,NO,gold,,RAW.ORDERS|RAW.CUSTOMERS,"SELECT\n  o.ORDER_ID,\n  c.CUSTOMER_ID\nFROM RAW.ORDERS o\nJOIN RAW.CUSTOMERS c ON o.ORDER_ID = c.CUSTOMER_ID"'
    ].join('\n');

    expect(looksLikeCatalogCsv(sfCsv)).toBe(true);
    const model = normalizeModel(parseImportTextToRaw(sfCsv));
    expect(model.tables).toHaveLength(3);
    expect(
      model.edges.some(e => e.fromNode === 'RAW.ORDERS' && e.toNode === 'MARTS.VW_ORDER_SUMMARY')
    ).toBe(true);
    expect(
      model.edges.some(e => e.fromNode === 'RAW.CUSTOMERS' && e.toNode === 'MARTS.VW_ORDER_SUMMARY')
    ).toBe(true);
  });
});
