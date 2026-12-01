import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createControlsRelay } from "../services/omni-sandbox/controls-relay.mjs";
import {
  createStagingAdmission,
  createStagingControls,
  loopbackSnapshotSource,
} from "../services/omni-sandbox/staging-controls.mjs";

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
          "-Atq",
          "-d",
          `host=${root} port=${port} user=fixture dbname=postgres`,
          "-c",
          text,
        ],
        { encoding: "utf8" },
      );
      if (result.error) throw result.error;
      if (allowed) assert.equal(result.status, 0, `${result.stderr}\n${text}`);
      else {
        assert.notEqual(result.status, 0, `Unexpected SQL permission: ${text}`);
        assert.match(result.stderr, /permission denied/, result.stderr);
      }
      return result.stdout.trim();
    };
    const read = () =>
      JSON.parse(
        sql("SET ROLE omni_controls_reader; SELECT public.omni_staging_controls_snapshot();"),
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
        CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE authenticator NOINHERIT;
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
      sql(fs.readFileSync("drizzle/migrations/0083_omni_staging_controls_snapshot.sql", "utf8"));
      await t.test(
        "reader can execute only its explicit RPC grant, not access any app table",
        () => {
          assert.deepEqual(read().approvals, []);
          for (const role of ["anon", "authenticated"]) {
            sql(`SET ROLE ${role}; SELECT public.omni_staging_controls_snapshot();`, false);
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
          assert.equal(
            sql(`SELECT pg_catalog.count(*) FROM information_schema.routine_privileges
          WHERE grantee='omni_controls_reader' AND privilege_type='EXECUTE';`),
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
          SELECT public.omni_staging_controls_snapshot();`),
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
          ALTER FUNCTION public.omni_staging_controls_snapshot() OWNER TO restricted_definer;`);
        sql(
          "SET ROLE omni_controls_reader; SELECT public.omni_staging_controls_snapshot();",
          false,
        );
        sql("ALTER FUNCTION public.omni_staging_controls_snapshot() OWNER TO fixture;");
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
