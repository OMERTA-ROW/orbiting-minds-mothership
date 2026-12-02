import { describe, expect, it } from "vitest";
import { gpuStartGate, infraActionGate, RIO_CAPS } from "./infra-gates";

const ok = {
  providerConnected: true,
  emergencyStopEngaged: false,
  aal2: true,
  passkeyVerified: true,
};
describe("infra gates", () => {
  it("refuses without a provider", () =>
    expect(infraActionGate({ ...ok, providerConnected: false }).allowed).toBe(false));
  it("refuses when Emergency Stop is engaged", () =>
    expect(infraActionGate({ ...ok, emergencyStopEngaged: true }).allowed).toBe(false));
  it("treats unknown Stop as engaged", () =>
    expect(infraActionGate({ ...ok, emergencyStopEngaged: null }).allowed).toBe(false));
  it("refuses without aal2", () =>
    expect(infraActionGate({ ...ok, aal2: false }).allowed).toBe(false));
  it("refuses without passkey", () =>
    expect(infraActionGate({ ...ok, passkeyVerified: false }).allowed).toBe(false));
  it("allows only when all pass", () => expect(infraActionGate(ok).allowed).toBe(true));
  const gpu = {
    ...ok,
    hourlyPriceCents: 200,
    idleShutoffMinutes: 60,
    monthSpentCents: 0,
    monthlyCapCents: 1000,
  };
  it("GPU start within cap allowed", () => expect(gpuStartGate(gpu).allowed).toBe(true));
  it("GPU start over cap refused", () =>
    expect(gpuStartGate({ ...gpu, monthSpentCents: 900 })).toEqual({
      allowed: false,
      reason: "Starting would exceed your monthly spend cap.",
    }));
  it("GPU start with unknown price refused", () =>
    expect(gpuStartGate({ ...gpu, hourlyPriceCents: null }).allowed).toBe(false));
  it("GPU start without passkey refused even under cap", () =>
    expect(gpuStartGate({ ...gpu, passkeyVerified: false }).allowed).toBe(false));
  it("Rio caps are $0.50 / $1 / $5", () =>
    expect(RIO_CAPS).toEqual({ perCallUsd: 0.5, perJobUsd: 1, perDayUsd: 5 }));
});
