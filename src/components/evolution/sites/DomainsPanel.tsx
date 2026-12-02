import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw } from "lucide-react";
import { checkDomainDns } from "@/lib/sites.functions";
import { siteDomains } from "@/lib/sites";
import { Button } from "@/components/ui/button";
import { Panel } from "../areas/Tabs";

/** Live public DNS lookups only; connecting a domain waits for an approved hosting target. */
export function DomainsPanel() {
  const check = useServerFn(checkDomainDns);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {siteDomains.map((d) => (
        <DomainCard key={d} domain={d} check={check} />
      ))}
      <p className="text-xs text-muted-foreground lg:col-span-2">
        Checks read public DNS only. Nothing is changed at your registrar; pointing a domain at a
        site waits for an approved hosting target.
      </p>
    </div>
  );
}
function DomainCard({
  domain,
  check,
}: {
  domain: (typeof siteDomains)[number];
  check: ReturnType<typeof useServerFn<typeof checkDomainDns>>;
}) {
  const m = useMutation({ mutationFn: () => check({ data: { domain } }) });
  return (
    <Panel
      title={domain}
      action={
        <Button size="sm" variant="outline" disabled={m.isPending} onClick={() => m.mutate()}>
          <RefreshCw size={14} className={m.isPending ? "animate-spin" : ""} /> Check DNS
        </Button>
      }
    >
      {m.isError && (
        <p role="alert" className="text-sm text-destructive">
          The check failed. Owner access with two-step sign-in is required.
        </p>
      )}
      {!m.data && !m.isError && <p className="text-sm text-muted-foreground">Not checked yet.</p>}
      {m.data && (
        <dl className="space-y-1 text-sm">
          {m.data.records.map((r) => (
            <div key={r.type} className="flex gap-3">
              <dt className="w-14 font-mono text-xs text-gold-light">{r.type}</dt>
              <dd className="min-w-0 break-all text-muted-foreground">
                {r.error ?? (r.values.length ? r.values.join(", ") : "No records")}
              </dd>
            </div>
          ))}
          <p className="pt-1 text-xs text-muted-foreground">
            Checked {new Date(m.data.checkedAt).toLocaleString()}
          </p>
        </dl>
      )}
    </Panel>
  );
}
