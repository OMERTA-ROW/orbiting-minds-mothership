import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Lock, RefreshCw } from "lucide-react";
import { readForgejoRepos } from "@/lib/forgejo.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NotConnected } from "../areas/NotConnected";
import { Panel, Stat } from "../areas/Tabs";

export function ReposHome({ initialQuery }: { initialQuery: string }) {
  const read = useServerFn(readForgejoRepos);
  const q = useQuery({
    queryKey: ["forgejo-repos"],
    queryFn: () => read(),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [search, setSearch] = useState(initialQuery);
  const r = q.data;
  const repos = r?.state === "connected" ? r.repos : [];
  const list = repos.filter((x) => x.name.toLowerCase().includes(search.toLowerCase()));
  const activity = [...repos]
    .filter((x) => x.updatedAt)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, 8);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Repositories</h1>
          <p className="text-sm text-muted-foreground">
            Your private Forgejo, with GitHub mirrored in. Read-only.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={q.isFetching}
          onClick={() => void q.refetch()}
        >
          <RefreshCw size={14} className={q.isFetching ? "animate-spin" : ""} /> Refresh
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="Repositories"
          value={r?.state === "connected" ? String(repos.length) : "—"}
          hint={
            r?.state === "connected"
              ? `${repos.filter((x) => x.private).length} private`
              : "Not verified"
          }
        />
        <Stat
          label="Mirrors"
          value={
            r?.state === "connected"
              ? String(repos.filter((x) => x.sync.kind === "mirror").length)
              : "—"
          }
        />
        <Stat
          label="Open PRs"
          value="—"
          hint="Counted per repository; the gateway has no cross-repo count endpoint"
        />
        <Stat
          label="Open issues"
          value="—"
          hint="Counted per repository; the gateway has no cross-repo count endpoint"
        />
      </div>
      {q.isLoading && <p className="text-sm text-muted-foreground">Reading your repositories…</p>}
      {r && r.state !== "connected" && (
        <NotConnected title="Forgejo gateway">
          {r.state === "denied"
            ? "Verified owner access with two-step sign-in is required. Confirm your authenticator in Account Security, then refresh."
            : r.state === "not_configured"
              ? `Missing settings: ${r.missing.join(", ")}.`
              : r.state === "invalid_origin"
                ? "The gateway address is not the approved HTTPS origin."
                : "The gateway could not be reached. Try again shortly."}
        </NotConnected>
      )}
      <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
        <Panel
          title="All repositories"
          action={
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Find a repository"
              aria-label="Find a repository"
              className="h-8 w-56"
            />
          }
        >
          {r?.state === "connected" && list.length === 0 && (
            <p className="text-sm text-muted-foreground">No repositories match.</p>
          )}
          <ul className="divide-y divide-gold/10">
            {list.map((x) => {
              const [owner = "", name = ""] = x.name.split("/");
              return (
                <li key={x.id} className="flex flex-wrap items-center gap-2 py-2.5">
                  <Link
                    to="/repos/$owner/$name"
                    params={{ owner, name }}
                    search={{ tab: "code", item: "", path: "" }}
                    className="font-medium text-gold-light hover:underline"
                  >
                    {x.name}
                  </Link>
                  {x.private && (
                    <span className="flex items-center gap-1 rounded-full border border-gold/30 px-2 text-[11px] text-gold-light">
                      <Lock size={10} /> Private
                    </span>
                  )}
                  {x.sync.kind === "mirror" && (
                    <span className="rounded-full border border-gold/30 px-2 text-[11px] text-gold-light">
                      Mirror
                    </span>
                  )}
                  <span className="ml-auto text-xs text-muted-foreground">
                    {x.sync.kind === "mirror" && x.sync.at
                      ? `Synced ${new Date(x.sync.at).toLocaleString()}`
                      : "Last sync not reported"}
                  </span>
                </li>
              );
            })}
          </ul>
        </Panel>
        <Panel title="Recent activity">
          {activity.length === 0 ? (
            <p className="text-sm text-muted-foreground">No activity reported.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {activity.map((x) => (
                <li key={x.id}>
                  <span className="text-foreground">{x.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    Updated {new Date(String(x.updatedAt)).toLocaleString()}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
