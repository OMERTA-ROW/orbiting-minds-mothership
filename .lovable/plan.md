# OMNI health check HTTP 403: where it comes from (read-only)

## Confirmed
- **The live site runs the new code.** At 06:43:08 UTC (request `a61fa2e569f844d5`) the live server logged `omni-workspace link refused {stage: response, status: 403, contentType: html, declaredLength: null}`.
- **The address is correct.** The configured `OMNI_SANDBOX_ORIGIN` is exactly `https://omni-sandbox.evoomni.tech`; I compared it without printing it. The request goes to `/api/public/omni/workspace` on that address, and redirects are refused.
- **All required settings are present** (lengths only): CF client ID 39 characters, ending in `.access`; CF client secret 54; OMNI client ID 15; HMAC secret 64. `OMNI_SANDBOX_ENABLED` is absent, so it counts as off.
- **The 403 comes from Cloudflare Access, not from OMNI.** I sent a request with no credentials to the same address. It returned `HTTP 403`, `text/html`, `server: cloudflare`, `cf-access-domain: omni-sandbox.evoomni.tech`, `cf-access-aud: ce0c0345…bc79`, with no redirect to a sign-in page. Your live check got the same status and content type. OMNI itself would answer with signed JSON, so the request was stopped before it reached the OMNI service. The signature and HMAC were never checked.
- **Key finding:** the sandbox's Cloudflare service-token ID is **the same token** as `CF_ACCESS_CLIENT_ID`, the one used for the Forgejo gateway `git-api.evoomni.tech`. I compared the two values without showing either. A service token only works on an Access application whose policy includes it.

## Most likely cause (not confirmed)
The Access application for `omni-sandbox.evoomni.tech` (AUD `ce0c0345…bc79`) has no **Service Auth** policy that includes this service token. Other possibilities: the policy action is "Allow" with identity rules instead of "Service Auth", or the token's secret was rotated and the saved sandbox secret is out of date.

## Not checked
- The Cloudflare dashboard, meaning the Access app policies and token list. I have no access to it.
- A request carrying only the Access token (no signature). I didn't send one, because that would mean using credentials without your approval.
- The body of the 403 page. I never read it.

## One smallest next action (owner, in Cloudflare)
Open Zero Trust → Access → Applications → `omni-sandbox.evoomni.tech`. Add or confirm a policy with **Action: Service Auth** whose Include rule is **Service Token = the token used for git-api** (the same token as `OMNI_SANDBOX_CF_ACCESS_CLIENT_ID`). If you'd rather give the sandbox its own token, create a new one, add it to that policy, and update the two `OMNI_SANDBOX_CF_ACCESS_*` secrets. Then click "Check health connectivity" once. The result will show which layer answers:
- **Signed JSON:** Access passed, and the HMAC check runs next.
- **403 html again:** the policy still doesn't include the token.

Cloudflare Access stays on, and the 32 KB limit, HMAC, nonce, passkeys, Emergency Stop and the disabled sandbox and autonomy are all unchanged. This investigation changes no code or settings.
