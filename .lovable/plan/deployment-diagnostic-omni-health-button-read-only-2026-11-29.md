# Deployment diagnostic: OMNI health button (read-only)

## What I saw
- The latest saved version is the PR #50 merge (`cfa4dcc`, 04:38 UTC). The button file has **"Check health connectivity"** (OmniWorkspace.tsx line 457). The old "Run sandbox self-test" text is no longer in the code.
- The site was published at 05:14 UTC, after that merge, and no unpublished changes are waiting. So the published site should include the new button.
- evoomni.tech responds, and the Lovable address redirects to it. The domain is serving the current Lovable app.

## What I couldn't check
- The button sits on an owner-only page, so I couldn't load it on the live site without your owner sign-in.
- Railway hosts a separate deployment. Railway reporting success does not update evoomni.tech, which is served by Lovable's publish.

## Most likely cause
There's no mismatch in the code or the published version. The old label is probably coming from a browser tab or cached copy loaded before 05:14, or from a Railway address that isn't evoomni.tech.

## Next safe step
Fully reload evoomni.tech (or open it in a private window), sign in, and open the OMNI workspace. If the old label still appears, tell me the exact address in the browser bar and I'll check that specific host.
