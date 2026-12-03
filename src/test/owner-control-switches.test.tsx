import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  activateLink: vi.fn(),
  activateAuto: vi.fn(),
  deactivate: vi.fn(),
  refetch: vi.fn(async () => ({})),
  confirm: vi.fn(() => true),
  lifecycle: {
    lifecycle: null as null | {
      states: { live_link: string; autonomy: string };
      setupKinds: Array<"live_link" | "autonomy">;
      resolved: boolean;
    },
    mfaFresh: false,
    accessReason: null as string | null,
    showSetup: false,
    canOpenSetup: true,
    isPending: false,
    isFetching: false,
    refetch: vi.fn(async () => ({})),
  },
}));

vi.mock("@tanstack/react-start", () => ({
  useServerFn: (name: string) => mocks[name as keyof typeof mocks],
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("@/hooks/use-activation-lifecycle", () => ({
  useActivationLifecycle: () => ({ ...mocks.lifecycle, refetch: mocks.refetch }),
}));
vi.mock("@/lib/activation-approvals.functions", () => ({
  activateLiveLink: "activateLink",
  activateAutonomy: "activateAuto",
  deactivateActivation: "deactivate",
}));
vi.mock("@/components/account/OwnerCodeForm", () => ({ OwnerCodeForm: () => null }));

import { OwnerControlSwitches } from "@/components/evolution/console/OwnerControlSwitches";

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, "confirm").mockImplementation(mocks.confirm);
  mocks.lifecycle = {
    lifecycle: {
      states: { live_link: "active", autonomy: "active" },
      setupKinds: [],
      resolved: true,
    },
    mfaFresh: false,
    accessReason: null,
    showSetup: false,
    canOpenSetup: true,
    isPending: false,
    isFetching: false,
    refetch: mocks.refetch,
  };
});

describe("normal workspace owner switches", () => {
  it("keeps Evolution disabled because no exact global On/Off API exists", () => {
    render(<OwnerControlSwitches />);
    expect(screen.getByRole("switch", { name: "Evolution On or Off unavailable" })).toBeDisabled();
    expect(
      screen.getByText(/Missing: an owner-authorized global Evolution workspace/),
    ).toBeVisible();
    expect(mocks.activateLink).not.toHaveBeenCalled();
    expect(mocks.activateAuto).not.toHaveBeenCalled();
    expect(mocks.deactivate).not.toHaveBeenCalled();
  });

  it("turns the OMNI live link off through the existing deactivation API", async () => {
    mocks.deactivate.mockResolvedValue({ ok: true, message: "Live link deactivated." });
    render(<OwnerControlSwitches />);
    fireEvent.click(screen.getByRole("switch", { name: "Omni On or Off" }));
    await waitFor(() =>
      expect(mocks.deactivate).toHaveBeenCalledWith({ data: { kind: "live_link" } }),
    );
    expect(mocks.activateLink).not.toHaveBeenCalled();
    expect(mocks.refetch).toHaveBeenCalled();
  });

  it("turns a valid owner-Off OMNI activation back on with one resumable attempt", async () => {
    mocks.lifecycle.lifecycle!.states = { live_link: "off", autonomy: "off" };
    mocks.lifecycle.mfaFresh = true;
    mocks.activateLink.mockResolvedValue({
      ok: true,
      already: false,
      message: "Activated.",
      blockers: [],
    });
    render(<OwnerControlSwitches />);
    fireEvent.click(screen.getByRole("switch", { name: "Omni On or Off" }));
    await waitFor(() => expect(mocks.activateLink).toHaveBeenCalledTimes(1));
    expect(mocks.activateLink).toHaveBeenCalledWith({
      data: { confirm: true, attemptId: expect.any(String) },
    });
    expect(mocks.activateAuto).not.toHaveBeenCalled();
  });

  it("turns valid owner-Off Jackboy authorization on through its existing activation API", async () => {
    mocks.lifecycle.lifecycle!.states = { live_link: "active", autonomy: "off" };
    mocks.lifecycle.mfaFresh = true;
    mocks.activateAuto.mockResolvedValue({
      ok: true,
      already: false,
      message: "Activated.",
      blockers: [],
    });
    render(<OwnerControlSwitches />);
    fireEvent.click(screen.getByRole("switch", { name: "Jackboy Dev Control On or Off" }));
    await waitFor(() => expect(mocks.activateAuto).toHaveBeenCalledTimes(1));
    expect(mocks.activateAuto).toHaveBeenCalledWith({
      data: { confirm: true, attemptId: expect.any(String) },
    });
    expect(mocks.activateLink).not.toHaveBeenCalled();
  });

  it("does not allow an On request without fresh two-step verification", () => {
    mocks.lifecycle.lifecycle!.states = { live_link: "off", autonomy: "off" };
    mocks.lifecycle.mfaFresh = false;
    render(<OwnerControlSwitches />);
    expect(screen.getByRole("switch", { name: "Omni On or Off" })).toBeDisabled();
    expect(mocks.activateLink).not.toHaveBeenCalled();
  });

  it("requires the OMNI live link before Jackboy authorization can turn on", () => {
    mocks.lifecycle.lifecycle!.states = { live_link: "off", autonomy: "off" };
    mocks.lifecycle.mfaFresh = true;
    render(<OwnerControlSwitches />);
    expect(screen.getByRole("switch", { name: "Jackboy Dev Control On or Off" })).toBeDisabled();
    expect(screen.getByText(/Turn the OMNI live link on first/)).toBeVisible();
  });

  it("shows only explicitly affected reactivation setup", () => {
    mocks.lifecycle.lifecycle = {
      states: { live_link: "active", autonomy: "reactivation" },
      setupKinds: ["autonomy"],
      resolved: true,
    };
    mocks.lifecycle.showSetup = true;
    render(<OwnerControlSwitches />);
    expect(screen.getByRole("link", { name: /Open activation setup/ })).toHaveAttribute(
      "href",
      "/activation-approvals",
    );
    expect(
      screen.getByText(/Required setup: Jackboy Dev Control OMNI authorization/),
    ).toBeVisible();
    expect(screen.getByText(/Required setup:/)).not.toHaveTextContent("OMNI live link ·");
  });

  it("does not infer Off, On, or setup from missing backend state", () => {
    mocks.lifecycle.lifecycle = null;
    render(<OwnerControlSwitches />);
    expect(screen.getAllByText("Not verified")).toHaveLength(2);
    expect(screen.getByRole("switch", { name: "Omni On or Off" })).toBeDisabled();
    expect(screen.getByRole("switch", { name: "Jackboy Dev Control On or Off" })).toBeDisabled();
    expect(screen.queryByRole("link", { name: /activation setup/i })).toBeNull();
  });
});
