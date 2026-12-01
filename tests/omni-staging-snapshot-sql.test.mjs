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
  createStagingAdmission,
  createStagingControls,
  loopbackSnapshotSource,
} from "../services/omni-sandbox/staging-controls.mjs";

test("Mothership controls RPC selects omni_controls without a public-schema fallback", async () => {
  const requests = [];
  const read = mothershipControlsReader({
    baseUrl: "https://mothership.invalid",
    readOnlyKey: "fixture-only-reader-key-not-a-real-credential",
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      return Response.json({ error: "schema not exposed" }, { status: 406 });
    },
  });
  await assert.rejects(read(), /HTTP 406/);
  assert.equal(requests.length, 1);
  assert.equal(
    requests[0].url.href,
    "https://mothership.invalid/rest/v1/rpc/omni_staging_controls_snapshot",
  );
  assert.equal(requests[0].init.method, "POST");
  assert.equal(new Headers(requests[0].init.headers).get("Content-Profile"), "omni_controls");
  assert.equal(requests[0].init.body, "{}");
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
        CREATE FUNCTION public.reader_public_probe() RETURNS text
          LANGUAGE sql AS $$ SELECT 'fixture-public-probe'::text $$;
        CREATE FUNCTION public.reader_definer_probe() RETURNS bigint
          LANGUAGE sql SECURITY DEFINER SET search_path = ''
          AS $$ SELECT pg_catalog.count(*) FROM public.omni_spend_ledger $$;
        GRANT EXECUTE ON FUNCTION public.reader_public_probe(), public.reader_definer_probe()
          TO PUBLIC;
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
      const activation = fs.readFileSync(
        "scripts/omni-sandbox/activate-controls-reader.sql",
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

      await t.test("manual activation lists every public exposure and grants nothing", () => {
        const before = publicAcls();
        const refusal = sql(activation, /activation refused: exposed application privileges/);
        assert.match(refusal, /public\.\* \| kind=schema USAGE \| SECURITY DEFINER=no/);
        assert.match(
          refusal,
          /public\.reader_public_probe\(\) \| kind=function \| SECURITY DEFINER=no/,
        );
        assert.match(
          refusal,
          /public\.reader_definer_probe\(\) \| kind=function \| SECURITY DEFINER=yes/,
        );
        assert.doesNotMatch(
          refusal,
          /pg_catalog\.|fixture_extension\.|public\.reader_extension_probe/,
        );
        assert.equal(refusal.split("\n").filter((line) => line.includes("| kind=")).length, 3);
        assert.equal(publicAcls(), before);
        assert.equal(activated(), "f");
        sql("SET SESSION AUTHORIZATION authenticator; SET ROLE omni_controls_reader;", false);
      });

      // This is a disposable database's pre-existing policy, not migration remediation.
      sql(`REVOKE USAGE ON SCHEMA public FROM PUBLIC;
        GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;`);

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

      await t.test(
        "only clean manual activation lets authenticator select the snapshot role",
        () => {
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
        },
      );

      await t.test(
        "reader cannot invoke PUBLIC-executable or SECURITY DEFINER public functions",
        () => {
          for (const name of ["reader_public_probe", "reader_definer_probe"]) {
            assert.equal(
              sql(`SELECT pg_catalog.has_function_privilege(
              'omni_controls_reader', 'public.${name}()', 'EXECUTE');`),
              "t",
              "PUBLIC EXECUTE remains untouched; schema USAGE must block invocation",
            );
            sql(`SET ROLE omni_controls_reader; SELECT public.${name}();`, false);
          }
          assert.equal(
            sql(
              "SELECT pg_catalog.has_schema_privilege('omni_controls_reader', 'public', 'USAGE');",
            ),
            "f",
          );
          for (const role of ["anon", "authenticated", "service_role"]) {
            assert.equal(
              sql(`SET ROLE ${role}; SELECT public.reader_public_probe();`),
              "fixture-public-probe",
            );
            assert.equal(sql(`SET ROLE ${role}; SELECT public.reader_definer_probe();`), "0");
            sql(`SET ROLE ${role}; SELECT * FROM public.omni_spend_ledger;`, false);
          }
        },
      );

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
          assert.equal(
            sql(`SELECT pg_catalog.count(*) FROM pg_catalog.pg_proc AS p
              JOIN pg_catalog.pg_namespace AS n ON n.oid=p.pronamespace
              WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
                AND pg_catalog.has_schema_privilege('omni_controls_reader', n.oid, 'USAGE')
                AND pg_catalog.has_function_privilege('omni_controls_reader', p.oid, 'EXECUTE')
                AND NOT EXISTS (
                  SELECT 1 FROM pg_catalog.pg_depend AS d
                  WHERE d.classid='pg_catalog.pg_proc'::pg_catalog.regclass AND d.objid=p.oid
                    AND d.deptype='e' AND d.refclassid='pg_catalog.pg_extension'::pg_catalog.regclass
                );`),
            "1",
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
            assert.deepEqual(result, { ok: false, reason: "no_lease" });
          }
        } finally {
          controls.stop();
          await relay.close();
        }
      });
    } finally {
      if (started) run("pg_ctl", ["-D", database, "-m", "immediate", "-w", "stop"]);
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
