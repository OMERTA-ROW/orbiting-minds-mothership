/** Shared gates for Evolution Servers and GPU Pods. Every check must pass; any unknown refuses. */
export const RIO_CAPS = { perCallUsd: 0.5, perJobUsd: 1, perDayUsd: 5 } as const;

export type GateInput = {
  providerConnected: boolean;
  /** null = Stop state unknown/unreadable, treated as engaged. */
  emergencyStopEngaged: boolean | null;
  aal2: boolean;
  passkeyVerified: boolean;
};
export type GateResult = { allowed: true } | { allowed: false; reason: string };

export function infraActionGate(input: GateInput): GateResult {
  if (!input.providerConnected)
    return { allowed: false, reason: "Provider not connected: add a provider API key first." };
  if (input.emergencyStopEngaged !== false)
    return { allowed: false, reason: "Emergency Stop is engaged or could not be read." };
  if (!input.aal2)
    return { allowed: false, reason: "Two-step sign-in must be confirmed for this session." };
  if (!input.passkeyVerified) return { allowed: false, reason: "Confirm with your passkey first." };
  return { allowed: true };
}

export type GpuStartInput = GateInput & {
  hourlyPriceCents: number | null;
  idleShutoffMinutes: number;
  monthSpentCents: number | null;
  monthlyCapCents: number;
};
/** Refuses a start whose worst case before idle shutoff would exceed the monthly cap. */
export function gpuStartGate(input: GpuStartInput): GateResult {
  const base = infraActionGate(input);
  if (!base.allowed) return base;
  if (input.hourlyPriceCents === null || input.monthSpentCents === null)
    return {
      allowed: false,
      reason: "Price or month-to-date spend is unknown, so the cap cannot be checked.",
    };
  if (!(input.monthlyCapCents > 0))
    return { allowed: false, reason: "Set a monthly spend cap first." };
  if (!(input.idleShutoffMinutes >= 5 && input.idleShutoffMinutes <= 240))
    return { allowed: false, reason: "Idle auto-shutoff must be between 5 and 240 minutes." };
  const worst = Math.ceil((input.hourlyPriceCents * input.idleShutoffMinutes) / 60);
  if (input.monthSpentCents + worst > input.monthlyCapCents)
    return { allowed: false, reason: "Starting would exceed your monthly spend cap." };
  return { allowed: true };
}
