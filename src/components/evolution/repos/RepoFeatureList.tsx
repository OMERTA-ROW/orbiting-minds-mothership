import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { readRepositoryFeatures } from "@/lib/repository-features.functions";
import type { FeatureRow, RepositoryFeature } from "@/lib/repository-features";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** Real gateway rows for one repository section; the caller decides what a row opens. */
export function RepoFeatureList({
  repo,
  feature,
  selected,
  onSelect,
  filters,
}: {
  repo: string;
  feature: RepositoryFeature;
  selected?: string;
  onSelect?: (row: FeatureRow) => void;
  filters?: readonly string[];
}) {
  const read = useServerFn(readRepositoryFeatures);
  const [page, setPage] = useState(1);
  const [text, setText] = useState("");
  const [status, setStatus] = useState("all");
  const q = useQuery({
    queryKey: ["repo-feature", repo, feature, page],
    queryFn: () => read({ data: { repo, feature, page, provider: "forgejo" } }),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const res = q.data;
  const rows = res && "rows" in res ? (res.rows as FeatureRow[]) : [];
  const visible = rows.filter(
    (r) =>
      (status === "all" || r.status.toLowerCase() === status) &&
      r.name.toLowerCase().includes(text.toLowerCase()),
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1">
          <Search size={14} className="absolute left-2 top-2.5 text-muted-foreground" aria-hidden />
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Filter"
            aria-label="Filter rows"
            className="h-9 pl-7"
          />
        </div>
        {filters && (
          <div className="flex gap-1" role="group" aria-label="Status filter">
            {["all", ...filters].map((f) => (
              <Button
                key={f}
                size="sm"
                variant={status === f ? "secondary" : "ghost"}
                onClick={() => setStatus(f)}
              >
                {f}
              </Button>
            ))}
          </div>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={q.isFetching}
          onClick={() => void q.refetch()}
        >
          <RefreshCw size={14} className={q.isFetching ? "animate-spin" : ""} /> Refresh
        </Button>
      </div>
      {q.isLoading && (
        <p className="text-sm text-muted-foreground">Reading from your Forgejo gateway…</p>
      )}
      {q.isError && (
        <p role="alert" className="text-sm text-destructive">
          The read failed. Check owner access and two-step sign-in, then refresh.
        </p>
      )}
      {res && res.state !== "read" && "message" in res && (
        <p className="rounded-xl border border-dashed border-gold/30 p-3 text-sm text-muted-foreground">
          {String(res.message)}
        </p>
      )}
      {res?.state === "read" && visible.length === 0 && (
        <p className="text-sm text-muted-foreground">No records on this page.</p>
      )}
      {visible.length > 0 && (
        <ul className="divide-y divide-gold/10 overflow-hidden rounded-xl border border-gold/20">
          {visible.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                disabled={!onSelect}
                onClick={() => onSelect?.(r)}
                className={cn(
                  "flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-console-raised disabled:cursor-default",
                  selected === r.id && "bg-console-raised",
                )}
              >
                <span className="min-w-0 flex-1 truncate text-foreground">{r.name}</span>
                <span className="rounded-full border border-gold/20 px-2 py-0.5 text-[11px] text-muted-foreground">
                  {r.status}
                </span>
                <span className="hidden text-xs text-muted-foreground sm:block">
                  {r.updated ? new Date(r.updated).toLocaleDateString() : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center justify-end gap-2 text-sm">
        <Button
          size="sm"
          variant="ghost"
          disabled={page <= 1}
          onClick={() => setPage((p) => p - 1)}
        >
          Previous
        </Button>
        <span className="text-muted-foreground">Page {page}</span>
        <Button
          size="sm"
          variant="ghost"
          disabled={rows.length < 50 || page >= 20}
          onClick={() => setPage((p) => p + 1)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}
