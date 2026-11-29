# Diagnosis: "Jackboy response too large" on Check health connectivity

## Confirmed (from source)
- Button: `src/components/omnibridge/OmniWorkspace.tsx:457` -> passkey check -> `fns.selfTest`.
- Server: `src/lib/omni-workspace.functions.ts:301` -> `ws.relay(link, "health.check", {})` (`omni-workspace.server.ts:128`) -> `workspaceRequest` (`omni-workspace-link.server.ts:32`). It POSTs to the OMNI sandbox origin + `/api/public/omni/workspace` with HMAC, nonce and Cloudflare Access headers. It does not go to the Jackboy host, so the routing is correct.
- The message comes from the shared Jackboy helper `readCapped` (`src/lib/jackboy-link.server.ts:391-407`, 32 KB cap). It is imported at `omni-workspace-link.server.ts:2` and called at line 78. The label is wrong: the text says "Jackboy" but the large reply came from the OMNI sandbox route.
- `readCapped` runs before any status check. Any reply over 32 KB, or one whose declared length is over 32 KB, therefore hides its status: Cloudflare Access 401/403, 404, 5xx or 200. Redirects (3xx) are refused before this point, so the large reply was not a redirect.

## Hypotheses (not verified)
- Most likely: Cloudflare Access or the edge returns a large HTML page, such as a block or error page. A wrong path or a missing route is also possible. A signed JSON reply would be far below 32 KB.
- I could not see the real status, content type or length. The origin and access headers are server-side secrets, so a request without credentials would not follow the same path. No audit row stores the status, because the error happens before classification.

## Smallest safe repair
1. In `omni-workspace-link.server.ts`, read the status and content type before the body. For 401/403/404/5xx, or a reply that is not JSON, cancel the body and return a classified error. Example: "OMNI link refused (HTTP 403, text/html) — Cloudflare Access or route". Echo nothing from the body.
2. Add an optional label to `readCapped` (default "Jackboy") and pass "OMNI sandbox" here, so the error names the service that actually replied. The 32 KB cap stays the same.
3. Record only the stage, HTTP status, content-type family and declared length in the self-test failure record.
4. No change to HMAC, nonce/proof, MFA, passkey, Emergency Stop, the sandbox-disabled gate or the size limits.

## Tests (`src/lib/omni-sandbox.test.ts`)
- A 403 HTML reply over 32 KB gives "HTTP 403" and does not read the body.
- A 404 over 32 KB gives the no-endpoint error.
- A 200 over 32 KB still gives the "OMNI sandbox response too large" error.
- A 200 reply that is not JSON is refused.
- A valid signed small reply still passes, and a bad proof still fails.
- Existing Jackboy tests still expect "Jackboy response too large."

## Next owner step after repair
Click Check health connectivity again. The classified status shows whether Cloudflare Access (service token policy) or the Railway route needs fixing.
