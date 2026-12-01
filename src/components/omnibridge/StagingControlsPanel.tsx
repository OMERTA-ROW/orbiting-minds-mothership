import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { startAuthentication } from "@simplewebauthn/browser";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { changeStagingControl, readStagingControls } from "@/lib/omni-staging-controls.functions";
import { passkeyCheckOptions, passkeyCheckVerify } from "@/lib/omni-workspace.functions";
import type { StagingAction, StagingRecords } from "@/lib/omni-staging-controls";

export function StagingControlsPanel() {
  const read = useServerFn(readStagingControls);
  const change = useServerFn(changeStagingControl);
  const options = useServerFn(passkeyCheckOptions);
  const verify = useServerFn(passkeyCheckVerify);
  const [records, setRecords] = useState<StagingRecords | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [jobId, setJobId] = useState("");
  const [repo, setRepo] = useState("");
  const [digest, setDigest] = useState("");
  const [budget, setBudget] = useState("0.01");
  const [minutes, setMinutes] = useState("5");
  const [allowRepo, setAllowRepo] = useState("");

  const refresh = useCallback(async () => {
    setRecords(null);
    const next = await read();
    setRecords(next);
  }, [read]);

  useEffect(() => {
    void refresh().catch(() =>
      setError("Staging controls unavailable. Verify owner access and migration 0085."),
    );
  }, [refresh]);

  async function act(run: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await run();
      await refresh();
      setNotice("Saved. These records are not execution evidence.");
    } catch (failure) {
      setRecords(null);
      setError(
        failure instanceof Error ? failure.message : "Change unconfirmed. Refresh before retrying.",
      );
    } finally {
      setBusy(false);
    }
  }

  const mutate = (action: StagingAction) => change({ data: action });

  async function confirmApproval(run: (checkId: string) => Promise<unknown>) {
    const check = await options({ data: { purpose: "approval" } });
    if (!check.ok) throw new Error(check.message);
    const response = await startAuthentication({ optionsJSON: check.options });
    const confirmed = await verify({ data: { checkId: check.checkId, response } });
    if (!confirmed.ok) throw new Error(confirmed.message);
    return run(check.checkId);
  }

  return (
    <section aria-labelledby="staging-title" className="space-y-5 rounded-lg border p-4">
      <h2 id="staging-title" className="text-lg font-medium">
        Staging admission controls
      </h2>
      <p className="text-sm text-muted-foreground">
        Owner records only. Nothing here releases Stop, starts a worker or dispatches a job. Jobs
        still require both allowlists, a renewed lease, released Stop and all spend caps.
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      <Button
        disabled={busy}
        variant="outline"
        onClick={() => {
          setBusy(true);
          setError(null);
          setNotice(null);
          void refresh()
            .catch(() =>
              setError("Staging controls unavailable. Verify owner access and migration 0085."),
            )
            .finally(() => setBusy(false));
        }}
      >
        Refresh records
      </Button>
      {!records && <p className="text-sm text-muted-foreground">No verified records loaded.</p>}
      {records && (
        <>
          <p className="text-xs text-muted-foreground">
            Read at {new Date(records.checkedAt).toLocaleString()}. Refresh to recheck.
          </p>
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void act(async () => {
                const approval = {
                  action: "approve" as const,
                  jobId,
                  repo,
                  commandDigest: digest,
                  maxJobUsd: Number(budget),
                  expiresAt: new Date(Date.now() + Number(minutes) * 60_000).toISOString(),
                };
                await confirmApproval((checkId) => mutate({ ...approval, checkId }));
              });
            }}
          >
            <h3 className="font-medium">Create job approval</h3>
            <label className="grid gap-1 text-sm">
              Job UUID
              <Input required value={jobId} onChange={(e) => setJobId(e.target.value)} />
            </label>
            <label className="grid gap-1 text-sm">
              Approval repository (canonical owner/repo)
              <Input required value={repo} onChange={(e) => setRepo(e.target.value)} />
            </label>
            <label className="grid gap-1 text-sm">
              Exact command SHA-256
              <Input
                required
                pattern="[0-9a-f]{64}"
                value={digest}
                onChange={(e) => setDigest(e.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm">
              Maximum job USD
              <Input
                required
                type="number"
                min="0.01"
                max="1"
                step="0.01"
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
              />
            </label>
            <label className="grid gap-1 text-sm">
              Expires in minutes
              <Input
                required
                type="number"
                min="1"
                max="15"
                step="1"
                value={minutes}
                onChange={(e) => setMinutes(e.target.value)}
              />
            </label>
            <p className="text-xs text-muted-foreground">
              The immutable lease supplies the session binding. Approval does not issue or renew a
              lease.
            </p>
            <Button disabled={busy} type="submit">
              Approve with passkey
            </Button>
          </form>
          <h3 className="font-medium">Approvals</h3>
          {!records.approvals.length && <p className="text-sm">No approval records.</p>}
          <ul className="space-y-2">
            {records.approvals.map((a) => (
              <li key={a.job_id} className="space-y-1 break-all rounded border p-3 text-sm">
                <p>
                  {a.job_id} · {a.repo} · ${a.max_job_usd.toFixed(2)}
                </p>
                <p className="text-xs">Command SHA-256: {a.command_digest}</p>
                <p className="text-xs">
                  Expires {a.expires_at} ·{" "}
                  {a.revoked_at ? `Revoked ${a.revoked_at}` : "Not revoked"}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || a.revoked_at !== null}
                  onClick={() =>
                    act(() =>
                      confirmApproval((checkId) =>
                        mutate({ action: "revokeApproval", jobId: a.job_id, checkId }),
                      ),
                    )
                  }
                >
                  Revoke approval {a.job_id}
                </Button>
              </li>
            ))}
          </ul>
          <h3 className="font-medium">Leases</h3>
          {!records.leases.length && (
            <p className="text-sm">No lease records. This screen never issues leases.</p>
          )}
          <ul className="space-y-2">
            {records.leases.map((l) => (
              <li key={l.job_id} className="space-y-1 break-all rounded border p-3 text-sm">
                <p>
                  {l.job_id} · session {l.session_id} · worker {l.worker_id}
                </p>
                <p className="text-xs">
                  {l.lease_id} · sequence {l.sequence} · expires {l.expires_at} ·{" "}
                  {l.revoked_at
                    ? `Revoked ${l.revoked_at}`
                    : l.active
                      ? "Active flag set (expiry still applies)"
                      : "Inactive"}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || l.revoked_at !== null}
                  onClick={() => act(() => mutate({ action: "revokeLease", jobId: l.job_id }))}
                >
                  Revoke lease {l.job_id}
                </Button>
              </li>
            ))}
          </ul>
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void act(() =>
                confirmApproval((checkId) =>
                  mutate({ action: "setRepo", repo: allowRepo, enabled: true, checkId }),
                ),
              );
            }}
          >
            <h3 className="font-medium">Repository allowlist</h3>
            <label className="grid gap-1 text-sm">
              Allowlisted repository (canonical owner/repo)
              <Input required value={allowRepo} onChange={(e) => setAllowRepo(e.target.value)} />
            </label>
            <Button type="submit" disabled={busy}>
              Add or enable repository with passkey
            </Button>
          </form>
          {!records.repos.length && (
            <p className="text-sm">No repository records. Empty allowlists deny all jobs.</p>
          )}
          <ul className="space-y-2">
            {records.repos.map((r) => (
              <li
                key={r.repo}
                className="flex flex-wrap items-center justify-between gap-2 rounded border p-3 text-sm"
              >
                <span>
                  {r.repo} · {r.enabled ? "Enabled" : "Disabled"}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !r.enabled}
                  onClick={() =>
                    act(() => mutate({ action: "setRepo", repo: r.repo, enabled: false }))
                  }
                >
                  Disable {r.repo}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
