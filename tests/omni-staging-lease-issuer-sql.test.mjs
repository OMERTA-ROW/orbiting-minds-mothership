// C9 lease issuer (migration 0086) on a disposable PostgreSQL only. Never touches a hosted DB.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { commandDigest } from "../services/omni-sandbox/staging-controls.mjs";

const migration = (name) => fs.readFileSync(`drizzle/migrations/${name}`, "utf8");
const tableDdl = (file, table) => {
  const ddl = migration(file).match(
    new RegExp(`CREATE TABLE public\\.${table} \\([\\s\\S]*?\\n\\);`),
  );
  assert.ok(ddl, table);
  return ddl[0];
};

test(
  "C9 lease issuer: service_role only, Stop/approval bound, one lease per job",
  { skip: process.env.OMNI_SNAPSHOT_SQL_TEST !== "1", timeout: 60_000 },
  async (t) => {
    assert.notEqual(process.getuid(), 0, "initdb requires a disposable non-root identity");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "omni-lease-issuer-sql-"));
    const database = path.join(root, "db");
    const port = "55463";
    let started = false;
    const run = (binary, args) => execFileSync(binary, args, { encoding: "utf8" });
    const sql = (text, refusal) => {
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
      if (!refusal) {
        assert.equal(result.status, 0, `${result.stderr}\n${text}`);
        return result.stdout.trim();
      }
      assert.notEqual(result.status, 0, `Unexpectedly allowed: ${text}`);
      assert.match(result.stderr, refusal);
      return result.stderr;
    };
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

      const ownerId = randomUUID();
      sql(`
        CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
        CREATE SCHEMA auth; CREATE SCHEMA omni_controls;
        GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
        CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
          AS $$ SELECT (pg_catalog.current_setting('request.jwt.claims', true)::jsonb->>'sub')::uuid $$;
        CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE
          AS $$ SELECT pg_catalog.current_setting('request.jwt.claims', true)::jsonb $$;
        CREATE TABLE auth.users(id uuid PRIMARY KEY, email_confirmed_at timestamptz);
        INSERT INTO auth.users VALUES('${ownerId}', now());
        CREATE TYPE public.app_role AS ENUM ('owner', 'admin', 'tester');
        CREATE TABLE public.user_roles(user_id uuid, role public.app_role);
        INSERT INTO public.user_roles VALUES('${ownerId}', 'owner');
        CREATE FUNCTION public.has_role(_user uuid, _role public.app_role) RETURNS boolean
          LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
          SELECT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=_user AND role=_role) $$;
      `);
      const ownerSource = migration("0029_razul_owner_controls_and_source_receipts.sql");
      for (const name of ["is_razul_owner", "assert_razul_owner"]) {
        const definition = ownerSource.match(
          new RegExp(
            `CREATE OR REPLACE FUNCTION public\\.${name}\\(\\)[\\s\\S]*?GRANT EXECUTE ON FUNCTION public\\.${name}\\(\\) TO authenticated;`,
          ),
        );
        assert.ok(definition, name);
        sql(definition[0]);
      }
      // Existing tables with their exact migration DDL.
      sql(tableDdl("0033_omni_terminal.sql", "omni_terminal_controls"));
      sql("GRANT ALL ON public.omni_terminal_controls TO service_role;");
      sql(tableDdl("0036_omni_agent_workspace.sql", "omni_passkey_checks"));
      sql("CREATE TABLE public.omni_agents(id text PRIMARY KEY);");
      sql(tableDdl("0036_omni_agent_workspace.sql", "omni_spend_ledger"));
      sql(tableDdl("0031_jackboy_dispatch_quarantine.sql", "jackboy_dispatch_nonces"));
      sql("GRANT SELECT, INSERT, UPDATE ON public.jackboy_dispatch_nonces TO service_role;");
      sql(migration("0085_omni_staging_owner_controls.sql"));
      sql(migration("0086_omni_staging_lease_issuer.sql"));

      const setStop = (engaged) =>
        sql(`DELETE FROM public.omni_terminal_controls;
          INSERT INTO public.omni_terminal_controls(id, emergency_stop) VALUES (1, ${engaged});`);
      setStop(false);
      const check = () => {
        const id = randomUUID();
        sql(`INSERT INTO public.omni_passkey_checks
          (id,owner_id,kind,purpose,challenge,rp_id,expires_at,confirmed_at)
          VALUES('${id}','${ownerId}','assert','approval','fixture','localhost',
            now()+interval '2 minutes',now());`);
        return id;
      };
      const owner = (text, refusal) =>
        sql(
          `SET ROLE authenticated;
          SET request.jwt.claims='${JSON.stringify({ sub: ownerId, role: "authenticated", aal: "aal2" })}';
          ${text}`,
          refusal,
        );
      const approve = (job, expires = "now()+interval '5 minutes'") =>
        owner(`SELECT public.omni_staging_approve_job('${job}','example/allowed',
          '${commandDigest("true")}',0.01,${expires},'${check()}');`);
      const nonce = () => randomBytes(16).toString("hex");
      const issue = (job, refusal, session = randomUUID(), n = nonce()) =>
        sql(
          `SET ROLE service_role;
          SELECT public.omni_staging_issue_lease('${job}','${session}','omni-worker-1','${n}');`,
          refusal,
        );
      const renew = (job, lease, refusal) =>
        sql(
          `SET ROLE service_role; SELECT public.omni_staging_renew_lease('${job}','${lease}');`,
          refusal,
        );

      await t.test("no approval → refused, nothing written", () => {
        const job = randomUUID();
        issue(job, /no current owner approval/);
        assert.equal(
          sql(`SELECT count(*) FROM public.omni_staging_job_leases WHERE job_id='${job}';`),
          "0",
        );
      });

      await t.test("revoked approval → refused", () => {
        const job = randomUUID();
        approve(job);
        owner(`SELECT public.omni_staging_revoke_approval('${job}','${check()}');`);
        issue(job, /no current owner approval/);
      });

      await t.test("expired approval → refused", () => {
        const job = randomUUID();
        approve(job, "now()+interval '1 second'");
        sql("SELECT pg_sleep(1.2);");
        issue(job, /no current owner approval/);
      });

      await t.test("approved job gets one 2 s lease; second issue for same job → refused", () => {
        const job = randomUUID();
        approve(job);
        const lease = JSON.parse(issue(job));
        assert.equal(lease.jobId, job);
        assert.equal(lease.workerId, "omni-worker-1");
        assert.equal(lease.sequence, 1);
        assert.match(lease.leaseId, /^lease-[0-9a-f-]{36}$/);
        const remaining = Number(
          sql(`SELECT extract(epoch FROM expires_at - clock_timestamp())
            FROM public.omni_staging_job_leases WHERE job_id='${job}';`),
        );
        assert.ok(remaining > 0 && remaining <= 2, `lease lifetime ${remaining}s`);
        issue(job, /already had a lease/);
        const renewed = JSON.parse(renew(job, lease.leaseId));
        assert.equal(renewed.sequence, 2, "renewal only bumps the sequence by one");
        renew(job, "lease-not-this-one", /lapsed, revoked or unknown/);
      });

      await t.test("replayed signed nonce → refused", () => {
        const first = randomUUID();
        const second = randomUUID();
        approve(first);
        approve(second);
        const n = nonce();
        issue(first, undefined, randomUUID(), n);
        issue(second, /replayed nonce/, randomUUID(), n);
      });

      await t.test("renew after approval revoked → refused", () => {
        const job = randomUUID();
        approve(job);
        const lease = JSON.parse(issue(job));
        owner(`SELECT public.omni_staging_revoke_approval('${job}','${check()}');`);
        renew(job, lease.leaseId, /no current owner approval/);
      });

      await t.test("lapsed lease cannot be renewed", () => {
        const job = randomUUID();
        approve(job);
        const lease = JSON.parse(issue(job));
        sql("SELECT pg_sleep(2.1);");
        renew(job, lease.leaseId, /lapsed, revoked or unknown/);
      });

      await t.test("Stop engaged, missing or unreadable → issue and renew refused", () => {
        const job = randomUUID();
        approve(job);
        const lease = JSON.parse(issue(job));
        setStop(true);
        renew(job, lease.leaseId, /Emergency Stop engaged or unreadable/);
        const other = randomUUID();
        approve(other);
        issue(other, /Emergency Stop engaged or unreadable/);
        sql("DELETE FROM public.omni_terminal_controls;");
        issue(other, /Emergency Stop engaged or unreadable/);
        setStop(false);
      });

      await t.test("anon and authenticated cannot call either function", () => {
        const job = randomUUID();
        approve(job);
        for (const role of ["anon", "authenticated"]) {
          sql(
            `SET ROLE ${role}; SELECT public.omni_staging_issue_lease('${job}','${randomUUID()}','w','${nonce()}');`,
            /permission denied/,
          );
          sql(
            `SET ROLE ${role}; SELECT public.omni_staging_renew_lease('${job}','lease-x');`,
            /permission denied/,
          );
          sql(
            `SET ROLE ${role}; SELECT public.omni_staging_lease_stop_released();`,
            /permission denied/,
          );
        }
        owner(
          `SELECT public.omni_staging_issue_lease('${job}','${randomUUID()}','w','${nonce()}');`,
          /permission denied/,
        );
      });

      await t.test("service_role cannot INSERT/UPDATE/DELETE the lease table directly", () => {
        const job = randomUUID();
        approve(job);
        const lease = JSON.parse(issue(job));
        sql(
          `SET ROLE service_role; INSERT INTO public.omni_staging_job_leases
            (job_id,session_id,worker_id,lease_id,sequence,active,expires_at)
            VALUES('${randomUUID()}','${randomUUID()}','w','lease-direct',1,true,
              clock_timestamp()+interval '1 second');`,
          /permission denied/,
        );
        sql(
          `SET ROLE service_role; UPDATE public.omni_staging_job_leases
            SET sequence = sequence + 1 WHERE job_id='${job}';`,
          /permission denied/,
        );
        sql(
          `SET ROLE service_role; DELETE FROM public.omni_staging_job_leases WHERE job_id='${job}';`,
          /permission denied/,
        );
        assert.equal(
          sql(`SET ROLE service_role; SELECT lease_id FROM public.omni_staging_job_leases
            WHERE job_id='${job}';`),
          lease.leaseId,
          "service_role keeps read access",
        );
      });

      await t.test("C2 owner revoke_lease (SECURITY DEFINER) still works", () => {
        const job = randomUUID();
        approve(job);
        const lease = JSON.parse(issue(job));
        owner(`SELECT public.omni_staging_revoke_lease('${job}');`);
        assert.equal(
          sql(`SELECT active::text || ',' || (revoked_at IS NOT NULL)::text
            FROM public.omni_staging_job_leases WHERE job_id='${job}';`),
          "false,true",
        );
        renew(job, lease.leaseId, /lapsed, revoked or unknown/);
      });
    } finally {
      if (started) run("pg_ctl", ["-D", database, "-m", "immediate", "-w", "stop"]);
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
