import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  GripVertical,
  Monitor,
  Smartphone,
  Tablet,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  blockFields,
  blockLabels,
  blockTypes,
  makeBlock,
  moveItem,
  newId,
  type BlockType,
  type SiteBlock,
  type SiteDraft,
} from "@/lib/sites";
import { cn } from "@/lib/utils";
import { BlockView } from "./BlockView";
import { RioButton } from "../areas/RioPanel";

const widths = { desktop: "100%", tablet: "768px", mobile: "390px" } as const;
type Device = keyof typeof widths;

export function SiteEditor({
  draft,
  onChange,
  pageId,
  onPage,
  selected,
  onSelect,
}: {
  draft: SiteDraft;
  onChange: (d: SiteDraft) => void;
  pageId: string;
  onPage: (id: string) => void;
  selected: string;
  onSelect: (id: string) => void;
}) {
  const [device, setDevice] = useState<Device>("desktop");
  const [drag, setDrag] = useState<
    { kind: "new"; type: BlockType } | { kind: "move"; index: number } | null
  >(null);
  const page = draft.pages.find((p) => p.id === pageId) ?? draft.pages[0];
  if (!page) return null;
  const block = page.blocks.find((b) => b.id === selected);
  const setBlocks = (blocks: SiteBlock[]) =>
    onChange({
      ...draft,
      pages: draft.pages.map((p) => (p.id === page.id ? { ...p, blocks } : p)),
    });
  const drop = (at: number) => {
    if (!drag) return;
    if (drag.kind === "new") {
      const b = makeBlock(drag.type);
      const next = [...page.blocks];
      next.splice(at, 0, b);
      setBlocks(next);
      onSelect(b.id);
    } else
      setBlocks(
        moveItem(
          page.blocks,
          drag.index,
          Math.min(at > drag.index ? at - 1 : at, page.blocks.length - 1),
        ),
      );
    setDrag(null);
  };
  const updateBlock = (b: SiteBlock) => setBlocks(page.blocks.map((x) => (x.id === b.id ? b : x)));

  return (
    <div className="grid gap-4 xl:grid-cols-[180px_minmax(0,1fr)_280px]">
      <aside aria-label="Blocks" className="space-y-1">
        <p className="mb-2 text-xs uppercase text-muted-foreground">
          Drag a block, or click to add
        </p>
        {blockTypes.map((t) => (
          <button
            key={t}
            draggable
            onDragStart={() => setDrag({ kind: "new", type: t })}
            onDragEnd={() => setDrag(null)}
            onClick={() => {
              const b = makeBlock(t);
              setBlocks([...page.blocks, b]);
              onSelect(b.id);
            }}
            className="flex w-full items-center gap-2 rounded-lg border border-gold/15 px-2 py-1.5 text-left text-sm hover:border-gold/40"
          >
            <GripVertical size={12} className="text-muted-foreground" aria-hidden />{" "}
            {blockLabels[t]}
          </button>
        ))}
      </aside>
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <select
            aria-label="Page"
            value={page.id}
            onChange={(e) => onPage(e.target.value)}
            className="h-8 rounded-md border border-gold/20 bg-console-deep px-2 text-sm"
          >
            {draft.pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
          <div className="ml-auto flex gap-1" role="group" aria-label="Preview size">
            {(
              [
                ["desktop", Monitor],
                ["tablet", Tablet],
                ["mobile", Smartphone],
              ] as const
            ).map(([d, I]) => (
              <Button
                key={d}
                size="sm"
                variant={device === d ? "secondary" : "ghost"}
                aria-pressed={device === d}
                aria-label={`${d} preview`}
                onClick={() => setDevice(d)}
              >
                <I size={14} />
              </Button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto rounded-xl border border-gold/20 bg-console-raised/40 p-3">
          <div
            className="mx-auto transition-all"
            style={{ width: widths[device], maxWidth: "100%", background: draft.design.background }}
          >
            {page.blocks.length === 0 && <DropZone active={!!drag} onDrop={() => drop(0)} big />}
            {page.blocks.map((b, i) => (
              <div key={b.id}>
                <DropZone active={!!drag} onDrop={() => drop(i)} />
                <div
                  draggable
                  onDragStart={() => setDrag({ kind: "move", index: i })}
                  onDragEnd={() => setDrag(null)}
                  onClick={() => onSelect(b.id)}
                  role="button"
                  tabIndex={0}
                  aria-label={`${blockLabels[b.type]} block`}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") onSelect(b.id);
                  }}
                  className={cn(
                    "relative cursor-pointer outline-offset-[-2px]",
                    selected === b.id
                      ? "outline outline-2 outline-gold"
                      : "hover:outline hover:outline-1 hover:outline-gold/40",
                  )}
                >
                  <BlockView block={b} design={draft.design} />
                </div>
              </div>
            ))}
            {page.blocks.length > 0 && (
              <DropZone active={!!drag} onDrop={() => drop(page.blocks.length)} />
            )}
          </div>
        </div>
      </div>
      <aside
        aria-label="Block style"
        className="space-y-3 rounded-xl border border-gold/20 bg-console-deep/60 p-3"
      >
        {!block ? (
          <p className="text-sm text-muted-foreground">
            Select a block to edit its content and style.
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-gold-light">{blockLabels[block.type]}</p>
              <RioButton label="Rio" />
            </div>
            {blockFields[block.type].map((f) => (
              <div key={f} className="space-y-1">
                <Label htmlFor={`f-${f}`} className="capitalize">
                  {f}
                </Label>
                {["body", "left", "right", "urls"].includes(f) ? (
                  <Textarea
                    id={`f-${f}`}
                    value={block.props[f] ?? ""}
                    maxLength={2000}
                    onChange={(e) =>
                      updateBlock({ ...block, props: { ...block.props, [f]: e.target.value } })
                    }
                  />
                ) : (
                  <Input
                    id={`f-${f}`}
                    value={block.props[f] ?? ""}
                    maxLength={500}
                    onChange={(e) =>
                      updateBlock({ ...block, props: { ...block.props, [f]: e.target.value } })
                    }
                  />
                )}
              </div>
            ))}
            {(["align", "tone", "padding"] as const).map((k) => (
              <div key={k} className="space-y-1">
                <Label className="capitalize">{k}</Label>
                <div className="flex gap-1">
                  {(
                    {
                      align: ["left", "center", "right"],
                      tone: ["plain", "raised", "accent"],
                      padding: ["sm", "md", "lg"],
                    } as const
                  )[k].map((v) => (
                    <Button
                      key={v}
                      size="sm"
                      variant={block.style[k] === v ? "secondary" : "ghost"}
                      onClick={() => updateBlock({ ...block, style: { ...block.style, [k]: v } })}
                    >
                      {v}
                    </Button>
                  ))}
                </div>
              </div>
            ))}
            <div className="flex flex-wrap gap-1 border-t border-gold/10 pt-3">
              {(() => {
                const i = page.blocks.findIndex((b) => b.id === block.id);
                return (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Move up"
                      disabled={i <= 0}
                      onClick={() => setBlocks(moveItem(page.blocks, i, i - 1))}
                    >
                      <ArrowUp size={14} />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Move down"
                      disabled={i >= page.blocks.length - 1}
                      onClick={() => setBlocks(moveItem(page.blocks, i, i + 1))}
                    >
                      <ArrowDown size={14} />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Duplicate"
                      onClick={() => {
                        const c = { ...block, id: newId("b"), props: { ...block.props } };
                        const n = [...page.blocks];
                        n.splice(i + 1, 0, c);
                        setBlocks(n);
                        onSelect(c.id);
                      }}
                    >
                      <Copy size={14} />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Delete block"
                      onClick={() => {
                        setBlocks(page.blocks.filter((b) => b.id !== block.id));
                        onSelect("");
                      }}
                    >
                      <Trash2 size={14} />
                    </Button>
                  </>
                );
              })()}
            </div>
          </>
        )}
      </aside>
    </div>
  );
}

function DropZone({ active, onDrop, big }: { active: boolean; onDrop: () => void; big?: boolean }) {
  const [over, setOver] = useState(false);
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onDrop();
      }}
      className={cn(
        "transition-all",
        big
          ? "flex h-40 items-center justify-center border-2 border-dashed border-gold/30 text-sm text-muted-foreground"
          : active
            ? "h-3"
            : "h-0",
        over && "bg-gold/40",
      )}
    >
      {big && "Drop blocks here"}
    </div>
  );
}
