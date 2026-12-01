import { createHash, timingSafeEqual } from "node:crypto";

const digest = (value) => createHash("sha256").update(value).digest();

export function createSnapshotHandler({ token, sql, now = Date.now }) {
  let windowStart = 0;
  let requests = 0;
  return async (request) => {
    const time = now();
    if (time < windowStart || time - windowStart >= 1000) {
      windowStart = time;
      requests = 0;
    }
    const limited = ++requests > 5;
    const authorization = request.headers.get("authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) return new Response(null, { status: 401 });
    if (!token || token.length < 32) return new Response(null, { status: 503 });
    if (!timingSafeEqual(digest(authorization.slice(7)), digest(token)))
      return new Response(null, { status: 401 });
    if (request.method !== "POST") return new Response(null, { status: 405 });

    if (limited) return new Response(null, { status: 429 });
    try {
      const snapshot = await sql.begin(async (transaction) => {
        await transaction`SET LOCAL ROLE omni_controls_reader`;
        const rows =
          await transaction`SELECT omni_controls.omni_staging_controls_snapshot() AS snapshot`;
        return rows[0].snapshot;
      });
      return Response.json(snapshot, { headers: { "cache-control": "no-store" } });
    } catch {
      return new Response(null, { status: 503, headers: { "cache-control": "no-store" } });
    }
  };
}
