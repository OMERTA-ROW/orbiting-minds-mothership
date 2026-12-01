import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fns = vi.hoisted(() => ({
  read: vi.fn(),
  change: vi.fn(),
  options: vi.fn(),
  verify: vi.fn(),
  authenticate: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/omni-staging-controls.functions", () => ({
  readStagingControls: fns.read,
  changeStagingControl: fns.change,
}));
vi.mock("@/lib/omni-workspace.functions", () => ({
  passkeyCheckOptions: fns.options,
  passkeyCheckVerify: fns.verify,
}));
vi.mock("@simplewebauthn/browser", () => ({ startAuthentication: fns.authenticate }));
import { StagingControlsPanel } from "@/components/omnibridge/StagingControlsPanel";
import { stagingActionSchema } from "@/lib/omni-staging-controls";

const job = "11111111-1111-4111-8111-111111111111";
const owner = "22222222-2222-4222-8222-222222222222";
const key = "33333333-3333-4333-8333-333333333333";
const records = {
  checkedAt: Date.now(),
  approvals: [
    {
      job_id: job,
      owner_id: owner,
      repo: "example/allowed",
      command_digest: "a".repeat(64),
      max_job_usd: 0.01,
      expires_at: "2026-12-01T12:00:00Z",
      revoked_at: null,
      created_at: "2026-12-01T11:55:00Z",
      decided_by: owner,
      passkey_check_id: key,
    },
  ],
  leases: [],
  repos: [],
};

beforeEach(() => {
  vi.resetAllMocks();
  fns.read.mockResolvedValue(records);
  fns.change.mockResolvedValue({ ok: true });
  fns.options.mockResolvedValue({ ok: true, checkId: key, options: {} });
  fns.authenticate.mockResolvedValue({ id: "fixture-passkey-response" });
  fns.verify.mockResolvedValue({ ok: true });
});

describe("Mothership staging controls", () => {
  it("does not offer granting controls when owner records cannot be verified", async () => {
    fns.read.mockRejectedValue(new Error("owner check unavailable"));
    render(<StagingControlsPanel />);
    expect(await screen.findByRole("alert")).toHaveTextContent("unavailable");
    expect(screen.queryByRole("button", { name: "Approve with passkey" })).toBeNull();
    expect(fns.change).not.toHaveBeenCalled();
  });

  it("waits for a verified passkey before submitting the exact approval binding", async () => {
    let confirm!: (value: { ok: true }) => void;
    fns.verify.mockReturnValue(
      new Promise((resolve) => {
        confirm = resolve;
      }),
    );
    render(<StagingControlsPanel />);
    await screen.findByRole("button", { name: "Approve with passkey" });
    fireEvent.change(screen.getByLabelText("Job UUID"), { target: { value: job } });
    fireEvent.change(screen.getByLabelText("Approval repository (canonical owner/repo)"), {
      target: { value: "example/allowed" },
    });
    fireEvent.change(screen.getByLabelText("Exact command SHA-256"), {
      target: { value: "a".repeat(64) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Approve with passkey" }));
    await waitFor(() => expect(fns.verify).toHaveBeenCalled());
    expect(fns.change).not.toHaveBeenCalled();
    confirm({ ok: true });
    await waitFor(() =>
      expect(fns.change).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: "approve",
          jobId: job,
          repo: "example/allowed",
          commandDigest: "a".repeat(64),
          maxJobUsd: 0.01,
          checkId: key,
        }),
      }),
    );
    expect(fns.options).toHaveBeenCalledWith({ data: { purpose: "approval" } });
  });

  it("requires a fresh passkey for approval revocation too", async () => {
    render(<StagingControlsPanel />);
    fireEvent.click(await screen.findByRole("button", { name: `Revoke approval ${job}` }));
    await waitFor(() =>
      expect(fns.change).toHaveBeenCalledWith({
        data: { action: "revokeApproval", jobId: job, checkId: key },
      }),
    );
    expect(fns.authenticate).toHaveBeenCalledOnce();
    expect(fns.verify).toHaveBeenCalledOnce();
  });

  it("does not revoke when the passkey is cancelled", async () => {
    fns.authenticate.mockRejectedValue(new Error("Passkey cancelled."));
    render(<StagingControlsPanel />);
    fireEvent.click(await screen.findByRole("button", { name: `Revoke approval ${job}` }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Passkey cancelled");
    expect(fns.verify).not.toHaveBeenCalled();
    expect(fns.change).not.toHaveBeenCalled();
  });

  it("requires a check ID only when enabling a repository", () => {
    const request = { action: "setRepo", repo: "example/allowed" };
    expect(stagingActionSchema.safeParse({ ...request, enabled: true }).success).toBe(false);
    expect(stagingActionSchema.safeParse({ ...request, enabled: true, checkId: key }).success).toBe(
      true,
    );
    expect(stagingActionSchema.safeParse({ ...request, enabled: false }).success).toBe(true);
  });

  it("waits for a verified passkey before enabling a repository", async () => {
    let confirm!: (value: { ok: true }) => void;
    fns.verify.mockReturnValue(
      new Promise((resolve) => {
        confirm = resolve;
      }),
    );
    render(<StagingControlsPanel />);
    await screen.findByRole("button", { name: "Add or enable repository with passkey" });
    fireEvent.change(screen.getByLabelText("Allowlisted repository (canonical owner/repo)"), {
      target: { value: "example/allowed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add or enable repository with passkey" }));
    await waitFor(() => expect(fns.verify).toHaveBeenCalled());
    expect(fns.change).not.toHaveBeenCalled();
    confirm({ ok: true });
    await waitFor(() =>
      expect(fns.change).toHaveBeenCalledWith({
        data: { action: "setRepo", repo: "example/allowed", enabled: true, checkId: key },
      }),
    );
    expect(fns.options).toHaveBeenCalledWith({ data: { purpose: "approval" } });
  });

  it("does not enable a repository when passkey verification refuses", async () => {
    fns.verify.mockResolvedValue({ ok: false, message: "Passkey not confirmed." });
    render(<StagingControlsPanel />);
    await screen.findByRole("button", { name: "Add or enable repository with passkey" });
    fireEvent.change(screen.getByLabelText("Allowlisted repository (canonical owner/repo)"), {
      target: { value: "example/allowed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add or enable repository with passkey" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Passkey not confirmed");
    expect(fns.change).not.toHaveBeenCalled();
  });

  it("disables a repository without requesting a passkey", async () => {
    fns.read.mockResolvedValue({
      ...records,
      repos: [
        {
          repo: "example/allowed",
          enabled: true,
          created_at: "2026-12-01T11:55:00Z",
          created_by: owner,
        },
      ],
    });
    render(<StagingControlsPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Disable example/allowed" }));
    await waitFor(() =>
      expect(fns.change).toHaveBeenCalledWith({
        data: { action: "setRepo", repo: "example/allowed", enabled: false },
      }),
    );
    expect(fns.options).not.toHaveBeenCalled();
    expect(fns.authenticate).not.toHaveBeenCalled();
    expect(fns.verify).not.toHaveBeenCalled();
  });
});
