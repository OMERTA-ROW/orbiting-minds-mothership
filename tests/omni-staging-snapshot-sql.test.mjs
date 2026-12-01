import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  createControlsRelay,
  mothershipControlsReader,
} from "../services/omni-sandbox/controls-relay.mjs";
import {
  commandDigest,
  createStagingAdmission,
  createStagingControls,
  loopbackSnapshotSource,
} from "../services/omni-sandbox/staging-controls.mjs";

const activation = fs.readFileSync("scripts/omni-sandbox/activate-controls-reader.sql", "utf8");
const platformAllowlist = fs
  .readFileSync("scripts/omni-sandbox/controls-reader-platform-allowlist.txt", "utf8")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith("#"));

test("atomic activation embeds exactly the reviewed platform allowlist", () => {
  const embedded = activation.match(
    /_platform_allowlist CONSTANT pg_catalog\.text\[\] := ARRAY\[([\s\S]*?)\];/,
  );
  assert.ok(embedded, "activation must embed the reviewed exact signatures");
  assert.deepEqual(
    [...embedded[1].matchAll(/'([^']*)'/g)].map((match) => match[1]),
    platformAllowlist,
  );
  assert.equal(new Set(platformAllowlist).size, platformAllowlist.length);
  for (const signature of platformAllowlist)
    assert.match(signature, /^(auth|graphql_public)\.[a-z_]+\([^';]*\)$/);
});

test("Mothership controls reader calls only the authenticated edge endpoint", async () => {
  const requests = [];
  const read = mothershipControlsReader({
    baseUrl: "https://mothership.invalid",
    relayToken: "fixture-only-reader-key-not-a-real-credential",
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      return Response.json({ error: "schema not exposed" }, { status: 406 });
    },
  });
  await assert.rejects(read(), /HTTP 406/);
  assert.equal(requests.length, 1);
  assert.equal(
    requests[0].url.href,
    "https://mothership.invalid/functions/v1/omni-controls-snapshot",
  );
  assert.equal(requests[0].init.method, "POST");
  assert.equal(
    new Headers(requests[0].init.headers).get("authorization"),
    "Bearer fixture-only-reader-key-not-a-real-credential",
  );
  assert.equal(requests[0].init.redirect, "error");
  assert.equal(requests[0].init.body, undefined);
});

test(
  "Step A snapshot SQL privileges, UTC accounting and real worker contract",
  { skip: process.env.OMNI_SNAPSHOT_SQL_TEST !== "1", timeout: 30_000 },
  async (t) => {
    assert.notEqual(process.getuid(), 0, "initdb requires a disposable non-root identity");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "omni-snapshot-sql-"));
    const database = path.join(root, "db");
    const port = "55453";
    let started = false;
    const run = (binary, args) => execFileSync(binary, args, { encoding: "utf8" });
    const sql = (text, allowed = true) => {
      const result = spawnSync(
        "psql",
        [
          "-X",
          "-v",
          "ON_ERROR_STOP=1",
          "-v",
          "VERBOSITY=verbose",
          "-Atq",
          "-d",
          `host=${root} port=${port} user=fixture dbname=postgres`,
          "-c",
          text,
        ],
        { encoding: "utf8" },
      );
      if (result.error) throw result.error;
      if (allowed === true) assert.equal(result.status, 0, `${result.stderr}\n${text}`);
      else {
        assert.notEqual(result.status, 0, `Unexpected SQL permission: ${text}`);
        assert.match(
          result.stderr,
          allowed instanceof RegExp ? allowed : /42501.*permission denied/,
        );
      }
      return allowed === true ? result.stdout.trim() : result.stderr;
    };
    const read = () =>
      JSON.parse(
        sql(
          "SET ROLE omni_controls_reader; SELECT omni_controls.omni_staging_controls_snapshot();",
        ),
      );
    try {
      run("initdb", ["-D", database, "-U", "fixture", "-A", "trust", "--no-locale"]);
      run("pg_ctl", [
        "-D",
        database,
        "-l",
        path.join(root, "postgres.log"),
        "-o",
        `-k ${root} -p ${port} -c listen_addresses=''`,
        "-w",
        "start",
      ]);
      started = true;
      sql(`
        CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
        CREATE ROLE authenticator NOINHERIT;
        REVOKE CREATE ON SCHEMA public FROM PUBLIC;
        CREATE TABLE public.omni_agents(id text PRIMARY KEY);
      `);
      // Use the existing tables' exact DDL, not substitute column names or money units.
      for (const [file, table] of [
        ["0033_omni_terminal.sql", "omni_terminal_controls"],
        ["0036_omni_agent_workspace.sql", "omni_spend_ledger"],
      ]) {
        const source = fs.readFileSync(`drizzle/migrations/${file}`, "utf8");
        const ddl = source.match(new RegExp(`CREATE TABLE public\\.${table} \\([\\s\\S]*?\\n\\);`));
        assert.ok(ddl, table);
        sql(ddl[0]);
        sql(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`);
      }
      sql(`
        CREATE TYPE public.app_role AS ENUM ('owner', 'admin', 'tester');
        CREATE FUNCTION public.caller_role() RETURNS public.app_role
          LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
          AS $$ SELECT 'owner'::public.app_role $$;
        CREATE FUNCTION public.claude_estimate_cents(integer, integer, numeric, numeric)
          RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = ''
          AS $$ SELECT ceil(($1::numeric * $3 + $2::numeric * $4) / 1000000)::integer $$;
        CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean
          LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
          AS $$ SELECT $1 IS NOT NULL AND $2 = 'owner'::public.app_role $$;

        CREATE TABLE public.directory_trigger_fixture(
          id text PRIMARY KEY, website_status text, website_checked_at timestamptz,
          updated_at timestamptz
        );
        CREATE FUNCTION public.evolution_directory_touch() RETURNS trigger
          LANGUAGE plpgsql SET search_path = '' AS $$
          BEGIN
            NEW.updated_at := pg_catalog.now();
            NEW.website_status := NULL;
            NEW.website_checked_at := NULL;
            RETURN NEW;
          END $$;
        CREATE TRIGGER evolution_directory_touch BEFORE INSERT OR UPDATE
          ON public.directory_trigger_fixture FOR EACH ROW
          EXECUTE FUNCTION public.evolution_directory_touch();

        CREATE TABLE public.cloud_trigger_fixture(
          id text PRIMARY KEY, status text, checked_at timestamptz, detail text
        );
        CREATE FUNCTION public.evolution_cloud_label_reset() RETURNS trigger
          LANGUAGE plpgsql SET search_path = '' AS $$
          BEGIN
            NEW.status := 'not_checked'; NEW.checked_at := NULL; NEW.detail := NULL;
            RETURN NEW;
          END $$;
        CREATE TRIGGER evolution_cloud_label_reset BEFORE UPDATE
          ON public.cloud_trigger_fixture FOR EACH ROW
          EXECUTE FUNCTION public.evolution_cloud_label_reset();

        CREATE TABLE public.treasury_trigger_fixture(
          id text PRIMARY KEY, status text NOT NULL, payload text NOT NULL
        );
        CREATE FUNCTION public.evolution_treasury_journal_guard() RETURNS trigger
          LANGUAGE plpgsql SET search_path = '' AS $$
          BEGIN
            IF OLD.status <> 'pending' OR NEW.payload IS DISTINCT FROM OLD.payload
               OR NEW.status NOT IN ('posted', 'cancelled') THEN
              RAISE EXCEPTION 'fixture treasury guard fired';
            END IF;
            RETURN NEW;
          END $$;
        CREATE TRIGGER evolution_treasury_journal_guard BEFORE UPDATE
          ON public.treasury_trigger_fixture FOR EACH ROW
          EXECUTE FUNCTION public.evolution_treasury_journal_guard();

        CREATE TABLE public.neuro_trigger_fixture(id text PRIMARY KEY);
        CREATE FUNCTION public.neuro_immutable() RETURNS trigger
          LANGUAGE plpgsql SET search_path = '' AS $$
          BEGIN RAISE EXCEPTION 'fixture neuro immutable fired'; END $$;
        CREATE TRIGGER neuro_immutable BEFORE UPDATE OR DELETE
          ON public.neuro_trigger_fixture FOR EACH ROW EXECUTE FUNCTION public.neuro_immutable();

        CREATE TABLE public.append_only_trigger_fixture(id text PRIMARY KEY);
        CREATE FUNCTION public.omni_append_only() RETURNS trigger
          LANGUAGE plpgsql SET search_path = '' AS $$
          BEGIN RAISE EXCEPTION 'fixture append-only fired'; END $$;
        CREATE TRIGGER omni_append_only BEFORE UPDATE OR DELETE
          ON public.append_only_trigger_fixture FOR EACH ROW EXECUTE FUNCTION public.omni_append_only();

        GRANT SELECT, INSERT, UPDATE, DELETE ON
          public.directory_trigger_fixture, public.cloud_trigger_fixture,
          public.treasury_trigger_fixture, public.neuro_trigger_fixture,
          public.append_only_trigger_fixture TO anon, authenticated, service_role;

        CREATE FUNCTION public.reader_extension_probe() RETURNS integer
          LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1 $$;
        ALTER EXTENSION plpgsql ADD FUNCTION public.reader_extension_probe();
        CREATE SCHEMA fixture_extension;
        GRANT USAGE, CREATE ON SCHEMA fixture_extension TO PUBLIC;
        CREATE TABLE fixture_extension.ignored_table(id integer);
        GRANT SELECT ON fixture_extension.ignored_table TO PUBLIC;
        CREATE FUNCTION fixture_extension.ignored_probe() RETURNS integer
          LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1 $$;
        ALTER EXTENSION plpgsql ADD SCHEMA fixture_extension;
        ALTER EXTENSION plpgsql ADD TABLE fixture_extension.ignored_table;
        ALTER EXTENSION plpgsql ADD FUNCTION fixture_extension.ignored_probe();
      `);
      const migration = fs.readFileSync(
        "drizzle/migrations/0083_omni_staging_controls_snapshot.sql",
        "utf8",
      );
      const hardening = fs.readFileSync(
        "drizzle/migrations/0084_public_function_execute_hardening.sql",
        "utf8",
      );
      const activated = () =>
        sql("SELECT pg_catalog.pg_has_role('authenticator', 'omni_controls_reader', 'MEMBER');");
      const publicAcls = () =>
        sql(`SELECT nspacl::text FROM pg_catalog.pg_namespace WHERE nspname='public';
          SELECT p.oid, p.proacl::text FROM pg_catalog.pg_proc AS p
          JOIN pg_catalog.pg_namespace AS n ON n.oid=p.pronamespace
          WHERE n.nspname='public' ORDER BY p.oid;`);

      await t.test(
        "migration installs a dormant reader despite PUBLIC USAGE, without changing public ACLs",
        () => {
          sql(activation, /activation refused: required roles are missing/);
          const before = publicAcls();
          sql(migration);
          assert.equal(
            sql(`SELECT pg_catalog.has_schema_privilege(
              'omni_controls_reader', 'public', 'USAGE');`),
            "t",
            "inherited privileges do not block installation",
          );
          assert.equal(publicAcls(), before);
          assert.equal(activated(), "f");
          sql("SET SESSION AUTHORIZATION authenticator; SET ROLE omni_controls_reader;", false);
          assert.deepEqual(read().approvals, []);
        },
      );

      await t.test("pre-hardening activation lists all eight production exposures", () => {
        const before = publicAcls();
        const refusal = sql(activation, /activation refused: exposed application privileges/);
        for (const pattern of [
          /public\.caller_role\(\)/,
          /public\.claude_estimate_cents\(integer, integer, numeric, numeric\)/,
          /public\.evolution_cloud_label_reset\(\)/,
          /public\.evolution_directory_touch\(\)/,
          /public\.evolution_treasury_journal_guard\(\)/,
          /public\.has_role\(uuid, app_role\)/,
          /public\.neuro_immutable\(\)/,
          /public\.omni_append_only\(\)/,
        ])
          assert.match(refusal, pattern);
        assert.doesNotMatch(
          refusal,
          /pg_catalog\.|fixture_extension\.|public\.reader_extension_probe/,
        );
        assert.equal(refusal.split("\n").filter((line) => line.includes("| kind=")).length, 8);
        assert.equal(publicAcls(), before);
        assert.equal(activated(), "f");
        sql("SET SESSION AUTHORIZATION authenticator; SET ROLE omni_controls_reader;", false);
      });

      await t.test("hardening changes only the eight routine ACLs", () => {
        const schemaAcl = sql(
          "SELECT nspacl::text FROM pg_catalog.pg_namespace WHERE nspname='public';",
        );
        const tableAcls = sql(`SELECT c.relname, c.relacl::text FROM pg_catalog.pg_class AS c
          JOIN pg_catalog.pg_namespace AS n ON n.oid=c.relnamespace
          WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f') ORDER BY c.relname;`);
        assert.doesNotMatch(hardening, /RAISE/i);
        sql(hardening);
        assert.equal(
          sql("SELECT nspacl::text FROM pg_catalog.pg_namespace WHERE nspname='public';"),
          schemaAcl,
        );
        assert.equal(
          sql(`SELECT c.relname, c.relacl::text FROM pg_catalog.pg_class AS c
            JOIN pg_catalog.pg_namespace AS n ON n.oid=c.relnamespace
            WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f') ORDER BY c.relname;`),
          tableAcls,
        );
      });

      await t.test("app roles retain calls and trigger behavior", () => {
        const identities = [
          "public.caller_role()",
          "public.claude_estimate_cents(integer,integer,numeric,numeric)",
          "public.evolution_cloud_label_reset()",
          "public.evolution_directory_touch()",
          "public.evolution_treasury_journal_guard()",
          "public.has_role(uuid,public.app_role)",
          "public.neuro_immutable()",
          "public.omni_append_only()",
        ];
        for (const role of ["anon", "authenticated", "service_role"]) {
          for (const identity of identities)
            assert.equal(
              sql(`SELECT pg_catalog.has_function_privilege('${role}', '${identity}', 'EXECUTE');`),
              "t",
              `${role} ${identity}`,
            );
          assert.equal(sql(`SET ROLE ${role}; SELECT public.caller_role();`), "owner");
          assert.equal(
            sql(`SET ROLE ${role}; SELECT public.claude_estimate_cents(1000, 1000, 10, 20);`),
            "1",
          );
          assert.equal(
            sql(`SET ROLE ${role}; SELECT public.has_role(
              '00000000-0000-0000-0000-000000000001', 'owner');`),
            "t",
          );

          sql(`SET ROLE ${role}; INSERT INTO public.directory_trigger_fixture
            VALUES ('${role}', 'checked', pg_catalog.now(), NULL);`);
          assert.equal(
            sql(`SELECT website_status IS NULL AND website_checked_at IS NULL
              AND updated_at IS NOT NULL FROM public.directory_trigger_fixture
              WHERE id='${role}';`),
            "t",
          );
          sql(`SET ROLE ${role}; INSERT INTO public.cloud_trigger_fixture
            VALUES ('${role}', 'checked', pg_catalog.now(), 'old');
            UPDATE public.cloud_trigger_fixture SET detail='new' WHERE id='${role}';`);
          assert.equal(
            sql(`SELECT status='not_checked' AND checked_at IS NULL AND detail IS NULL
              FROM public.cloud_trigger_fixture WHERE id='${role}';`),
            "t",
          );
          sql(`SET ROLE ${role}; INSERT INTO public.treasury_trigger_fixture
            VALUES ('${role}', 'pending', 'fixed');
            UPDATE public.treasury_trigger_fixture SET status='posted' WHERE id='${role}';`);
          sql(
            `SET ROLE ${role}; UPDATE public.treasury_trigger_fixture
              SET payload='changed' WHERE id='${role}';`,
            /fixture treasury guard fired/,
          );
          sql(`SET ROLE ${role}; INSERT INTO public.neuro_trigger_fixture VALUES ('${role}');`);
          sql(
            `SET ROLE ${role}; UPDATE public.neuro_trigger_fixture SET id=id WHERE id='${role}';`,
            /fixture neuro immutable fired/,
          );
          sql(
            `SET ROLE ${role}; INSERT INTO public.append_only_trigger_fixture VALUES ('${role}');`,
          );
          sql(
            `SET ROLE ${role}; DELETE FROM public.append_only_trigger_fixture WHERE id='${role}';`,
            /fixture append-only fired/,
          );
        }
      });

      await t.test("reader inherits public USAGE but cannot call any hardened routine", () => {
        const calls = [
          ["public.caller_role()", "SELECT public.caller_role()"],
          [
            "public.claude_estimate_cents(integer,integer,numeric,numeric)",
            "SELECT public.claude_estimate_cents(1,1,1,1)",
          ],
          ["public.evolution_cloud_label_reset()", "SELECT public.evolution_cloud_label_reset()"],
          ["public.evolution_directory_touch()", "SELECT public.evolution_directory_touch()"],
          [
            "public.evolution_treasury_journal_guard()",
            "SELECT public.evolution_treasury_journal_guard()",
          ],
          [
            "public.has_role(uuid,public.app_role)",
            "SELECT public.has_role('00000000-0000-0000-0000-000000000001','owner')",
          ],
          ["public.neuro_immutable()", "SELECT public.neuro_immutable()"],
          ["public.omni_append_only()", "SELECT public.omni_append_only()"],
        ];
        assert.equal(
          sql("SELECT pg_catalog.has_schema_privilege('omni_controls_reader','public','USAGE');"),
          "t",
        );
        for (const [identity, call] of calls) {
          assert.equal(
            sql(`SELECT pg_catalog.has_function_privilege(
              'omni_controls_reader', '${identity}', 'EXECUTE');`),
            "f",
            identity,
          );
          sql(`SET ROLE omni_controls_reader; ${call};`, false);
        }
      });

      await t.test(
        "activation refuses public app routines, including claim-helper lookalikes",
        () => {
          sql(`CREATE FUNCTION public.unexpected_public_probe() RETURNS integer
            LANGUAGE sql AS $$ SELECT 1 $$;
          CREATE FUNCTION public.uid() RETURNS uuid
            LANGUAGE sql AS $$ SELECT NULL::uuid $$;
          CREATE FUNCTION public.unexpected_public_definer() RETURNS integer
            LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1 $$;`);
          const refusal = sql(activation, /activation refused: exposed application privileges/);
          for (const item of [
            "public.unexpected_public_probe() | kind=function | SECURITY DEFINER=no",
            "public.uid() | kind=function | SECURITY DEFINER=no",
            "public.unexpected_public_definer() | kind=function | SECURITY DEFINER=yes",
          ])
            assert.ok(refusal.includes(item), refusal);
          const poisoned = activation.replace(
            "_platform_allowlist CONSTANT pg_catalog.text[] := ARRAY[",
            "_platform_allowlist CONSTANT pg_catalog.text[] := ARRAY['public.unexpected_public_probe()',",
          );
          assert.match(
            sql(poisoned, /activation refused: exposed application privileges/),
            /public\.unexpected_public_probe\(\) \| kind=function \| SECURITY DEFINER=no/,
          );
          assert.equal(activated(), "f");
          sql(`DROP FUNCTION public.unexpected_public_probe(), public.uid(),
          public.unexpected_public_definer();`);
        },
      );

      await t.test("platform routines without schema USAGE are not callable or flagged", () => {
        sql(`CREATE SCHEMA auth;
          CREATE SCHEMA graphql_public;
          CREATE SCHEMA extensions;
          CREATE SCHEMA realtime;
          CREATE SCHEMA storage;
          GRANT USAGE ON SCHEMA auth, graphql_public, extensions, realtime, storage
            TO anon, authenticated, service_role;
          CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
            AS $$ SELECT (pg_catalog.current_setting('request.jwt.claims', true)::jsonb->>'sub')::uuid $$;
          CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE
            AS $$ SELECT pg_catalog.current_setting('request.jwt.claims', true)::jsonb->>'role' $$;
          CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE
            AS $$ SELECT pg_catalog.current_setting('request.jwt.claims', true)::jsonb $$;
          CREATE FUNCTION auth.email() RETURNS text LANGUAGE sql STABLE
            AS $$ SELECT pg_catalog.current_setting('request.jwt.claims', true)::jsonb->>'email' $$;
          CREATE FUNCTION graphql_public.graphql(
            "operationName" text DEFAULT NULL, query text DEFAULT NULL,
            variables jsonb DEFAULT NULL, extensions jsonb DEFAULT NULL
          ) RETURNS jsonb LANGUAGE plpgsql AS $$
          BEGIN
            -- Invoker table-access probe, not a substitute GraphQL engine.
            IF query IS NOT NULL THEN
              RETURN (SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(entry))
                FROM public.omni_spend_ledger AS entry);
            END IF;
            RETURN '{"data":null}'::jsonb;
          END $$;`);
        for (const schema of ["auth", "graphql_public", "extensions", "realtime", "storage"]) {
          sql(`CREATE FUNCTION ${schema}.unlisted_probe() RETURNS integer
              LANGUAGE sql AS $$ SELECT 1 $$;
            CREATE FUNCTION ${schema}.definer_probe() RETURNS integer
              LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1 $$;`);
          assert.equal(
            sql(`SELECT pg_catalog.has_schema_privilege(
              'omni_controls_reader', '${schema}', 'USAGE');`),
            "f",
          );
          assert.equal(
            sql(`SELECT pg_catalog.has_function_privilege(
              'omni_controls_reader', '${schema}.unlisted_probe()', 'EXECUTE');`),
            "t",
          );
          sql(`SET ROLE omni_controls_reader; SELECT ${schema}.unlisted_probe();`, false);
          sql(`SET ROLE omni_controls_reader; SELECT ${schema}.definer_probe();`, false);
        }
        sql(`BEGIN; ${activation} ROLLBACK;`);
        assert.equal(activated(), "f");
      });

      await t.test(
        "every allowlisted platform identity is callable without table privileges",
        () => {
          sql(`GRANT USAGE ON SCHEMA auth, graphql_public TO PUBLIC;
          DROP FUNCTION auth.unlisted_probe(), auth.definer_probe(),
            graphql_public.unlisted_probe(), graphql_public.definer_probe();`);
          const claims = {
            sub: "00000000-0000-0000-0000-000000000001",
            role: "omni_controls_reader",
            email: "reader@example.invalid",
          };
          for (const signature of platformAllowlist) {
            assert.equal(
              sql(`SELECT pg_catalog.has_schema_privilege('omni_controls_reader', n.oid, 'USAGE')
                AND pg_catalog.has_function_privilege('omni_controls_reader', p.oid, 'EXECUTE')
                AND NOT p.prosecdef AND p.prokind='f' AND n.nspname <> 'public'
              FROM pg_catalog.pg_proc AS p
              JOIN pg_catalog.pg_namespace AS n ON n.oid=p.pronamespace
              WHERE pg_catalog.format('%I.%I(%s)', n.nspname, p.proname,
                pg_catalog.pg_get_function_identity_arguments(p.oid))='${signature}';`),
              "t",
              signature,
            );
          }
          assert.deepEqual(
            JSON.parse(
              sql(`SET ROLE omni_controls_reader;
              SET request.jwt.claims='${JSON.stringify(claims)}';
              SELECT pg_catalog.jsonb_build_object(
                'uid',auth.uid(), 'role',auth.role(), 'jwt',auth.jwt(),
                'email',auth.email(), 'graphql',graphql_public.graphql());`),
            ),
            {
              uid: claims.sub,
              role: claims.role,
              jwt: claims,
              email: claims.email,
              graphql: { data: null },
            },
          );
          sql(
            `SET ROLE omni_controls_reader;
            SELECT graphql_public.graphql(query := 'fixture table-access probe');`,
            false,
          );
          sql(`BEGIN; ${activation} ROLLBACK;`);
          assert.equal(activated(), "f");
        },
      );

      await t.test("callable unlisted platform functions and helper overloads still refuse", () => {
        const refusal = sql(
          `BEGIN;
            CREATE FUNCTION auth.uid(integer) RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
            CREATE FUNCTION graphql_public.unlisted_probe() RETURNS integer
              LANGUAGE sql AS $$ SELECT 1 $$;
            ${activation} COMMIT;`,
          /activation refused: exposed application privileges/,
        );
        for (const item of [
          "auth.uid(integer) | kind=function | SECURITY DEFINER=no",
          "graphql_public.unlisted_probe() | kind=function | SECURITY DEFINER=no",
        ])
          assert.ok(refusal.includes(item), refusal);
        assert.equal(activated(), "f");
      });

      await t.test("no allowlisted identity may become SECURITY DEFINER", () => {
        for (const signature of platformAllowlist) {
          const refusal = sql(
            `BEGIN; ALTER FUNCTION ${signature} SECURITY DEFINER; ${activation} COMMIT;`,
            /activation refused: exposed application privileges/,
          );
          assert.ok(
            refusal.includes(`${signature} | kind=function | SECURITY DEFINER=yes`),
            refusal,
          );
          assert.equal(activated(), "f");
        }
      });

      await t.test(
        "manual activation reports all schema, table and routine exposures, excluding extension members",
        () => {
          sql(`CREATE SCHEMA fixture_exposed;
            GRANT USAGE, CREATE ON SCHEMA fixture_exposed TO PUBLIC;
            CREATE TABLE fixture_exposed.visible_table(id integer);
            GRANT SELECT ON fixture_exposed.visible_table TO PUBLIC;
            CREATE FUNCTION fixture_exposed.invoker_probe() RETURNS integer
              LANGUAGE sql AS $$ SELECT 1 $$;
            CREATE FUNCTION fixture_exposed.definer_probe() RETURNS bigint
              LANGUAGE sql SECURITY DEFINER SET search_path = ''
              AS $$ SELECT pg_catalog.count(*) FROM public.omni_spend_ledger $$;
            CREATE FUNCTION fixture_extension.application_probe() RETURNS integer
              LANGUAGE sql AS $$ SELECT 1 $$;`);
          const refusal = sql(activation, /activation refused: exposed application privileges/);
          const listed = refusal
            .split("\n")
            .filter((line) => line.includes("| kind="))
            .map((line) => line.replace(/^DETAIL:\s+/, "").trim());
          assert.deepEqual(listed, [
            "fixture_exposed.* | kind=schema CREATE | SECURITY DEFINER=no",
            "fixture_exposed.definer_probe() | kind=function | SECURITY DEFINER=yes",
            "fixture_exposed.invoker_probe() | kind=function | SECURITY DEFINER=no",
            "fixture_exposed.visible_table | kind=table | SECURITY DEFINER=no",
            "fixture_extension.application_probe() | kind=function | SECURITY DEFINER=no",
          ]);
          assert.equal(activated(), "f");
          sql(`DROP FUNCTION fixture_exposed.invoker_probe(), fixture_exposed.definer_probe(),
              fixture_extension.application_probe();
            DROP TABLE fixture_exposed.visible_table; DROP SCHEMA fixture_exposed;`);
        },
      );

      await t.test(
        "manual activation refuses a callable snapshot overload without granting",
        () => {
          const refusal = sql(
            `BEGIN;
            CREATE FUNCTION omni_controls.omni_staging_controls_snapshot(integer) RETURNS integer
              LANGUAGE sql AS $$ SELECT 1 $$;
            ${activation} COMMIT;`,
            /activation refused: exposed application privileges/,
          );
          assert.match(
            refusal,
            /omni_controls\.omni_staging_controls_snapshot\(integer\) \| kind=function \| SECURITY DEFINER=no/,
          );
          assert.equal(activated(), "f");
          assert.equal(
            sql(
              "SELECT pg_catalog.to_regprocedure('omni_controls.omni_staging_controls_snapshot(integer)') IS NULL;",
            ),
            "t",
          );
        },
      );

      await t.test("production-shaped fixture activates with inherited public USAGE", () => {
        const before = publicAcls();
        sql(activation);
        assert.equal(publicAcls(), before, "activation must not change existing public ACLs");
        assert.equal(activated(), "t");
        assert.deepEqual(
          JSON.parse(
            sql(`SET SESSION AUTHORIZATION authenticator; SET ROLE omni_controls_reader;
            SELECT omni_controls.omni_staging_controls_snapshot();`),
          ),
          read(),
        );
        for (const role of ["anon", "authenticated", "service_role"])
          sql(`SET SESSION AUTHORIZATION ${role}; SET ROLE omni_controls_reader;`, false);
      });

      await t.test(
        "reader can call only the snapshot application RPC, not access any app table",
        () => {
          assert.deepEqual(read().approvals, []);
          for (const role of ["anon", "authenticated", "service_role"]) {
            sql(`SET ROLE ${role}; SELECT omni_controls.omni_staging_controls_snapshot();`, false);
            assert.equal(
              sql(`SELECT pg_catalog.has_function_privilege('${role}',
                'omni_controls.omni_staging_controls_snapshot()', 'EXECUTE');`),
              "f",
            );
          }
          for (const table of ["omni_terminal_controls", "omni_spend_ledger", "omni_agents"]) {
            for (const statement of [
              `SELECT * FROM public.${table}`,
              `DELETE FROM public.${table}`,
              `UPDATE public.${table} SET ${table === "omni_agents" ? "id=id" : table === "omni_spend_ledger" ? "cents=cents" : "emergency_stop=false"}`,
              `INSERT INTO public.${table} DEFAULT VALUES`,
              `TRUNCATE public.${table}`,
            ])
              sql(`SET ROLE omni_controls_reader; ${statement};`, false);
          }
          sql("SET ROLE omni_controls_reader; CREATE TABLE public.forbidden(id int);", false);
          sql(
            "SET ROLE omni_controls_reader; CREATE TABLE omni_controls.forbidden(id int);",
            false,
          );
          assert.deepEqual(
            sql(`SELECT pg_catalog.format('%I.%I(%s)', n.nspname, p.proname,
                pg_catalog.pg_get_function_identity_arguments(p.oid))
              FROM pg_catalog.pg_proc AS p
              JOIN pg_catalog.pg_namespace AS n ON n.oid=p.pronamespace
              WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
                AND pg_catalog.has_schema_privilege('omni_controls_reader', n.oid, 'USAGE')
                AND pg_catalog.has_function_privilege('omni_controls_reader', p.oid, 'EXECUTE')
                AND NOT EXISTS (
                  SELECT 1 FROM pg_catalog.pg_depend AS d
                  WHERE d.classid='pg_catalog.pg_proc'::pg_catalog.regclass AND d.objid=p.oid
                    AND d.deptype='e' AND d.refclassid='pg_catalog.pg_extension'::pg_catalog.regclass
                ) ORDER BY 1;`).split("\n"),
            [...platformAllowlist, "omni_controls.omni_staging_controls_snapshot()"].sort(),
          );
          assert.equal(
            sql(`SELECT rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR
          rolreplication OR rolbypassrls FROM pg_catalog.pg_roles WHERE rolname='omni_controls_reader';`),
            "f",
          );
        },
      );

      await t.test("missing or duplicate singleton Stop records are engaged", () => {
        assert.deepEqual(read().emergencyStop, { engaged: true, revision: 0 });
        sql(
          "INSERT INTO public.omni_terminal_controls(id,emergency_stop,revision) VALUES(1,false,7);",
        );
        assert.deepEqual(read().emergencyStop, { engaged: false, revision: 7 });
        sql(
          "ALTER TABLE public.omni_terminal_controls DROP CONSTRAINT omni_terminal_controls_pkey;",
        );
        sql(
          "INSERT INTO public.omni_terminal_controls(id,emergency_stop,revision) VALUES(1,false,8);",
        );
        assert.deepEqual(read().emergencyStop, { engaged: true, revision: 0 });
        sql("TRUNCATE public.omni_terminal_controls;");
        sql("ALTER TABLE public.omni_terminal_controls ADD PRIMARY KEY(id);");
        sql(
          "INSERT INTO public.omni_terminal_controls(id,emergency_stop,revision) VALUES(1,false,9);",
        );
      });

      await t.test("cents are summed in UTC for today and across the entire ledger", () => {
        sql(`INSERT INTO public.omni_agents VALUES('fixture');
          INSERT INTO public.omni_spend_ledger(agent_id,cents,created_at) VALUES
          ('fixture',123,date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'),
          ('fixture',1,(date_trunc('day',now() AT TIME ZONE 'UTC') + interval '12 hours') AT TIME ZONE 'UTC'),
          ('fixture',456,(date_trunc('day',now() AT TIME ZONE 'UTC') - interval '1 second') AT TIME ZONE 'UTC'),
          ('fixture',1000,(date_trunc('day',now() AT TIME ZONE 'UTC') + interval '1 day') AT TIME ZONE 'UTC');`);
        const snapshot = JSON.parse(
          sql(`SET TIME ZONE 'Pacific/Honolulu'; SET ROLE omni_controls_reader;
          SELECT omni_controls.omni_staging_controls_snapshot();`),
        );
        assert.deepEqual(snapshot.spend, {
          day: new Date().toISOString().slice(0, 10),
          dayUsd: 1.24,
          totalUsd: 15.8,
        });
        assert.deepEqual(
          Object.keys(snapshot).sort(),
          ["emergencyStop", "spend", "approvals", "leases", "repoAllowlist"].sort(),
        );
      });

      await t.test("unreadable ledger raises instead of returning a zero spend fallback", () => {
        sql(`CREATE ROLE restricted_definer NOLOGIN;
          GRANT USAGE ON SCHEMA public TO restricted_definer;
          GRANT SELECT ON public.omni_terminal_controls TO restricted_definer;
          ALTER FUNCTION omni_controls.omni_staging_controls_snapshot() OWNER TO restricted_definer;`);
        sql(
          "SET ROLE omni_controls_reader; SELECT omni_controls.omni_staging_controls_snapshot();",
          false,
        );
        sql("ALTER FUNCTION omni_controls.omni_staging_controls_snapshot() OWNER TO fixture;");
        assert.equal(read().spend.totalUsd, 15.8);
      });

      await t.test("exact relay output validates, but empty lists deny every job", async () => {
        const { privateKey, publicKey } = generateKeyPairSync("ed25519");
        const relay = createControlsRelay({ privateKey, readControls: read });
        await relay.refresh();
        await new Promise((resolve) => relay.server.listen(0, "127.0.0.1", resolve));
        const controls = createStagingControls({
          publicKey,
          fetchSnapshot: loopbackSnapshotSource(
            `http://127.0.0.1:${relay.server.address().port}/controls`,
          ),
        });
        try {
          await controls.refresh();
          assert.equal(controls.isStopped(), false, controls.lastError());
          assert.deepEqual(controls.snapshot().approvals, []);
          assert.deepEqual(controls.snapshot().leases, []);
          assert.deepEqual(controls.snapshot().repoAllowlist, []);
          const admission = createStagingAdmission({
            controls,
            workerId: "fixture",
            repoAllowlist: ["example/allowed"],
            executionEnabled: true,
          });
          for (let index = 0; index < 5; index++) {
            const result = admission.admit({
              jobId: randomUUID(),
              sessionId: randomUUID(),
              ownerId: randomUUID(),
              repository: "example/allowed",
              command: "true",
            });
            assert.deepEqual(result, {
              ok: false,
              reason: "no_lease",
              reasons: ["no_lease", "repo_not_allowlisted", "not_approved"],
            });
          }
        } finally {
          controls.stop();
          await relay.close();
        }
      });

      const ownerId = randomUUID();
      const otherId = randomUUID();
      sql(`CREATE TABLE auth.users(id uuid PRIMARY KEY, email_confirmed_at timestamptz);
        INSERT INTO auth.users VALUES('${ownerId}',now()),('${otherId}',now());
        CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
        INSERT INTO public.user_roles VALUES('${ownerId}','owner');
        CREATE OR REPLACE FUNCTION public.has_role(_user uuid, _role public.app_role) RETURNS boolean
          LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
          SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=_user AND role=_role)
        $$;
        ALTER ROLE service_role BYPASSRLS;
        TRUNCATE public.omni_spend_ledger;`);
      const ownerSource = fs.readFileSync(
        "drizzle/migrations/0029_razul_owner_controls_and_source_receipts.sql",
        "utf8",
      );
      for (const name of ["is_razul_owner", "assert_razul_owner"]) {
        const definition = ownerSource.match(
          new RegExp(
            `CREATE OR REPLACE FUNCTION public\\.${name}\\(\\)[\\s\\S]*?GRANT EXECUTE ON FUNCTION public\\.${name}\\(\\) TO authenticated;`,
          ),
        );
        assert.ok(definition, name);
        sql(definition[0]);
      }
      const passkeys = fs
        .readFileSync("drizzle/migrations/0036_omni_agent_workspace.sql", "utf8")
        .match(/CREATE TABLE public\.omni_passkey_checks \([\s\S]*?\n\);/);
      assert.ok(passkeys);
      sql(passkeys[0]);
      sql(fs.readFileSync("drizzle/migrations/0085_omni_staging_owner_controls.sql", "utf8"));
      sql(activation);
      const caller = (text, id = ownerId, aal = "aal2", allowed = true) =>
        sql(
          `SET ROLE authenticated;
         SET request.jwt.claims='${JSON.stringify({ sub: id, role: "authenticated", aal })}'; ${text}`,
          allowed,
        );
      const check = () => {
        const id = randomUUID();
        sql(`INSERT INTO public.omni_passkey_checks
          (id,owner_id,kind,purpose,challenge,rp_id,expires_at,confirmed_at)
          VALUES('${id}','${ownerId}','assert','approval','fixture','localhost',
            now()+interval '2 minutes',now());`);
        return id;
      };
      const approve = (id, key = check(), cap = "0.01") =>
        caller(
          `SELECT public.omni_staging_approve_job('${id}','example/allowed',
          '${commandDigest("true")}',${cap},now()+interval '5 minutes','${key}');`,
        );
      const lease = (id, session = randomUUID()) => {
        sql(`SET ROLE service_role; INSERT INTO public.omni_staging_job_leases
          (job_id,session_id,worker_id,lease_id,sequence,active,expires_at)
          VALUES('${id}','${session}','fixture','lease-${id}',1,true,clock_timestamp()+interval '1900 milliseconds');`);
        return session;
      };

      await t.test(
        "Step B approval requires a fresh single-use passkey; DB rejects caps above $1",
        () => {
          const key = check();
          const id = randomUUID();
          caller(
            `SELECT public.omni_staging_approve_job('${id}','example/allowed',
          '${commandDigest("true")}',1.01,now()+interval '1 minute','${key}');`,
            ownerId,
            "aal2",
            /check constraint/,
          );
          assert.equal(
            sql(`SELECT used_at IS NULL FROM public.omni_passkey_checks WHERE id='${key}';`),
            "t",
          );
          approve(id, key);
          caller(
            `SELECT public.omni_staging_approve_job('${randomUUID()}','example/allowed',
          '${commandDigest("true")}',0.01,now()+interval '1 minute','${key}');`,
            ownerId,
            "aal2",
            /single-use approval passkey/,
          );
          caller(
            `SELECT public.omni_staging_approve_job('${randomUUID()}','example/allowed',
          '${commandDigest("true")}',0.01,now()+interval '1 minute','${randomUUID()}');`,
            ownerId,
            "aal2",
            /single-use approval passkey/,
          );
          caller(
            `SELECT public.omni_staging_set_repo('Example/NotCanonical',true,'${check()}');`,
            ownerId,
            "aal2",
            /check constraint/,
          );
          for (const invalid of [
            "expires_at=now()-interval '1 second'",
            "confirmed_at=NULL",
            "confirmed_at=now()-interval '6 minutes'",
          ]) {
            const expired = check();
            sql(`UPDATE public.omni_passkey_checks SET ${invalid} WHERE id='${expired}';`);
            caller(
              `SELECT public.omni_staging_approve_job('${randomUUID()}','example/allowed',
              '${commandDigest("true")}',0.01,now()+interval '1 minute','${expired}');`,
              ownerId,
              "aal2",
              /single-use approval passkey/,
            );
            assert.equal(
              sql(`SELECT used_at IS NULL FROM public.omni_passkey_checks WHERE id='${expired}';`),
              "t",
            );
          }
        },
      );

      await t.test(
        "Step B enabling repos consumes a fresh passkey; disabling needs no passkey",
        () => {
          caller(
            "SELECT public.omni_staging_set_repo('example/allowed',true);",
            ownerId,
            "aal2",
            /single-use approval passkey/,
          );
          assert.equal(sql("SELECT count(*) FROM public.omni_staging_repo_allowlist;"), "0");
          const key = check();
          caller(`SELECT public.omni_staging_set_repo('example/allowed',true,'${key}');`);
          assert.equal(
            sql(`SELECT used_at IS NOT NULL FROM public.omni_passkey_checks WHERE id='${key}';`),
            "t",
          );
          assert.deepEqual(read().repoAllowlist, ["example/allowed"]);
          caller("SELECT public.omni_staging_set_repo('example/allowed',false);");
          assert.deepEqual(read().repoAllowlist, []);
          caller(
            `SELECT public.omni_staging_set_repo('example/allowed',true,'${key}');`,
            ownerId,
            "aal2",
            /single-use approval passkey/,
          );
          for (const invalid of [
            "expires_at=now()-interval '1 second'",
            "confirmed_at=now()-interval '6 minutes'",
          ]) {
            const stale = check();
            sql(`UPDATE public.omni_passkey_checks SET ${invalid} WHERE id='${stale}';`);
            caller(
              `SELECT public.omni_staging_set_repo('example/allowed',true,'${stale}');`,
              ownerId,
              "aal2",
              /single-use approval passkey/,
            );
            assert.equal(
              sql(`SELECT used_at IS NULL FROM public.omni_passkey_checks WHERE id='${stale}';`),
              "t",
            );
          }
          assert.deepEqual(read().repoAllowlist, []);
        },
      );

      await t.test(
        "Step B RLS and RPC guards block non-owner and weak-MFA reads and writes",
        () => {
          caller(`SELECT public.omni_staging_set_repo('example/allowed',true,'${check()}');`);
          const id = randomUUID();
          approve(id);
          lease(id);
          for (const [uid, aal] of [
            [otherId, "aal2"],
            [ownerId, "aal1"],
          ]) {
            for (const table of [
              "omni_staging_job_approvals",
              "omni_staging_job_leases",
              "omni_staging_repo_allowlist",
            ]) {
              assert.equal(caller(`SELECT count(*) FROM public.${table};`, uid, aal), "0");
              caller(`DELETE FROM public.${table};`, uid, aal, false);
            }
            caller("SELECT public.omni_staging_controls_list();", uid, aal, /strong MFA required/);
            caller(
              "SELECT public.omni_staging_set_repo('example/other',true);",
              uid,
              aal,
              /strong MFA required/,
            );
            caller(
              `SELECT public.omni_staging_revoke_approval('${id}','${randomUUID()}');`,
              uid,
              aal,
              /strong MFA required/,
            );
          }
          assert.equal(
            JSON.parse(caller("SELECT public.omni_staging_controls_list();")).repos.length,
            1,
          );
          for (const table of [
            "omni_staging_job_approvals",
            "omni_staging_job_leases",
            "omni_staging_repo_allowlist",
          ]) {
            sql(`SET ROLE omni_controls_reader; SELECT * FROM public.${table};`, false);
            sql(`SET ROLE omni_controls_reader; DELETE FROM public.${table};`, false);
          }
          sql(
            "SET ROLE service_role; INSERT INTO public.omni_staging_repo_allowlist(repo,created_by) VALUES('example/bypass',gen_random_uuid());",
            false,
          );
        },
      );

      await t.test(
        "Step B exact SQL snapshot is signed and admitted only with both allowlists",
        async () => {
          const id = randomUUID();
          approve(id);
          const sessionId = lease(id);
          const { privateKey, publicKey } = generateKeyPairSync("ed25519");
          const relay = createControlsRelay({ privateKey, readControls: read });
          await relay.refresh();
          await new Promise((resolve) => relay.server.listen(0, "127.0.0.1", resolve));
          const controls = createStagingControls({
            publicKey,
            fetchSnapshot: loopbackSnapshotSource(
              `http://127.0.0.1:${relay.server.address().port}/controls`,
            ),
          });
          try {
            await controls.refresh();
            assert.equal(controls.isStopped(), false, controls.lastError());
            const approval = controls.snapshot().approvals.find((a) => a.jobId === id);
            assert.equal(approval.sessionId, sessionId);
            assert.equal(approval.maxCallUsd, 0.01);
            const request = {
              jobId: id,
              ownerId,
              sessionId,
              repository: "example/allowed",
              command: "true",
            };
            const admission = createStagingAdmission({
              controls,
              workerId: "fixture",
              repoAllowlist: ["example/allowed"],
              executionEnabled: true,
            });
            assert.equal(admission.admit(request).ok, true);
            assert.equal(
              createStagingAdmission({
                controls,
                workerId: "fixture",
                repoAllowlist: [],
                executionEnabled: true,
              }).admit(request).reason,
              "repo_not_allowlisted",
            );
            caller("SELECT public.omni_staging_set_repo('example/allowed',false);");
            await relay.refresh();
            await controls.refresh();
            assert.equal(admission.admit(request).reason, "repo_not_allowlisted");
            caller(`SELECT public.omni_staging_set_repo('example/allowed',true,'${check()}');`);
            caller(
              `SELECT public.omni_staging_revoke_approval('${id}','${randomUUID()}');`,
              ownerId,
              "aal2",
              /single-use approval passkey/,
            );
            caller(`SELECT public.omni_staging_revoke_approval('${id}','${check()}');`);
            await relay.refresh();
            await controls.refresh();
            assert.equal(admission.admit(request).ok, false);
            assert.equal(
              controls.snapshot().approvals.some((a) => a.jobId === id),
              false,
            );
            assert.equal(
              controls.snapshot().leases.some((l) => l.jobId === id),
              false,
            );
          } finally {
            controls.stop();
            await relay.close();
          }
        },
      );

      await t.test(
        "Step B expired approvals, stale leases and replayed sequences cannot authorize",
        async () => {
          const expired = randomUUID();
          const key = check();
          sql(`INSERT INTO public.omni_staging_job_approvals
          (job_id,owner_id,repo,command_digest,max_job_usd,created_at,expires_at,decided_by,passkey_check_id)
          VALUES('${expired}','${ownerId}','example/allowed','${commandDigest("true")}',0.01,
            now()-interval '2 minutes',now()-interval '1 minute','${ownerId}','${key}');`);
          assert.equal(
            read().approvals.some((a) => a.jobId === expired),
            false,
          );
          sql(
            `SET ROLE service_role; INSERT INTO public.omni_staging_job_leases
          VALUES('${expired}','${randomUUID()}','fixture','expired-approval',1,true,clock_timestamp()+interval '1 second',NULL);`,
            /needs a current approval/,
          );
          const id = randomUUID();
          approve(id);
          lease(id);
          sql(
            `SET ROLE service_role; UPDATE public.omni_staging_job_leases
          SET expires_at=clock_timestamp()+interval '1900 milliseconds' WHERE job_id='${id}';`,
            /sequence replayed/,
          );
          sql(
            `SET ROLE service_role; UPDATE public.omni_staging_job_leases
          SET session_id='${randomUUID()}',sequence=2 WHERE job_id='${id}';`,
            /binding changed/,
          );
          sql(`SET ROLE service_role; UPDATE public.omni_staging_job_leases
          SET sequence=2,expires_at=clock_timestamp()+interval '150 milliseconds' WHERE job_id='${id}';`);
          await new Promise((resolve) => setTimeout(resolve, 200));
          assert.equal(
            read().leases.some((l) => l.jobId === id),
            false,
          );
          sql(
            `SET ROLE service_role; UPDATE public.omni_staging_job_leases
          SET sequence=3,expires_at=clock_timestamp()+interval '1 second' WHERE job_id='${id}';`,
            /lease expired/,
          );
          const revoked = randomUUID();
          approve(revoked);
          lease(revoked);
          caller(`SELECT public.omni_staging_revoke_lease('${revoked}');`);
          assert.equal(
            read().leases.some((l) => l.jobId === revoked),
            false,
          );
          sql(
            `SET ROLE service_role; UPDATE public.omni_staging_job_leases
          SET active=true,revoked_at=NULL,sequence=2,expires_at=clock_timestamp()+interval '1 second'
          WHERE job_id='${revoked}';`,
            /binding changed or sequence replayed/,
          );
        },
      );

      await t.test("Step B preserves fail-closed Stop and actual ledger accounting", () => {
        sql("TRUNCATE public.omni_terminal_controls;");
        assert.deepEqual(read().emergencyStop, { engaged: true, revision: 0 });
        sql(`INSERT INTO public.omni_terminal_controls(id,emergency_stop,revision) VALUES(1,false,10);
          INSERT INTO public.omni_spend_ledger(agent_id,cents) VALUES('fixture',1);`);
        assert.equal(read().spend.dayUsd, 0.01);
        assert.equal(read().spend.totalUsd, 0.01);
        sql(
          "ALTER FUNCTION omni_controls.omni_staging_controls_snapshot() OWNER TO restricted_definer;",
        );
        sql(
          "SET ROLE omni_controls_reader; SELECT omni_controls.omni_staging_controls_snapshot();",
          false,
        );
        sql("ALTER FUNCTION omni_controls.omni_staging_controls_snapshot() OWNER TO fixture;");
        assert.equal(read().spend.totalUsd, 0.01);
      });
    } finally {
      if (started) run("pg_ctl", ["-D", database, "-m", "immediate", "-w", "stop"]);
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
