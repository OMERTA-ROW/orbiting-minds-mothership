import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start", () => ({ useServerFn: () => request }));
vi.mock("@/lib/jackboy-link.functions", () => ({ requestJackboyLink: {} }));
import { JackboyLinkPanel } from "@/components/omnibridge/JackboyLinkPanel";

beforeEach(() => {
  request.mockReset();
});

describe("Jackboy scoped protocol panel", () => {
  it("retains read-only status checks without submitting or running work", async () => {
    request.mockResolvedValue({ id: "job", status: "quarantined" });
    render(<JackboyLinkPanel />);
    expect(request).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Jackboy project UUID"), {
      target: { value: "project" },
    });
    fireEvent.change(screen.getByLabelText("Approved grant UUID"), {
      target: { value: "approval" },
    });
    fireEvent.change(screen.getByLabelText("Job UUID (not needed for handshake)"), {
      target: { value: "job" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Check status" }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith({
        data: {
          action: "status",
          projectId: "project",
          approvalId: "approval",
          jobId: "job",
        },
      }),
    );
    expect(await screen.findByText("Job: quarantined.")).toHaveAttribute("role", "status");
  });
  it("reports uncertainty without claiming success when an operation fails", async () => {
    request.mockRejectedValue(new Error("audit unavailable"));
    render(<JackboyLinkPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Handshake" }));
    expect(await screen.findByText(/same job ID/)).toHaveAttribute("role", "status");
  });
});
