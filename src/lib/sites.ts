import { z } from "zod";

/** Evolution Sites draft model. Drafts are private; nothing here publishes. */
export const siteTemplates = [
  { id: "portfolio", label: "Portfolio", blurb: "Selected work, about and contact." },
  { id: "music-artist", label: "Music artist", blurb: "Releases, player, tour and press." },
  { id: "label", label: "Label", blurb: "Roster, catalogue and submissions." },
  { id: "store", label: "Store", blurb: "Featured items, story and enquiries." },
  { id: "podcast", label: "Podcast", blurb: "Latest episode, archive and hosts." },
  { id: "blog", label: "Blog", blurb: "Posts, about and newsletter contact." },
] as const;
export type SiteTemplateId = (typeof siteTemplates)[number]["id"];
export const templateIds = siteTemplates.map((t) => t.id) as [SiteTemplateId, ...SiteTemplateId[]];

export const blockTypes = [
  "nav",
  "hero",
  "heading",
  "text",
  "image",
  "gallery",
  "button",
  "columns",
  "audio",
  "video",
  "contact",
  "footer",
] as const;
export type BlockType = (typeof blockTypes)[number];
export const blockLabels: Record<BlockType, string> = {
  nav: "Header / nav",
  hero: "Hero",
  heading: "Heading",
  text: "Text",
  image: "Image",
  gallery: "Gallery",
  button: "Button",
  columns: "Columns",
  audio: "Music player",
  video: "Video",
  contact: "Contact form",
  footer: "Footer",
};
/** Editable text fields per block, shown in the style panel. */
export const blockFields: Record<BlockType, readonly string[]> = {
  nav: ["brand", "links"],
  hero: ["title", "subtitle", "cta"],
  heading: ["text"],
  text: ["body"],
  image: ["url", "alt"],
  gallery: ["urls"],
  button: ["label", "href"],
  columns: ["left", "right"],
  audio: ["url", "title"],
  video: ["url", "title"],
  contact: ["title", "email"],
  footer: ["text"],
};

const short = z.string().max(2000);
export const blockSchema = z.object({
  id: z.string().min(1).max(40),
  type: z.enum(blockTypes),
  props: z.record(z.string().max(40), short),
  style: z.object({
    align: z.enum(["left", "center", "right"]),
    tone: z.enum(["plain", "raised", "accent"]),
    padding: z.enum(["sm", "md", "lg"]),
  }),
});
export type SiteBlock = z.infer<typeof blockSchema>;
export const pageSchema = z.object({
  id: z.string().min(1).max(40),
  title: z.string().trim().min(1).max(60),
  slug: z
    .string()
    .regex(/^\/[a-z0-9-]*$/)
    .max(60),
  blocks: z.array(blockSchema).max(60),
});
export type SitePage = z.infer<typeof pageSchema>;
export const fontChoices = [
  "Fraunces",
  "Space Grotesk",
  "IBM Plex Sans",
  "DM Serif Display",
  "JetBrains Mono",
] as const;
export const designSchema = z.object({
  headingFont: z.enum(fontChoices),
  bodyFont: z.enum(fontChoices),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  background: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  text: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  spacing: z.enum(["compact", "comfortable", "airy"]),
});
export type SiteDesign = z.infer<typeof designSchema>;
export const settingsSchema = z.object({
  seoTitle: z.string().max(70),
  seoDescription: z.string().max(160),
  faviconUrl: z
    .string()
    .max(500)
    .refine((v) => v === "" || /^https:\/\//.test(v), "Use an https address"),
});
export type SiteSettings = z.infer<typeof settingsSchema>;
export const draftSchema = z.object({
  pages: z.array(pageSchema).min(1).max(30),
  design: designSchema,
  settings: settingsSchema,
});
export type SiteDraft = z.infer<typeof draftSchema>;

export const defaultDesign: SiteDesign = {
  headingFont: "Fraunces",
  bodyFont: "Space Grotesk",
  accent: "#d4af37",
  background: "#050505",
  text: "#f2ead3",
  spacing: "comfortable",
};

let seq = 0;
export function newId(prefix: string) {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}`;
}
export function makeBlock(type: BlockType): SiteBlock {
  const props: Record<string, string> = {};
  for (const f of blockFields[type]) props[f] = "";
  return { id: newId("b"), type, props, style: { align: "left", tone: "plain", padding: "md" } };
}
function page(title: string, slug: string, types: BlockType[]): SitePage {
  return { id: newId("p"), title, slug, blocks: types.map(makeBlock) };
}
const layouts: Record<SiteTemplateId, () => SitePage[]> = {
  portfolio: () => [
    page("Home", "/", ["nav", "hero", "gallery", "footer"]),
    page("About", "/about", ["nav", "heading", "text", "footer"]),
    page("Contact", "/contact", ["nav", "contact", "footer"]),
  ],
  "music-artist": () => [
    page("Home", "/", ["nav", "hero", "audio", "video", "footer"]),
    page("Music", "/music", ["nav", "heading", "audio", "columns", "footer"]),
    page("Contact", "/contact", ["nav", "contact", "footer"]),
  ],
  label: () => [
    page("Home", "/", ["nav", "hero", "columns", "footer"]),
    page("Roster", "/roster", ["nav", "heading", "gallery", "footer"]),
    page("Submissions", "/submissions", ["nav", "text", "contact", "footer"]),
  ],
  store: () => [
    page("Home", "/", ["nav", "hero", "gallery", "button", "footer"]),
    page("Story", "/story", ["nav", "heading", "text", "image", "footer"]),
    page("Enquiries", "/enquiries", ["nav", "contact", "footer"]),
  ],
  podcast: () => [
    page("Home", "/", ["nav", "hero", "audio", "footer"]),
    page("Episodes", "/episodes", ["nav", "heading", "audio", "audio", "footer"]),
    page("Hosts", "/hosts", ["nav", "columns", "footer"]),
  ],
  blog: () => [
    page("Home", "/", ["nav", "hero", "text", "footer"]),
    page("Posts", "/posts", ["nav", "heading", "text", "text", "footer"]),
    page("About", "/about", ["nav", "text", "contact", "footer"]),
  ],
};
/** Template = empty block structure only; the owner writes every word. */
export function templateDraft(id: SiteTemplateId, name: string): SiteDraft {
  return {
    pages: layouts[id](),
    design: defaultDesign,
    settings: { seoTitle: name, seoDescription: "", faviconUrl: "" },
  };
}

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  if (from < 0 || from >= next.length || to < 0 || to >= next.length) return next;
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
}

export const siteDomains = ["evoomni.tech", "omniverseorbit.com"] as const;
/** Publishing stays off until the owner approves a hosting target. */
export const PUBLISH_BLOCKER =
  "Publishing is off: no hosting target has been approved by the owner yet. Drafts stay private.";
