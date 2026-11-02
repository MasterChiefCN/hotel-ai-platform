-- pg_restore 会清空会话 search_path；CHECK 函数必须能独立定位同 schema 的辅助函数。
-- 追加修复已发布函数的配置，不改写旧迁移、函数体、校验规则或节点数据。
DO $$
DECLARE
  validation_schema TEXT;
BEGIN
  SELECT n.nspname INTO STRICT validation_schema
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE p.oid = 'operations_node_rule_valid(jsonb)'::regprocedure;

  EXECUTE format(
    'ALTER FUNCTION %I.operations_node_integer(jsonb,integer,integer) SET search_path TO pg_catalog, %I',
    validation_schema, validation_schema
  );
  EXECUTE format(
    'ALTER FUNCTION %I.operations_node_date_valid(jsonb) SET search_path TO pg_catalog, %I',
    validation_schema, validation_schema
  );
  EXECUTE format(
    'ALTER FUNCTION %I.operations_node_rule_valid(jsonb) SET search_path TO pg_catalog, %I',
    validation_schema, validation_schema
  );
END
$$;
