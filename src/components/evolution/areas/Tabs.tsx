import { cn } from "@/lib/utils";

/** Underline tab bar driven by the caller (URL-bound via search params). */
export function AreaTabs<T extends string>({
  tabs,
  value,
  onChange,
  labels,
}: {
  tabs: readonly T[];
  value: T;
  onChange: (t: T) => void;
  labels: Record<T, string>;
}) {
  return (
    <div role="tablist" className="mb-4 flex gap-1 overflow-x-auto border-b border-gold/20">
      {tabs.map((t) => (
        <button
          key={t}
          role="tab"
          aria-selected={t === value}
          onClick={() => onChange(t)}
          className={cn(
            "whitespace-nowrap border-b-2 px-3 py-2 text-sm",
            t === value
              ? "border-gold text-gold-light"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {labels[t]}
        </button>
      ))}
    </div>
  );
}

export function Panel({
  title,
  children,
  action,
}: {
  title: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-gold/20 bg-console-deep/60 p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-gold/20 bg-console-deep/60 p-4">
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-gold-light">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function MissingEndpoint({ endpoint, what }: { endpoint: string; what: string }) {
  return (
    <div className="rounded-xl border border-dashed border-gold/30 p-4 text-sm text-muted-foreground">
      <span className="mr-2 rounded-full border border-gold/30 px-2 py-0.5 text-[11px] text-gold-light">
        Not connected
      </span>
      {what} needs the gateway endpoint{" "}
      <code className="rounded bg-console-raised px-1 text-gold-light">{endpoint}</code>, which is
      not on the approved read allowlist yet.
    </div>
  );
}
