import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { createSite } from "@/lib/sites.functions";
import { siteTemplates, templateDraft, type SiteTemplateId } from "@/lib/sites";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

const previews = Object.fromEntries(
  siteTemplates.map((t) => [t.id, templateDraft(t.id, "x").pages]),
);

export function SiteCreate() {
  const [template, setTemplate] = useState<SiteTemplateId | null>(null);
  const [name, setName] = useState("");
  const create = useServerFn(createSite);
  const navigate = useNavigate();
  const m = useMutation({
    mutationFn: () => create({ data: { name: name.trim(), template: template ?? "portfolio" } }),
    onSuccess: (r) =>
      void navigate({
        to: "/sites/$siteId",
        params: { siteId: r.id },
        search: { tab: "editor", page: "", item: "" },
      }),
    onError: () =>
      toast.error("The site could not be created. Owner access with two-step sign-in is required."),
  });
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Create a site</h1>
        <p className="text-sm text-muted-foreground">
          Step {template ? 2 : 1} of 2 · {template ? "Name your site" : "Pick a template"}
        </p>
      </div>
      {!template ? (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {siteTemplates.map((t) => {
            const pages = previews[t.id] ?? [];
            return (
              <li key={t.id}>
                <button
                  onClick={() => setTemplate(t.id)}
                  className="group w-full rounded-2xl border border-gold/20 bg-console-deep/60 p-4 text-left hover:border-gold/60"
                >
                  <div className="mb-3 space-y-1 rounded-lg border border-gold/10 bg-console-raised/40 p-2">
                    {pages[0]?.blocks.map((b) => (
                      <div
                        key={b.id}
                        className={cn(
                          "rounded bg-gold/15",
                          b.type === "hero"
                            ? "h-10"
                            : b.type === "gallery" || b.type === "video"
                              ? "h-8"
                              : "h-3",
                        )}
                      />
                    ))}
                  </div>
                  <p className="font-semibold text-gold-light">{t.label}</p>
                  <p className="text-xs text-muted-foreground">{t.blurb}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {pages.map((p) => p.title).join(" · ")}
                  </p>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <form
          className="max-w-md space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) m.mutate();
          }}
        >
          <p className="text-sm">
            Template:{" "}
            <strong className="text-gold-light">
              {siteTemplates.find((t) => t.id === template)?.label}
            </strong>
          </p>
          <div className="space-y-1">
            <Label htmlFor="site-name">Site name</Label>
            <Input
              id="site-name"
              autoFocus
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={() => setTemplate(null)}>
              Back
            </Button>
            <Button type="submit" variant="signal" disabled={!name.trim() || m.isPending}>
              {m.isPending ? "Creating…" : "Create and open editor"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Templates add empty blocks only; you write every word.
          </p>
        </form>
      )}
    </div>
  );
}
