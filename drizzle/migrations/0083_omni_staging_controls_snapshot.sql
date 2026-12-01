-- Step A only: read-only controls evidence. Empty admission lists authorize no work.
-- Role creation deliberately refuses collisions instead of trusting an existing principal.
CREATE ROLE omni_controls_reader
  NOLOGIN NOSUPERUSER NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

CREATE SCHEMA omni_controls;
REVOKE ALL ON SCHEMA omni_controls FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA omni_controls TO omni_controls_reader;
GRANT omni_controls_reader TO authenticator;

CREATE FUNCTION omni_controls.omni_staging_controls_snapshot()
RETURNS pg_catalog.jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  _count pg_catalog.int8;
  _engaged pg_catalog.bool;
  _revision pg_catalog.int4;
  _day_start pg_catalog.timestamptz :=
    pg_catalog.date_trunc('day', pg_catalog.now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  _day_cents pg_catalog.numeric;
  _total_cents pg_catalog.numeric;
BEGIN
  SELECT pg_catalog.count(*), pg_catalog.bool_or(c.emergency_stop), pg_catalog.max(c.revision)
    INTO _count, _engaged, _revision
    FROM public.omni_terminal_controls AS c
    WHERE c.id = 1;

  -- No exception handler: unreadable controls or ledger must fail the RPC, never become zero.
  SELECT
    COALESCE(pg_catalog.sum(l.cents) FILTER (
      WHERE l.created_at >= _day_start AND l.created_at < _day_start + INTERVAL '1 day'
    ), 0),
    COALESCE(pg_catalog.sum(l.cents), 0)
    INTO _day_cents, _total_cents
    FROM public.omni_spend_ledger AS l;

  RETURN pg_catalog.jsonb_build_object(
    'emergencyStop', pg_catalog.jsonb_build_object(
      'engaged', CASE WHEN _count = 1 THEN COALESCE(_engaged, true) ELSE true END,
      'revision', CASE WHEN _count = 1 THEN COALESCE(_revision, 0) ELSE 0 END
    ),
    'spend', pg_catalog.jsonb_build_object(
      'day', pg_catalog.to_char(_day_start AT TIME ZONE 'UTC', 'YYYY-MM-DD'),
      'dayUsd', _day_cents / 100,
      'totalUsd', _total_cents / 100
    ),
    'approvals', '[]'::pg_catalog.jsonb,
    'leases', '[]'::pg_catalog.jsonb,
    'repoAllowlist', '[]'::pg_catalog.jsonb
  );
END;
$$;

REVOKE ALL ON FUNCTION omni_controls.omni_staging_controls_snapshot()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION omni_controls.omni_staging_controls_snapshot() TO omni_controls_reader;

-- PUBLIC privileges cannot be denied per role. Leave existing ACLs untouched and refuse
-- inherited public USAGE, application-table access, schema writes or other callable routines.
-- EXECUTE alone is insufficient to call a routine without USAGE on its containing schema.
-- Standard PostgreSQL built-ins are outside this application-routine boundary.
DO $$
BEGIN
  IF pg_catalog.has_schema_privilege('omni_controls_reader', 'public', 'USAGE')
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_namespace AS n
       WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
         AND pg_catalog.has_schema_privilege('omni_controls_reader', n.oid, 'CREATE')
     )
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_class AS c
       JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
       WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
         AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
         AND pg_catalog.has_table_privilege(
           'omni_controls_reader', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
         )
     )
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_proc AS p
       JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
       WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
         AND p.oid <> 'omni_controls.omni_staging_controls_snapshot()'::pg_catalog.regprocedure
         AND pg_catalog.has_schema_privilege('omni_controls_reader', n.oid, 'USAGE')
         AND pg_catalog.has_function_privilege('omni_controls_reader', p.oid, 'EXECUTE')
     )
  THEN
    RAISE EXCEPTION 'Controls reader would inherit public USAGE, table access, schema writes or other callable application routines; review existing privileges first';
  END IF;
END;
$$;
