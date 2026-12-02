import type { SiteBlock, SiteDesign } from "@/lib/sites";
import { blockLabels } from "@/lib/sites";

const safeUrl = (v: string | undefined) => (v && /^https:\/\//.test(v) ? v : "");
const pad = { sm: "py-4", md: "py-8", lg: "py-14" } as const;
const spacing = { compact: "px-4", comfortable: "px-8", airy: "px-14" } as const;

/** Renders a block as plain text and https media only; never HTML from the draft. */
export function BlockView({ block, design }: { block: SiteBlock; design: SiteDesign }) {
  const p = block.props;
  const empty = (label: string) => <span className="opacity-50">{label}</span>;
  const style = {
    textAlign: block.style.align,
    background:
      block.style.tone === "accent"
        ? design.accent
        : block.style.tone === "raised"
          ? "rgba(255,255,255,0.05)"
          : "transparent",
    color: block.style.tone === "accent" ? design.background : design.text,
    fontFamily: design.bodyFont,
  } as const;
  const h = { fontFamily: design.headingFont };
  let inner: React.ReactNode;
  switch (block.type) {
    case "nav":
      inner = (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <strong style={h}>{p["brand"] || empty("Brand name")}</strong>
          <span className="text-sm">
            {p["links"]
              ? p["links"]
                  .split(",")
                  .map((l) => l.trim())
                  .join("  ·  ")
              : empty("Links, comma separated")}
          </span>
        </div>
      );
      break;
    case "hero":
      inner = (
        <>
          <h1 className="text-3xl font-semibold" style={h}>
            {p["title"] || empty("Hero title")}
          </h1>
          <p className="mt-2 opacity-80">{p["subtitle"] || empty("Subtitle")}</p>
          {p["cta"] && (
            <span
              className="mt-4 inline-block rounded-full border px-4 py-1.5 text-sm"
              style={{ borderColor: design.accent }}
            >
              {p["cta"]}
            </span>
          )}
        </>
      );
      break;
    case "heading":
      inner = (
        <h2 className="text-2xl font-semibold" style={h}>
          {p["text"] || empty("Heading")}
        </h2>
      );
      break;
    case "text":
      inner = (
        <p className="whitespace-pre-wrap leading-7">{p["body"] || empty("Write your text")}</p>
      );
      break;
    case "image":
      inner = safeUrl(p["url"]) ? (
        <img src={safeUrl(p["url"])} alt={p["alt"] ?? ""} className="mx-auto max-h-80 rounded-lg" />
      ) : (
        <div className="rounded-lg border border-dashed p-8 opacity-60">Image (https address)</div>
      );
      break;
    case "gallery": {
      const urls = (p["urls"] ?? "").split(/\s+/).map(safeUrl).filter(Boolean).slice(0, 12);
      inner = urls.length ? (
        <div className="grid grid-cols-3 gap-2">
          {urls.map((u) => (
            <img key={u} src={u} alt="" className="aspect-square w-full rounded object-cover" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="aspect-square rounded border border-dashed opacity-40" />
          ))}
        </div>
      );
      break;
    }
    case "button":
      inner = (
        <span
          className="inline-block rounded-full px-5 py-2 text-sm"
          style={{ background: design.accent, color: design.background }}
        >
          {p["label"] || "Button"}
        </span>
      );
      break;
    case "columns":
      inner = (
        <div className="grid gap-4 sm:grid-cols-2">
          <p className="whitespace-pre-wrap">{p["left"] || empty("Left column")}</p>
          <p className="whitespace-pre-wrap">{p["right"] || empty("Right column")}</p>
        </div>
      );
      break;
    case "audio":
      inner = (
        <div>
          <p className="mb-2 font-medium" style={h}>
            {p["title"] || empty("Track title")}
          </p>
          {safeUrl(p["url"]) ? (
            <audio controls src={safeUrl(p["url"])} className="w-full" />
          ) : (
            <div className="rounded border border-dashed p-3 text-sm opacity-60">
              Audio file (https address)
            </div>
          )}
        </div>
      );
      break;
    case "video":
      inner = (
        <div>
          <p className="mb-2 font-medium" style={h}>
            {p["title"] || empty("Video title")}
          </p>
          {safeUrl(p["url"]) ? (
            <video controls src={safeUrl(p["url"])} className="w-full rounded" />
          ) : (
            <div className="aspect-video rounded border border-dashed opacity-40" />
          )}
        </div>
      );
      break;
    case "contact":
      inner = (
        <div className="mx-auto max-w-md space-y-2">
          <p className="font-medium" style={h}>
            {p["title"] || empty("Contact title")}
          </p>
          {["Name", "Email", "Message"].map((f) => (
            <div key={f} className="rounded border px-3 py-2 text-left text-sm opacity-60">
              {f}
            </div>
          ))}
          <p className="text-xs opacity-60">
            Form delivery starts only after publishing is approved
            {p["email"] ? ` · to ${p["email"]}` : ""}.
          </p>
        </div>
      );
      break;
    case "footer":
      inner = <p className="text-sm opacity-70">{p["text"] || empty("Footer text")}</p>;
      break;
    default:
      inner = blockLabels[block.type];
  }
  return (
    <div className={`${pad[block.style.padding]} ${spacing[design.spacing]}`} style={style}>
      {inner}
    </div>
  );
}
