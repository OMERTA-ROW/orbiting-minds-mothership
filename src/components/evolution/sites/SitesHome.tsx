import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { deleteSite, listSites } from "@/lib/sites.functions";
import { siteTemplates } from "@/lib/sites";
import { Button } from "@/components/ui/button";
import { NotConnected } from "../areas/NotConnected";
import { Panel } from "../areas/Tabs";

export function SitesHome({ query }: { query: string }) {
  const list = useServerFn(listSites);
  const del = useServerFn(deleteSite);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["sites"],
    queryFn: () => list(),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const m = useMutation({
    mutationFn: (id: string) => del({ data: { id } }),
    onSuccess: () => {
      toast.success("Draft deleted");
      void qc.invalidateQueries({ queryKey: ["sites"] });
    },
    onError: () => toast.error("The draft could not be deleted."),
  });
  const sites = (q.data?.sites ?? []).filter((s) =>
    s.name.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">My sites</h1>
          <p className="text-sm text-muted-foreground">
            Private drafts with version history. Publishing waits for an approved hosting target.
          </p>
        </div>
        <Button asChild variant="signal">
          <Link to="/sites/new">
            <Plus size={14} /> Create site
          </Link>
        </Button>
      </div>
      {q.isLoading && <p className="text-sm text-muted-foreground">Reading your drafts…</p>}
      {q.data?.state === "denied" && (
        <NotConnected title="Owner access">
          Verified owner access with two-step sign-in is required to read drafts.
        </NotConnected>
      )}
      {q.data?.state === "error" && (
        <p role="alert" className="text-sm text-destructive">
          Drafts could not be read.
        </p>
      )}
      {q.data?.state === "ok" && (
        <Panel title={`${sites.length} site${sites.length === 1 ? "" : "s"}`}>
          {sites.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No sites yet. Create one from a template.
            </p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {sites.map((s) => (
                <li key={s.id} className="rounded-xl border border-gold/20 p-4">
                  <Link
                    to="/sites/$siteId"
                    params={{ siteId: s.id }}
                    search={{ tab: "editor", page: "", item: "" }}
                    className="font-semibold text-gold-light hover:underline"
                  >
                    {s.name}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {siteTemplates.find((t) => t.id === s.template)?.label} · version {s.revision} ·{" "}
                    {new Date(s.updated_at).toLocaleString()}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">Draft · not published</p>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="mt-2"
                    disabled={m.isPending}
                    onClick={() => {
                      if (window.confirm(`Delete the draft "${s.name}" and its versions?`))
                        m.mutate(s.id);
                    }}
                  >
                    <Trash2 size={14} /> Delete
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </div>
  );
}
