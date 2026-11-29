import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readCapped } from "./jackboy-link.server";
import type { SandboxLinkConfig } from "./omni-sandbox-config.server";
import { WORKSPACE_CONTRACT, remoteReply, type RemoteReply } from "./omni-workspace";

/**
 * Signed relay to the separate OMNI cloud sandbox service on Railway (its own
 * origin and secret, never the Jackboy host). Cloudflare Access service-token authentication,
 * platform fetch (public certificate checks), refused redirects, 5 s timeout, 32 KB reply cap,
 * and HMAC response proof are required. With execution disabled, only health checks may leave.
 * Only the server holds the link secret.
 */
export const WORKSPACE_PATH = "/api/public/omni/workspace";
export type WorkspaceAction =
  | "session.start"
  | "session.end"
  | "chat.send"
  | "command.run"
  | "events.poll"
  | "job.stop"
  | "agent.stop"
  | "step.decide"
  | "health.check"
  | "repo.checkout"
  | "pr.propose";
type Fetch = (input: string, init: RequestInit) => Promise<Response>;

const sha256 = (t: string) => createHash("sha256").update(t).digest("hex");
const hmac = (k: string, t: string) => createHmac("sha256", k).update(t).digest("hex");
const HEALTH_PROJECT_ID = "omni";

export async function workspaceRequest(
  config: SandboxLinkConfig,
  action: WorkspaceAction,
  payload: Record<string, unknown>,
  opts: { fetch?: Fetch; timeoutMs?: number } = {},
): Promise<RemoteReply> {
  if (!config.enabled && action !== "health.check")
    throw new Error("OMNI sandbox execution is disabled; only health checks are available.");
  if (action === "health.check" && config.projectId !== HEALTH_PROJECT_ID)
    throw new Error("OMNI sandbox health project is not allowed.");
  if (action === "health.check" && Object.keys(payload).length !== 0)
    throw new Error("OMNI sandbox health checks do not accept a payload.");
  const nonce = randomBytes(16).toString("hex");
  const ts = String(Math.floor(Date.now() / 1000));
  const body =
    action === "health.check"
      ? JSON.stringify({ action: "health.check", projectId: HEALTH_PROJECT_ID })
      : JSON.stringify({ ...payload, action, projectId: config.projectId });
  const message = `${WORKSPACE_CONTRACT}\nPOST\n${WORKSPACE_PATH}\n${ts}\n${nonce}\n${sha256(body)}`;
  const send: Fetch = opts.fetch ?? ((i, init) => fetch(i, init));
  let res: Response;
  try {
    res = await send(new URL(WORKSPACE_PATH, config.origin).href, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 5000),
      headers: {
        "content-type": "application/json",
        "x-omni-client": config.clientId,
        "x-omni-timestamp": ts,
        "x-omni-nonce": nonce,
        "x-omni-signature": hmac(config.secret, message),
        "CF-Access-Client-Id": config.cfAccessClientId,
        "CF-Access-Client-Secret": config.cfAccessClientSecret,
      },
      body,
    });
  } catch (e) {
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError"))
      throw new Error("OMNI did not answer in time.");
    throw new Error("Could not reach OMNI.");
  }
  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
    await res.body?.cancel().catch(() => {});
    throw new Error("OMNI link refused a redirect.");
  }
  // Classify status and content type before reading any body, so an oversized
  // Access/edge error page can't hide its status. Bodies are never echoed.
  const type = contentTypeFamily(res.headers.get("content-type"));
  const declared = res.headers.get("content-length");
  const refuse = async (message: string): Promise<never> => {
    await res.body?.cancel().catch(() => {});
    console.warn("omni-workspace link refused", {
      stage: "response",
      status: res.status,
      contentType: type,
      declaredLength: declared && /^\d+$/.test(declared) ? Number(declared) : null,
    });
    throw new Error(message);
  };
  if (res.status === 401 || res.status === 403)
    await refuse(
      `OMNI link refused (HTTP ${res.status}, ${type}): Cloudflare Access or signature was rejected.`,
    );
  if (res.status === 404) await refuse(`OMNI has no workspace endpoint yet (HTTP 404, ${type}).`);
  if (res.status !== 200 && res.status !== 202 && res.status !== 409)
    await refuse(`OMNI error (HTTP ${res.status}, ${type}).`);
  if (type !== "json") await refuse(`OMNI reply is not JSON (HTTP ${res.status}, ${type}).`);
  const text = await readCapped(res, "OMNI sandbox");
  const expected = hmac(
    config.secret,
    `${WORKSPACE_CONTRACT}\nresponse\n${nonce}\n${res.status}\n${text}`,
  );
  const got = Buffer.from(res.headers.get("x-omni-proof") || "", "utf8");
  const want = Buffer.from(expected, "utf8");
  if (got.length !== want.length || !timingSafeEqual(got, want))
    throw new Error("OMNI reply proof is invalid.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("OMNI reply is not valid.");
  }
  const reply = remoteReply.safeParse(parsed);
  if (!reply.success || reply.data.requestNonce !== nonce)
    throw new Error("OMNI reply is not valid.");
  // 409 is a signed refusal: its reason is shown, nothing ran.
  if (res.status === 409)
    throw new Error(
      `OMNI refused: ${(reply.data.error ?? "no reason given").replace(/[^\x20-\x7E]/g, " ")}`,
    );
  return reply.data;
}

/** Coarse content-type family only; never the raw header. */
export function contentTypeFamily(
  header: string | null,
): "json" | "html" | "text" | "none" | "other" {
  const t = (header ?? "").split(";")[0]!.trim().toLowerCase();
  if (!t) return "none";
  if (t === "application/json" || t.endsWith("+json")) return "json";
  if (t === "text/html") return "html";
  if (t.startsWith("text/")) return "text";
  return "other";
}
