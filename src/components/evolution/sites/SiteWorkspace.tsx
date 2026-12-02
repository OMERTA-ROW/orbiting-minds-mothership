import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Rocket, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { getSite, getSiteVersion, saveSiteDraft } from "@/lib/sites.functions";
import {
  draftSchema,
  fontChoices,
  moveItem,
  newId,
  PUBLISH_BLOCKER,
  type SiteDraft,
} from "@/lib/sites";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AreaTabs, Panel } from "../areas/Tabs";
import { siteTabLabels, siteTabs, type SiteTab } from "../areas/areas";
import { NotConnected } from "../areas/NotConnected";
import { RioButton } from "../areas/RioPanel";
import { SiteEditor } from "./SiteEditor";
import { DomainsPanel } from "./DomainsPanel";

export function SiteWorkspace({
  id,
  tab,
  page: pageParam,
  item,
}: {
  id: string;
  tab: SiteTab;
  page: string;
  item: string;
}) {
  const navigate = useNavigate();
  const go = (n: Partial<{ tab: SiteTab; page: string; item: string }>) =>
    void navigate({
      to: ".",
      search: { tab: n.tab ?? tab, page: n.page ?? pageParam, item: n.item ?? item } as never,
      replace: true,
    });
  const read = useServerFn(getSite);
  const save = useServerFn(saveSiteDraft);
  const readVersion = useServerFn(getSiteVersion);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["site", id],
    queryFn: () => read({ data: { id } }),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [draft, setDraft] = useState<SiteDraft | null>(null);
  const [name, setName] = useState("");
  const [revision, setRevision] = useState(1);
  const [dirty, setDirty] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (q.data?.state === "ok" && !dirty) {
      setDraft(q.data.site.draft);
      setName(q.data.site.name);
      setRevision(q.data.site.revision);
    }
  }, [q.data, dirty]);
  const change = (d: SiteDraft) => {
    setDraft(d);
    setDirty(true);
  };
  const m = useMutation({
    mutationFn: async () => {
      if (!draft) throw new Error("Nothing to save");
      const parsed = draftSchema.safeParse(draft);
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Draft is invalid");
      return save({ data: { id, name, revision, note: note || undefined, draft: parsed.data } });
    },
    onSuccess: (r) => {
      if (r.state === "conflict") {
        toast.error("This draft changed elsewhere. Reload to get the latest version.");
        return;
      }
      setRevision(r.revision);
      setDirty(false);
      setNote("");
      toast.success(`Draft saved as version ${r.revision}`);
      void qc.invalidateQueries({ queryKey: ["site", id] });
      void qc.invalidateQueries({ queryKey: ["sites"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Save failed"),
  });

  if (q.isLoading) return <p className="text-sm text-muted-foreground">Opening your draft…</p>;
  if (q.isError || !q.data)
    return (
      <p role="alert" className="text-sm text-destructive">
        The draft could not be read.
      </p>
    );
  if (q.data.state === "denied")
    return (
      <NotConnected title="Owner access">
        Verified owner access with two-step sign-in is required to open drafts.
      </NotConnected>
    );
  if (q.data.state !== "ok" || !draft)
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        This site draft was not found.
      </p>
    );
  const versions = q.data.versions;
  const pageId = draft.pages.some((p) => p.id === pageParam)
    ? pageParam
    : (draft.pages[0]?.id ?? "");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Site name"
          value={name}
          maxLength={80}
          onChange={(e) => {
            setName(e.target.value);
            setDirty(true);
          }}
          className="h-9 max-w-xs text-lg font-semibold"
        />
        <span className="text-xs text-muted-foreground">
          {dirty ? "Unsaved changes" : `Saved · version ${revision}`}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Input
            aria-label="Version note"
            placeholder="Version note (optional)"
            value={note}
            maxLength={200}
            onChange={(e) => setNote(e.target.value)}
            className="h-8 w-48"
          />
          <Button
            size="sm"
            variant="signal"
            disabled={!dirty || m.isPending || !name.trim()}
            onClick={() => m.mutate()}
          >
            <Save size={14} /> {m.isPending ? "Saving…" : "Save draft"}
          </Button>
          <Button size="sm" disabled title={PUBLISH_BLOCKER}>
            <Rocket size={14} /> Publish
          </Button>
          <RioButton />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{PUBLISH_BLOCKER}</p>
      <AreaTabs
        tabs={siteTabs}
        value={tab}
        labels={siteTabLabels}
        onChange={(t) => go({ tab: t })}
      />

      {tab === "pages" && (
        <Panel
          title="Pages"
          action={
            <Button
              size="sm"
              variant="outline"
              disabled={draft.pages.length >= 30}
              onClick={() => {
                const n = draft.pages.length + 1;
                change({
                  ...draft,
                  pages: [
                    ...draft.pages,
                    { id: newId("p"), title: `Page ${n}`, slug: `/page-${n}`, blocks: [] },
                  ],
                });
              }}
            >
              <Plus size={14} /> Add page
            </Button>
          }
        >
          <ul className="space-y-2">
            {draft.pages.map((p, i) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-gold/15 p-2"
              >
                <Input
                  aria-label="Page title"
                  value={p.title}
                  maxLength={60}
                  onChange={(e) =>
                    change({
                      ...draft,
                      pages: draft.pages.map((x) =>
                        x.id === p.id ? { ...x, title: e.target.value } : x,
                      ),
                    })
                  }
                  className="h-8 w-44"
                />
                <Input
                  aria-label="Page address"
                  value={p.slug}
                  maxLength={60}
                  onChange={(e) =>
                    change({
                      ...draft,
                      pages: draft.pages.map((x) =>
                        x.id === p.id
                          ? { ...x, slug: e.target.value.toLowerCase().replace(/[^a-z0-9/-]/g, "") }
                          : x,
                      ),
                    })
                  }
                  className="h-8 w-40 font-mono text-xs"
                />
                <span className="text-xs text-muted-foreground">{p.blocks.length} blocks</span>
                <div className="ml-auto flex gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Move page up"
                    disabled={i === 0}
                    onClick={() => change({ ...draft, pages: moveItem(draft.pages, i, i - 1) })}
                  >
                    <ArrowUp size={14} />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Move page down"
                    disabled={i === draft.pages.length - 1}
                    onClick={() => change({ ...draft, pages: moveItem(draft.pages, i, i + 1) })}
                  >
                    <ArrowDown size={14} />
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => go({ tab: "editor", page: p.id, item: "" })}
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Delete page"
                    disabled={draft.pages.length <= 1}
                    onClick={() =>
                      change({ ...draft, pages: draft.pages.filter((x) => x.id !== p.id) })
                    }
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {tab === "editor" && (
        <SiteEditor
          draft={draft}
          onChange={change}
          pageId={pageId}
          onPage={(p) => go({ page: p, item: "" })}
          selected={item}
          onSelect={(b) => go({ item: b })}
        />
      )}

      {tab === "design" && (
        <Panel title="Design">
          <div className="grid gap-4 sm:grid-cols-2">
            {(["headingFont", "bodyFont"] as const).map((k) => (
              <div key={k} className="space-y-1">
                <Label>{k === "headingFont" ? "Heading font" : "Body font"}</Label>
                <select
                  value={draft.design[k]}
                  onChange={(e) =>
                    change({ ...draft, design: { ...draft.design, [k]: e.target.value } })
                  }
                  className="h-9 w-full rounded-md border border-gold/20 bg-console-deep px-2 text-sm"
                >
                  {fontChoices.map((f) => (
                    <option key={f}>{f}</option>
                  ))}
                </select>
              </div>
            ))}
            {(["accent", "background", "text"] as const).map((k) => (
              <div key={k} className="space-y-1">
                <Label className="capitalize">{k} colour</Label>
                <div className="flex gap-2">
                  <input
                    type="color"
                    aria-label={`${k} colour`}
                    value={draft.design[k]}
                    onChange={(e) =>
                      change({ ...draft, design: { ...draft.design, [k]: e.target.value } })
                    }
                    className="h-9 w-12 rounded border border-gold/20 bg-transparent"
                  />
                  <Input value={draft.design[k]} readOnly className="h-9 font-mono text-xs" />
                </div>
              </div>
            ))}
            <div className="space-y-1">
              <Label>Spacing</Label>
              <div className="flex gap-1">
                {(["compact", "comfortable", "airy"] as const).map((s) => (
                  <Button
                    key={s}
                    size="sm"
                    variant={draft.design.spacing === s ? "secondary" : "ghost"}
                    onClick={() => change({ ...draft, design: { ...draft.design, spacing: s } })}
                  >
                    {s}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </Panel>
      )}

      {tab === "domains" && <DomainsPanel />}

      {tab === "settings" && (
        <Panel title="SEO and favicon">
          <div className="grid max-w-xl gap-3">
            <div className="space-y-1">
              <Label htmlFor="seo-t">SEO title ({draft.settings.seoTitle.length}/70)</Label>
              <Input
                id="seo-t"
                maxLength={70}
                value={draft.settings.seoTitle}
                onChange={(e) =>
                  change({ ...draft, settings: { ...draft.settings, seoTitle: e.target.value } })
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="seo-d">
                Description ({draft.settings.seoDescription.length}/160)
              </Label>
              <Textarea
                id="seo-d"
                maxLength={160}
                value={draft.settings.seoDescription}
                onChange={(e) =>
                  change({
                    ...draft,
                    settings: { ...draft.settings, seoDescription: e.target.value },
                  })
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="fav">Favicon (https address)</Label>
              <Input
                id="fav"
                maxLength={500}
                value={draft.settings.faviconUrl}
                onChange={(e) =>
                  change({ ...draft, settings: { ...draft.settings, faviconUrl: e.target.value } })
                }
              />
              {draft.settings.faviconUrl && !/^https:\/\//.test(draft.settings.faviconUrl) && (
                <p className="text-xs text-destructive">Use an https address.</p>
              )}
            </div>
          </div>
        </Panel>
      )}

      {tab === "history" && (
        <Panel title="Version history">
          {versions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No saved versions.</p>
          ) : (
            <ul className="divide-y divide-gold/10">
              {versions.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <span className="font-medium text-gold-light">Version {v.revision}</span>
                  <span className="text-muted-foreground">{v.note ?? "No note"}</span>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {new Date(v.created_at).toLocaleString()}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={v.revision === revision && !dirty}
                    onClick={async () => {
                      try {
                        change(await readVersion({ data: { id: v.id } }));
                        toast.success(`Loaded version ${v.revision}. Save to make it current.`);
                      } catch {
                        toast.error("That version could not be loaded.");
                      }
                    }}
                  >
                    Restore into editor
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
