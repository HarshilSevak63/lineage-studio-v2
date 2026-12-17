import { describe, expect, it } from 'vitest';
import {
  STATIC_EXTRACTOR_QUERIES,
  autoLayout,
  isAdfObj,
  isCatalogRowArray,
  looksLikeCatalogCsv,
  looksLikeSynapseInfoSchemaDump,
  mergeParsedIntoExisting,
  normalizeModel,
  parseAdfJson,
  parseImportTextToRaw,
  parseSource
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
    expect(model.byId.get('RAW.raw_orders')?.cols.find(c => c.name === 'order_id'))
      .toMatchObject({ dataType: 'NUMBER', isPk: true });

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

  it('parses Synapse Source_ViewRow_Data INFORMATION_SCHEMA CSV dumps with views, keys, and column lineage', () => {
    const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const dump = [
      '\u200BSource_ViewRow_Data',
      q('TABLES\u00A0TABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCCD_S | TABLE_NAME: STG_SITE | TABLE_TYPE: BASE TABLE'.replace('TABLES\u00A0', 'TABLESTABLE_CATALOG: DemoWH | ').replace('TABLE_CATALOG: DemoWH | TABLE_CATALOG: DemoWH', 'TABLE_CATALOG: DemoWH')),
      q('TABLESTABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCMAIN_T | TABLE_NAME: D_SITE | TABLE_TYPE: BASE TABLE'),
      q('TABLESTABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCMAIN_V | TABLE_NAME: D_SITE | TABLE_TYPE: VIEW'),
      q('TABLESTABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCCD_V | TABLE_NAME: RPT_SITE | TABLE_TYPE: VIEW'),
      q('TABLESTABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCCD_W | TABLE_NAME: WRK_AUDIT | TABLE_TYPE: VIEW'),
      q('COLUMNS\u200BTABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCCD_S | TABLE_NAME: STG_SITE | COLUMN_NAME: SITE_ID | ORDINAL_POSITION: 1 | DATA_TYPE: int | CHARACTER_MAXIMUM_LENGTH: NULL | NUMERIC_PRECISION: 10 | NUMERIC_SCALE: 0 | IS_NULLABLE: NO'),
      q('COLUMNSTABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCCD_S | TABLE_NAME: STG_SITE | COLUMN_NAME: RAW_SITE_NM | ORDINAL_POSITION: 2 | DATA_TYPE: varchar | CHARACTER_MAXIMUM_LENGTH: 250 | NUMERIC_PRECISION: NULL | NUMERIC_SCALE: NULL | IS_NULLABLE: YES'),
      q('COLUMNSTABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCMAIN_T | TABLE_NAME: D_SITE | COLUMN_NAME: SITE_ID | ORDINAL_POSITION: 1 | DATA_TYPE: int | CHARACTER_MAXIMUM_LENGTH: NULL | NUMERIC_PRECISION: 10 | NUMERIC_SCALE: 0 | IS_NULLABLE: NO'),
      q('COLUMNSTABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCMAIN_T | TABLE_NAME: D_SITE | COLUMN_NAME: REGION_ID | ORDINAL_POSITION: 2 | DATA_TYPE: decimal | CHARACTER_MAXIMUM_LENGTH: NULL | NUMERIC_PRECISION: 18 | NUMERIC_SCALE: 2 | IS_NULLABLE: NO'),
      q('COLUMNSTABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCMAIN_V | TABLE_NAME: D_SITE | COLUMN_NAME: SITE_ID | ORDINAL_POSITION: 1 | DATA_TYPE: int | CHARACTER_MAXIMUM_LENGTH: NULL | NUMERIC_PRECISION: 10 | NUMERIC_SCALE: 0 | IS_NULLABLE: NO'),
      q('COLUMNSTABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCMAIN_V | TABLE_NAME: D_SITE | COLUMN_NAME: REGION_ID | ORDINAL_POSITION: 2 | DATA_TYPE: decimal | CHARACTER_MAXIMUM_LENGTH: NULL | NUMERIC_PRECISION: 18 | NUMERIC_SCALE: 2 | IS_NULLABLE: NO'),
      q('COLUMNSTABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCCD_V | TABLE_NAME: RPT_SITE | COLUMN_NAME: SITE_ID | ORDINAL_POSITION: 1 | DATA_TYPE: int | CHARACTER_MAXIMUM_LENGTH: NULL | NUMERIC_PRECISION: 10 | NUMERIC_SCALE: 0 | IS_NULLABLE: NO'),
      q('COLUMNSTABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCCD_V | TABLE_NAME: RPT_SITE | COLUMN_NAME: CLEAN_SITE_NM | ORDINAL_POSITION: 2 | DATA_TYPE: varchar | CHARACTER_MAXIMUM_LENGTH: 250 | NUMERIC_PRECISION: NULL | NUMERIC_SCALE: NULL | IS_NULLABLE: YES'),
      q('COLUMNSTABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCCD_V | TABLE_NAME: RPT_SITE | COLUMN_NAME: NOTE_SQL | ORDINAL_POSITION: 3 | DATA_TYPE: varchar | CHARACTER_MAXIMUM_LENGTH: 250 | NUMERIC_PRECISION: NULL | NUMERIC_SCALE: NULL | IS_NULLABLE: YES'),
      q('COLUMNSTABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCCD_W | TABLE_NAME: WRK_AUDIT | COLUMN_NAME: AUDIT_TXT | ORDINAL_POSITION: 1 | DATA_TYPE: varchar | CHARACTER_MAXIMUM_LENGTH: 100 | NUMERIC_PRECISION: NULL | NUMERIC_SCALE: NULL | IS_NULLABLE: NO'),
      q('TABLE_CONSTRAINTSCONSTRAINT_CATALOG: DemoWH | CONSTRAINT_SCHEMA: SCMAIN_T | CONSTRAINT_NAME: PK_D_SITE | TABLE_SCHEMA: SCMAIN_T | TABLE_NAME: D_SITE | CONSTRAINT_TYPE: PRIMARY KEY'),
      q('TABLE_CONSTRAINTSCONSTRAINT_CATALOG: DemoWH | CONSTRAINT_SCHEMA: SCMAIN_T | CONSTRAINT_NAME: FK_D_SITE_REG | TABLE_SCHEMA: SCMAIN_T | TABLE_NAME: D_SITE | CONSTRAINT_TYPE: FOREIGN KEY'),
      q('KEY_COLUMN_USAGECONSTRAINT_CATALOG: DemoWH | CONSTRAINT_SCHEMA: SCMAIN_T | CONSTRAINT_NAME: PK_D_SITE | TABLE_SCHEMA: SCMAIN_T | TABLE_NAME: D_SITE | COLUMN_NAME: SITE_ID | ORDINAL_POSITION: 1'),
      q('KEY_COLUMN_USAGECONSTRAINT_CATALOG: DemoWH | CONSTRAINT_SCHEMA: SCMAIN_T | CONSTRAINT_NAME: FK_D_SITE_REG | TABLE_SCHEMA: SCMAIN_T | TABLE_NAME: D_SITE | COLUMN_NAME: REGION_ID | ORDINAL_POSITION: 2'),
      q('VIEW_COLUMN_USAGEVIEW_CATALOG: DemoWH | VIEW_SCHEMA: SCMAIN_V | VIEW_NAME: D_SITE | TABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCMAIN_T | TABLE_NAME: D_SITE | COLUMN_NAME: SITE_ID'),
      q('VIEW_COLUMN_USAGEVIEW_CATALOG: DemoWH | VIEW_SCHEMA: SCMAIN_V | VIEW_NAME: D_SITE | TABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCMAIN_T | TABLE_NAME: D_SITE | COLUMN_NAME: REGION_ID'),
      q('VIEW_COLUMN_USAGEVIEW_CATALOG: DemoWH | VIEW_SCHEMA: SCCD_V | VIEW_NAME: RPT_SITE | TABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCCD_S | TABLE_NAME: STG_SITE | COLUMN_NAME: SITE_ID'),
      q('VIEW_COLUMN_USAGEVIEW_CATALOG: DemoWH | VIEW_SCHEMA: SCCD_V | VIEW_NAME: RPT_SITE | TABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCCD_S | TABLE_NAME: STG_SITE | COLUMN_NAME: RAW_SITE_NM'),
      q('VIEW_COLUMN_USAGEVIEW_CATALOG: DemoWH | VIEW_SCHEMA: SCCD_V | VIEW_NAME: RPT_SITE | TABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCMAIN_V | TABLE_NAME: D_SITE | COLUMN_NAME: SITE_ID'),
      q('VIEW_TABLE_USAGEVIEW_CATALOG: DemoWH | VIEW_SCHEMA: SCCD_W | VIEW_NAME: WRK_AUDIT | TABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCCD_S | TABLE_NAME: STG_SITE'),
      q('VIEWSTABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCMAIN_V | TABLE_NAME: D_SITE | VIEW_DEFINITION: CREATE VIEW SCMAIN_V.D_SITE AS\u00A0SELECT * FROM SCMAIN_T.D_SITE'),
      q("VIEWSTABLE_CATALOG: DemoWH | TABLE_SCHEMA: SCCD_V | TABLE_NAME: RPT_SITE | VIEW_DEFINITION: CREATE VIEW SCCD_V.RPT_SITE AS SELECT d.SITE_ID, COALESCE(s.RAW_SITE_NM, 'UNKNOWN') AS CLEAN_SITE_NM, 'SELECT * FROM SCMAIN_T.D_SITE' AS NOTE_SQL FROM SCMAIN_V.D_SITE d JOIN SCCD_S.STG_SITE s ON d.SITE_ID = s.SITE_ID")
    ].join('\n');

    expect(looksLikeCatalogCsv(dump)).toBe(false);
    expect(looksLikeSynapseInfoSchemaDump(dump)).toBe(true);

    const raw = parseImportTextToRaw(dump);
    const model = normalizeModel(raw);
    autoLayout(model, true);

    expect(model.tables).toHaveLength(5);
    expect(model.byId.get('SCMAIN_T.D_SITE')?.platform).toBe('synapse');
    expect(model.byId.get('SCMAIN_T.D_SITE')?.cols.find(c => c.name === 'SITE_ID')?.isPk).toBe(true);
    expect(model.byId.get('SCMAIN_T.D_SITE')?.cols.find(c => c.name === 'REGION_ID')).toMatchObject({
      dataType: 'decimal(18,2)',
      isFk: true
    });
    expect(model.byId.get('SCCD_S.STG_SITE')?.cols.find(c => c.name === 'RAW_SITE_NM')?.dataType).toBe(
      'varchar(250)'
    );

    // Column lineage across duplicate table names & AS rename
    expect(
      model.edges.some(
        e =>
          e.fromNode === 'SCMAIN_T.D_SITE' &&
          e.fromCol === 'SITE_ID' &&
          e.toNode === 'SCMAIN_V.D_SITE' &&
          e.toCol === 'SITE_ID'
      )
    ).toBe(true);
    expect(
      model.edges.some(
        e =>
          e.fromNode === 'SCCD_S.STG_SITE' &&
          e.fromCol === 'RAW_SITE_NM' &&
          e.toNode === 'SCCD_V.RPT_SITE' &&
          e.toCol === 'CLEAN_SITE_NM'
      )
    ).toBe(true);
    // Table-level VIEW_TABLE_USAGE fallback when no column match exists
    expect(
      model.edges.some(
        e => e.fromNode === 'SCCD_S.STG_SITE' && e.toNode === 'SCCD_W.WRK_AUDIT' && e.dotted
      )
    ).toBe(true);
    // String literal SQL must NOT create SCMAIN_T.D_SITE -> SCCD_V.RPT_SITE direct edge
    expect(
      model.edges.some(e => e.fromNode === 'SCMAIN_T.D_SITE' && e.toNode === 'SCCD_V.RPT_SITE')
    ).toBe(false);

    // parseSource must also parse Synapse dumps directly (e.g. canvas drag-and-drop)
    const viaParseSource = parseSource(dump);
    expect(viaParseSource.tables).toHaveLength(5);

    const multiline = dump.replace('AS SELECT d.SITE_ID,', 'AS\r\n SELECT d.SITE_ID,\r\n');
    expect(parseSource(multiline).edges).toEqual(viaParseSource.edges);

    const prior = normalizeModel({ tables: [{ id: 'OTHER.D_SITE', schema: 'OTHER', name: 'D_SITE' }] });
    const merged = normalizeModel(mergeParsedIntoExisting(prior, raw).mergedRaw);
    expect(merged.tables).toHaveLength(6);
    expect(merged.byId.has('SCMAIN_T.D_SITE')).toBe(true);
    expect(merged.byId.has('SCMAIN_V.D_SITE')).toBe(true);
    expect(merged.edges.some(e => e.fromNode === e.toNode)).toBe(false);
    expect(merged.edges.some(e => e.fromNode === 'SCMAIN_T.D_SITE' && e.toNode === 'SCMAIN_V.D_SITE')).toBe(true);
  });

  it('enriches existing columns without overwriting notes, keys or nullability', () => {
    const prior = normalizeModel({ tables: [{ id: 'items', columns: [
      { name: 'id', note: 'Local', tags: ['original'] }
    ] }] });
    const result = mergeParsedIntoExisting(prior, { tables: [{ id: 'items', columns: [
      { name: 'id', note: 'Catalog', isPk: true, nullable: false, dataType: 'INT', tags: ['new'] },
      { name: 'optional', nullable: true }
    ] }] });
    expect(normalizeModel(result.mergedRaw).tables[0].cols).toMatchObject([
      { name: 'id', note: 'Local', isPk: true, nullable: false, dataType: 'INT', tags: ['original', 'new'] },
      { name: 'optional', nullable: true }
    ]);
  });
});
