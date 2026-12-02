import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
type J = NonNullable<Json>;
import { draftSchema, siteDomains, templateDraft, templateIds } from "./sites";

async function owner(ctx: {
  supabase: SupabaseClient<Database>;
  userId: string;
  claims: Record<string, unknown>;
}) {
  setResponseHeader("Cache-Control", "private, no-store");
  const { requireRazulOwner } = await import("./razul-owner.server");
  await requireRazulOwner(ctx.supabase, ctx.userId, ctx.claims);
}

export const listSites = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    try {
      await owner(context);
    } catch {
      return { state: "denied" as const, sites: [] };
    }
    const { data, error } = await context.supabase
      .from("evolution_sites")
      .select("id, name, template, revision, updated_at")
      .order("updated_at", { ascending: false })
      .limit(100);
    if (error) return { state: "error" as const, sites: [] };
    return { state: "ok" as const, sites: data };
  });

export const createSite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) =>
    z.object({ name: z.string().trim().min(1).max(80), template: z.enum(templateIds) }).parse(i),
  )
  .handler(async ({ data, context }) => {
    await owner(context);
    const draft = templateDraft(data.template, data.name);
    const { data: row, error } = await context.supabase
      .from("evolution_sites")
      .insert({
        owner_id: context.userId,
        name: data.name,
        template: data.template,
        pages: draft.pages as unknown as J,
        design: draft.design as unknown as J,
        settings: draft.settings as unknown as J,
      })
      .select("id")
      .single();
    if (error || !row) throw new Error("The site draft could not be saved.");
    await context.supabase.from("evolution_site_versions").insert({
      site_id: row.id,
      owner_id: context.userId,
      revision: 1,
      note: "Created from template",
      snapshot: draft as unknown as J,
    });
    return { id: row.id };
  });

export const getSite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    try {
      await owner(context);
    } catch {
      return { state: "denied" as const };
    }
    const { data: row } = await context.supabase
      .from("evolution_sites")
      .select("id, name, template, pages, design, settings, revision, updated_at")
      .eq("id", data.id)
      .maybeSingle();
    if (!row) return { state: "missing" as const };
    const parsed = draftSchema.safeParse({
      pages: row.pages,
      design: row.design,
      settings: row.settings,
    });
    if (!parsed.success) return { state: "invalid" as const };
    const { data: versions } = await context.supabase
      .from("evolution_site_versions")
      .select("id, revision, note, created_at")
      .eq("site_id", data.id)
      .order("revision", { ascending: false })
      .limit(50);
    return {
      state: "ok" as const,
      site: {
        id: row.id,
        name: row.name,
        template: row.template,
        revision: row.revision,
        updatedAt: row.updated_at,
        draft: parsed.data,
      },
      versions: versions ?? [],
    };
  });

export const getSiteVersion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    await owner(context);
    const { data: row } = await context.supabase
      .from("evolution_site_versions")
      .select("snapshot")
      .eq("id", data.id)
      .maybeSingle();
    const parsed = draftSchema.safeParse(row?.snapshot);
    if (!parsed.success) throw new Error("That version could not be read.");
    return parsed.data;
  });

export const saveSiteDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        name: z.string().trim().min(1).max(80),
        revision: z.number().int().min(1),
        note: z.string().max(200).optional(),
        draft: draftSchema,
      })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    await owner(context);
    const next = data.revision + 1;
    const { data: row, error } = await context.supabase
      .from("evolution_sites")
      .update({
        name: data.name,
        pages: data.draft.pages as unknown as J,
        design: data.draft.design as unknown as J,
        settings: data.draft.settings as unknown as J,
        revision: next,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.id)
      .eq("revision", data.revision)
      .select("id")
      .maybeSingle();
    if (error) throw new Error("The draft could not be saved.");
    if (!row) return { state: "conflict" as const };
    await context.supabase.from("evolution_site_versions").insert({
      site_id: data.id,
      owner_id: context.userId,
      revision: next,
      note: data.note ?? null,
      snapshot: data.draft as unknown as J,
    });
    return { state: "saved" as const, revision: next };
  });

export const deleteSite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    await owner(context);
    const { error } = await context.supabase.from("evolution_sites").delete().eq("id", data.id);
    if (error) throw new Error("The draft could not be deleted.");
    return { ok: true };
  });

/** Live public DNS lookup only (A, AAAA, CNAME, NS). Changes nothing. */
export const checkDomainDns = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ domain: z.enum(siteDomains) }).parse(i))
  .handler(async ({ data, context }) => {
    await owner(context);
    const out: { type: string; values: string[]; error?: string }[] = [];
    for (const type of ["A", "AAAA", "CNAME", "NS"] as const) {
      try {
        const res = await fetch(
          `https://cloudflare-dns.com/dns-query?name=${data.domain}&type=${type}`,
          { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(5000) },
        );
        const body = (await res.json()) as { Answer?: { data?: unknown }[] };
        out.push({
          type,
          values: (body.Answer ?? []).map((a) => String(a.data ?? "")).slice(0, 10),
        });
      } catch {
        out.push({ type, values: [], error: "Lookup failed" });
      }
    }
    return { domain: data.domain, checkedAt: new Date().toISOString(), records: out };
  });
