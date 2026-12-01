import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Square, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OmniInterfaceLink } from "@/components/OmniInterfaceLink";
import {
  deleteFusionSession,
  listFusionSessions,
  stopFusionSession,
  type DuoSessionRow,
} from "@/lib/fusion-duo.functions";
import {
  FUSION_DUO_LIMITS,
  FUSION_DUO_NAME,
  fusionReasonText,
  type FusionDuoAgent,
} from "@/lib/fusion-duo";
import { engineById } from "@/lib/omni-engines";

const nameOf = (a: string) => FUSION_DUO_NAME[a as FusionDuoAgent] ?? a;
const engineLabel = (id: string) => engineById(id)?.label ?? "Unknown engine";

/** Owner-approved Fusion sessions where Dread and Draco take turns, one owner click per reply. */
export function FusionDuo() {
  const list = useServerFn(listFusionSessions);
  const stop = useServerFn(stopFusionSession);
  const remove = useServerFn(deleteFusionSession);
  const [sessions, setSessions] = useState<DuoSessionRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await list();
      if (!r.ok) {
        setNotice(r.message);
        setSessions([]);
        return;
      }
      setSessions(r.sessions);
    } catch {
      setNotice("Sessions could not be read. Refresh and retry.");
      setSessions([]);
    }
  }, [list]);
  useEffect(() => {
    void load();
  }, [load]);
  const open = sessions?.find((s) => s.status === "open") ?? null;
  const past = sessions?.filter((s) => s.status !== "open") ?? [];

  async function stopSession(id: string) {
    setBusy("stop");
    try {
      const r = await stop({ data: { sessionId: id } });
      setNotice(r.ok ? "Session stopped. A reply in progress stops within a second." : r.message);
      await load();
    } catch {
      setNotice("Not confirmed. Refresh and retry.");
    } finally {
      setBusy(null);
    }
  }

  async function deleteSession(id: string) {
    setBusy("delete");
    try {
      const r = await remove({ data: { sessionId: id } });
      setNotice(r.ok ? "Session deleted." : r.message);
      await load();
    } catch {
      setNotice("Not confirmed. Refresh and retry.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="fusion-duo" className="space-y-4">
      <div className="space-y-1">
        <h2 id="fusion-duo" className="flex items-center gap-2 text-sm font-medium">
          <Users size={16} aria-hidden /> Fusion: Dread &amp; Draco
        </h2>
        <p role="note" className="rounded-lg border bg-card p-3 text-xs text-muted-foreground">
          Dread and Draco conversations and new sessions open in OMNI. Existing session status and
          Stop remain here. Limits: {FUSION_DUO_LIMITS.minReplies}–{FUSION_DUO_LIMITS.maxReplies}{" "}
          replies per session, up to {FUSION_DUO_LIMITS.replyChars.toLocaleString()} characters
          each, {FUSION_DUO_LIMITS.sessionsPerDay} sessions and {FUSION_DUO_LIMITS.repliesPerDay}{" "}
          replies per 24 hours, one AI request at a time. A reply runs only while the Emergency Stop
          is released and AI is approved, and stops within a second if either changes. They can't
          run anything, approve, spend or touch the Stop. Each reply is one small paid AI call.
        </p>
      </div>

      {open ? (
        <div className="space-y-3 rounded-lg border bg-card p-4 text-sm">
          <p className="font-medium">Open session</p>
          <p className="whitespace-pre-wrap break-words text-muted-foreground">{open.topic}</p>
          <p className="text-xs text-muted-foreground">
            Engines (fixed for this session): Dread · {engineLabel(open.engines.dread)}, Draco ·{" "}
            {engineLabel(open.engines.draco)}
          </p>
          <Transcript session={open} />
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <OmniInterfaceLink destination="chat" label="Open in OMNI" />
            </Button>
            <Button
              variant="destructive"
              disabled={busy === "stop"}
              onClick={() => void stopSession(open.id)}
            >
              <Square size={14} aria-hidden /> Stop session
            </Button>
          </div>
        </div>
      ) : (
        <Button asChild variant="outline">
          <OmniInterfaceLink destination="chat" label="Open in OMNI" />
        </Button>
      )}

      {notice && (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      )}

      <div className="space-y-2">
        <h3 className="text-xs uppercase tracking-wide text-muted-foreground">Past sessions</h3>
        {sessions === null && <p className="text-sm text-muted-foreground">Loading…</p>}
        {sessions !== null && past.length === 0 && (
          <p className="text-sm text-muted-foreground">No finished sessions yet.</p>
        )}
        {past.map((s) => (
          <details key={s.id} className="rounded-lg border bg-card p-3 text-sm">
            <summary className="cursor-pointer">
              {s.topic.slice(0, 80)}
              {s.topic.length > 80 ? "…" : ""} · {s.status} ·{" "}
              {new Date(s.created_at).toLocaleString()}
            </summary>
            <div className="mt-3 space-y-3">
              <Transcript session={s} />
              <Button
                size="sm"
                variant="ghost"
                disabled={busy !== null}
                onClick={() => void deleteSession(s.id)}
              >
                <Trash2 size={14} aria-hidden /> Delete session
              </Button>
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}

function Transcript({ session }: { session: DuoSessionRow }) {
  if (session.turns.length === 0)
    return <p className="text-xs text-muted-foreground">No replies yet.</p>;
  return (
    <ol className="space-y-2">
      {session.turns.map((t) => (
        <li key={t.id} className="space-y-1 rounded-md border p-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">
            {nameOf(t.agent_id)} · reply {t.turn_no} · {t.status}·{" "}
            {engineById(t.model)?.attribution ?? "Unknown engine"}
          </p>
          {t.reply ? (
            <p className="whitespace-pre-wrap break-words">{t.reply}</p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t.status === "running"
                ? "Writing…"
                : fusionReasonText(t.error_reason ?? "provider_error")}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}
