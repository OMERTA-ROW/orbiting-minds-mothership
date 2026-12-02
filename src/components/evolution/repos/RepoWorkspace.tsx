import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { FileCode2, Folder, GitMerge, Lock } from "lucide-react";
import { readForgejoRepos } from "@/lib/forgejo.functions";
import type { FeatureRow } from "@/lib/repository-features";
import { Button } from "@/components/ui/button";
import { AreaTabs, MissingEndpoint, Panel } from "../areas/Tabs";
import { repoTabLabels, repoTabs, type RepoTab } from "../areas/areas";
import { RioButton } from "../areas/RioPanel";
import { RepoFeatureList } from "./RepoFeatureList";

const E = (repo: string, suffix: string) => `GET /api/v1/repos/${repo}/${suffix}`;
const MERGE_BLOCKER =
  "Merging is off: the gateway is read-only and no repository write contract has been approved. Merges would also need your passkey and a released Emergency Stop.";

export function RepoWorkspace({
  repo,
  tab,
  item,
  path,
}: {
  repo: string;
  tab: RepoTab;
  item: string;
  path: string;
}) {
  const navigate = useNavigate();
  const go = (next: { tab?: RepoTab; item?: string; path?: string }) =>
    void navigate({
      to: ".",
      search: { tab: next.tab ?? tab, item: next.item ?? "", path: next.path ?? "" } as never,
    });
  const inv = useServerFn(readForgejoRepos);
  const invQ = useQuery({
    queryKey: ["forgejo-repos"],
    queryFn: () => inv(),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const meta =
    invQ.data?.state === "connected" ? invQ.data.repos.find((r) => r.name === repo) : undefined;
  const [selectedRow, setSelectedRow] = useState<FeatureRow | null>(null);
  const select = (r: FeatureRow) => {
    setSelectedRow(r);
    go({ item: r.id });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold text-foreground">{repo}</h1>
        {meta?.private && (
          <span className="flex items-center gap-1 rounded-full border border-gold/30 px-2 py-0.5 text-[11px] text-gold-light">
            <Lock size={10} /> Private
          </span>
        )}
        {meta?.sync.kind === "mirror" && (
          <span className="rounded-full border border-gold/30 px-2 py-0.5 text-[11px] text-gold-light">
            Mirror
          </span>
        )}
        {invQ.data && invQ.data.state !== "connected" && (
          <span className="text-xs text-muted-foreground">Inventory not verified this session</span>
        )}
        <div className="ml-auto">
          <RioButton label="Ask Rio" />
        </div>
      </div>
      <AreaTabs
        tabs={repoTabs}
        value={tab}
        labels={repoTabLabels}
        onChange={(t) => {
          setSelectedRow(null);
          go({ tab: t, item: "", path: "" });
        }}
      />

      {tab === "code" && (
        <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
          <Panel title="Files">
            <div className="space-y-1 text-sm text-muted-foreground">
              <p className="flex items-center gap-2">
                <Folder size={14} /> {meta?.branch || "default branch"}
              </p>
              <MissingEndpoint
                endpoint={E(repo, "contents/{path}?ref={branch}")}
                what="The file tree"
              />
            </div>
            <div className="mt-4">
              <p className="mb-2 text-xs uppercase text-muted-foreground">README</p>
              <MissingEndpoint endpoint={E(repo, "readme")} what="The rendered README" />
            </div>
          </Panel>
          <Panel
            title={path || "File viewer"}
            action={<FileCode2 size={14} className="text-gold-light" />}
          >
            <MissingEndpoint
              endpoint={E(repo, "raw/{path}")}
              what="Viewing file contents with syntax highlighting"
            />
          </Panel>
        </div>
      )}

      {tab === "commits" && (
        <Split
          list={<RepoFeatureList repo={repo} feature="commits" selected={item} onSelect={select} />}
          detail={
            item && (
              <Panel title={`Commit ${item.slice(0, 10)}`}>
                <RowMeta row={selectedRow} />
                <div className="mt-3">
                  <MissingEndpoint
                    endpoint={E(repo, `git/commits/${item.slice(0, 12)}.diff`)}
                    what="The commit diff"
                  />
                </div>
              </Panel>
            )
          }
        />
      )}

      {tab === "branches" && <RepoFeatureList repo={repo} feature="branches" />}

      {tab === "pull-requests" && (
        <Split
          list={
            <RepoFeatureList
              repo={repo}
              feature="pull-requests"
              filters={["open", "closed"]}
              selected={item}
              onSelect={select}
            />
          }
          detail={item && <PullDetail repo={repo} row={selectedRow} id={item} />}
        />
      )}

      {tab === "issues" && (
        <Split
          list={
            <RepoFeatureList
              repo={repo}
              feature="issues"
              filters={["open", "closed"]}
              selected={item}
              onSelect={select}
            />
          }
          detail={
            item && (
              <Panel title={selectedRow?.name ?? "Issue"}>
                <RowMeta row={selectedRow} />
                <div className="mt-3">
                  <MissingEndpoint
                    endpoint={E(repo, "issues/{index}/comments")}
                    what="Issue comments"
                  />
                </div>
                <Button className="mt-3" size="sm" disabled title="Read-only gateway">
                  Comment (write contract not approved)
                </Button>
              </Panel>
            )
          }
        />
      )}

      {tab === "actions" && (
        <Split
          list={<MissingEndpoint endpoint={E(repo, "actions/runs")} what="The CI runs list" />}
          detail={
            <Panel title="Run detail">
              <MissingEndpoint
                endpoint={E(repo, "actions/runs/{id}/jobs")}
                what="Run steps and logs"
              />
            </Panel>
          }
        />
      )}

      {tab === "releases" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Panel title="Releases">
            <RepoFeatureList repo={repo} feature="releases" />
          </Panel>
          <Panel title="Tags">
            <RepoFeatureList repo={repo} feature="tags" />
          </Panel>
        </div>
      )}

      {tab === "settings" && (
        <Panel title="Repository settings">
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <Meta k="Name" v={repo} />
            <Meta
              k="Visibility"
              v={meta ? (meta.private ? "Private" : "Public") : "Not verified"}
            />
            <Meta k="Default branch" v={meta?.branch || "Not reported"} />
            <Meta
              k="Mirror"
              v={
                meta
                  ? meta.sync.kind === "mirror"
                    ? "Mirrored from upstream"
                    : "Not reported"
                  : "Not verified"
              }
            />
            <Meta
              k="Last sync"
              v={
                meta?.sync.kind === "mirror" && meta.sync.at
                  ? new Date(meta.sync.at).toLocaleString()
                  : "Not reported"
              }
            />
            <Meta k="Empty" v={meta ? (meta.empty ? "Yes" : "No") : "Not verified"} />
          </dl>
          <p className="mt-4 text-sm text-muted-foreground">
            Rename, visibility, branch protection and deletion are disabled: the gateway is
            read-only and no write contract is approved.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {["Rename", "Change visibility", "Branch protection", "Delete repository"].map((l) => (
              <Button key={l} size="sm" variant="outline" disabled title="Read-only gateway">
                {l}
              </Button>
            ))}
          </div>
        </Panel>
      )}
    </div>
  );
}

function PullDetail({ repo, row, id }: { repo: string; row: FeatureRow | null; id: string }) {
  const [sub, setSub] = useState<"conversation" | "commits" | "files">("conversation");
  const [mode, setMode] = useState<"unified" | "split">("unified");
  return (
    <Panel title={row?.name ?? `Pull request ${id}`} action={<RioButton label="Review with Rio" />}>
      <RowMeta row={row} />
      <AreaTabs
        tabs={["conversation", "commits", "files"] as const}
        value={sub}
        onChange={setSub}
        labels={{ conversation: "Conversation", commits: "Commits", files: "Files changed" }}
      />
      {sub === "conversation" && (
        <MissingEndpoint endpoint={E(repo, "issues/{index}/comments")} what="The conversation" />
      )}
      {sub === "commits" && (
        <MissingEndpoint endpoint={E(repo, "pulls/{index}/commits")} what="The PR commit list" />
      )}
      {sub === "files" && (
        <div className="space-y-2">
          <div className="flex gap-1">
            {(["unified", "split"] as const).map((m) => (
              <Button
                key={m}
                size="sm"
                variant={mode === m ? "secondary" : "ghost"}
                onClick={() => setMode(m)}
              >
                {m === "unified" ? "Unified" : "Split"}
              </Button>
            ))}
          </div>
          <MissingEndpoint endpoint={E(repo, "pulls/{index}.diff")} what={`The ${mode} diff`} />
        </div>
      )}
      <div className="mt-4 flex items-center gap-2 border-t border-gold/10 pt-3">
        <Button size="sm" disabled title={MERGE_BLOCKER}>
          <GitMerge size={14} /> Merge
        </Button>
        <p className="text-xs text-muted-foreground">{MERGE_BLOCKER}</p>
      </div>
    </Panel>
  );
}

function Split({ list, detail }: { list: React.ReactNode; detail: React.ReactNode }) {
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div>{list}</div>
      <div>
        {detail || (
          <p className="rounded-xl border border-dashed border-gold/20 p-4 text-sm text-muted-foreground">
            Select a record to open it.
          </p>
        )}
      </div>
    </div>
  );
}
function RowMeta({ row }: { row: FeatureRow | null }) {
  if (!row)
    return (
      <p className="text-xs text-muted-foreground">Reopen from the list to see its details.</p>
    );
  return (
    <p className="text-xs text-muted-foreground">
      Status {row.status}
      {row.updated ? ` · updated ${new Date(row.updated).toLocaleString()}` : ""}
    </p>
  );
}
function Meta({ k, v }: { k: string; v: string }) {
  return (
    <div className="rounded-lg border border-gold/10 p-2">
      <dt className="text-xs text-muted-foreground">{k}</dt>
      <dd className="text-foreground">{v}</dd>
    </div>
  );
}
