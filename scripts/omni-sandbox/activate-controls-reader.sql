-- Owner-run, manual activation only. Never include this file in deployment/migration hooks.
-- The guard and membership grant are one atomic statement; a refusal grants nothing.
DO $$
DECLARE
  _snapshot pg_catalog.oid;
  _exposed pg_catalog.text;
  -- Exact copy of controls-reader-platform-allowlist.txt, checked by CI.
  -- Inline so SQL-editor activation remains a single atomic statement.
  _platform_allowlist CONSTANT pg_catalog.text[] := ARRAY[
    'auth.uid()',
    'auth.role()',
    'auth.jwt()',
    'auth.email()',
    'graphql_public.graphql("operationName" text, query text, variables jsonb, extensions jsonb)'
  ];
BEGIN
  IF pg_catalog.to_regrole('omni_controls_reader') IS NULL
     OR pg_catalog.to_regrole('authenticator') IS NULL
  THEN
    RAISE EXCEPTION 'Controls reader activation refused: required roles are missing';
  END IF;
  _snapshot := pg_catalog.to_regprocedure('omni_controls.omni_staging_controls_snapshot()');
  IF _snapshot IS NULL
     OR NOT pg_catalog.has_schema_privilege('omni_controls_reader', 'omni_controls', 'USAGE')
     OR NOT pg_catalog.has_function_privilege('omni_controls_reader', _snapshot, 'EXECUTE')
  THEN
    RAISE EXCEPTION 'Controls reader activation refused: snapshot installation is incomplete';
  END IF;

  -- Routine callability requires both schema USAGE and routine EXECUTE.
  -- Extension membership is checked on each object, not inferred from its schema.
  WITH application_schemas AS (
    SELECT n.oid, n.nspname FROM pg_catalog.pg_namespace AS n
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
  ),
  extension_objects AS (
    SELECT d.classid, d.objid FROM pg_catalog.pg_depend AS d
    WHERE d.deptype = 'e' AND d.refclassid = 'pg_catalog.pg_extension'::pg_catalog.regclass
  ),
  exposed AS (
    SELECT pg_catalog.format('%I.*', n.nspname) AS name,
      'schema CREATE' AS kind, false AS security_definer
    FROM application_schemas AS n
    WHERE pg_catalog.has_schema_privilege('omni_controls_reader', n.oid, 'CREATE')
      AND NOT EXISTS (
        SELECT 1 FROM extension_objects AS e
        WHERE e.classid = 'pg_catalog.pg_namespace'::pg_catalog.regclass AND e.objid = n.oid
      )
    UNION ALL
    SELECT pg_catalog.format('%I.%I', n.nspname, c.relname),
      CASE c.relkind
        WHEN 'r' THEN 'table' WHEN 'p' THEN 'partitioned table' WHEN 'v' THEN 'view'
        WHEN 'm' THEN 'materialized view' WHEN 'f' THEN 'foreign table'
      END, false
    FROM pg_catalog.pg_class AS c
    JOIN application_schemas AS n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND pg_catalog.has_table_privilege(
        'omni_controls_reader', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
      )
      AND NOT EXISTS (
        SELECT 1 FROM extension_objects AS e
        WHERE e.classid = 'pg_catalog.pg_class'::pg_catalog.regclass AND e.objid = c.oid
      )
    UNION ALL
    SELECT pg_catalog.format('%I.%I(%s)', n.nspname, p.proname,
      pg_catalog.pg_get_function_identity_arguments(p.oid)),
      CASE p.prokind
        WHEN 'p' THEN 'procedure' WHEN 'a' THEN 'aggregate'
        WHEN 'w' THEN 'window function' ELSE 'function'
      END, p.prosecdef
    FROM pg_catalog.pg_proc AS p
    JOIN application_schemas AS n ON n.oid = p.pronamespace
    WHERE p.oid <> _snapshot
      AND pg_catalog.has_schema_privilege('omni_controls_reader', n.oid, 'USAGE')
      AND pg_catalog.has_function_privilege('omni_controls_reader', p.oid, 'EXECUTE')
      AND NOT (
        n.nspname <> 'public' AND p.prokind = 'f' AND NOT p.prosecdef
        AND pg_catalog.format('%I.%I(%s)', n.nspname, p.proname,
          pg_catalog.pg_get_function_identity_arguments(p.oid)) = ANY (_platform_allowlist)
      )
      AND NOT EXISTS (
        SELECT 1 FROM extension_objects AS e
        WHERE e.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass AND e.objid = p.oid
      )
  )
  SELECT pg_catalog.string_agg(
    pg_catalog.format('%s | kind=%s | SECURITY DEFINER=%s', name, kind,
      CASE WHEN security_definer THEN 'yes' ELSE 'no' END),
    E'\n' ORDER BY name, kind
  ) INTO _exposed FROM exposed;

  IF _exposed IS NOT NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Controls reader activation refused: exposed application privileges',
      DETAIL = _exposed,
      HINT = 'Review every listed item separately; this script does not change existing ACLs.';
  END IF;

  GRANT omni_controls_reader TO authenticator;
END;
$$;
