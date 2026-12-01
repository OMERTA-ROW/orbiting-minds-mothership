// stage-release.sh never creates release directories 0700: no `mktemp -d`, explicit 0755 on every
// `install -d`, modes forced and verified before publishing. The real --apply run under a hostile
// umask (077) is exercised on a disposable host by the workspace-step2-gate CI job.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const SCRIPT = "scripts/omni-sandbox/stage-release.sh";
const source = fs.readFileSync(SCRIPT, "utf8");
const code = source
  .split("\n")
  .filter((line) => !line.trimStart().startsWith("#"))
  .join("\n");

test("release directories are created with an explicit 0755 mode, never mktemp -d", () => {
  assert.doesNotMatch(code, /mktemp/, "no mktemp at all, so no 0700 default directory");
  assert.match(code, /^DIR_MODE=0755$/m);
  assert.match(code, /^FILE_MODE=0644$/m);
  const installs = code.match(/^\s*install -d .*$/gm) ?? [];
  assert.ok(installs.length >= 3, "releases root, staging dir and env dir are installed");
  for (const line of installs) assert.match(line, /-o root -g root -m "\$DIR_MODE"/, line);
  assert.doesNotMatch(code, /^\s*mkdir /m, "no mkdir that would inherit the umask");
  // Modes are forced after extraction and verified before the release is published.
  assert.match(code, /find "\$STAGING" -type d -exec chmod "\$DIR_MODE" \{\} \+/);
  assert.match(code, /find "\$STAGING" -type f -exec chmod "\$FILE_MODE" \{\} \+/);
  assert.match(code, /-type d ! -perm "\$DIR_MODE"/);
  assert.match(code, /-type f ! -perm "\$FILE_MODE"/);
  assert.ok(
    code.indexOf('! -perm "$DIR_MODE"') < code.indexOf('mv -T -- "$STAGING" "$RELEASE"'),
    "verification precedes publication",
  );
  // Immutable releases, atomic link swap, staging host and root only.
  assert.match(code, /releases are immutable/);
  assert.match(code, /mv -Tf -- "\$link_tmp" "\$CURRENT"/);
  assert.match(code, /\[\[ "\$\(hostname\)" == Omni-Staging \]\]/);
  assert.match(code, /\[\[ "\$EUID" -eq 0 \]\]/);
  // The reviewed-release pin stays an owner step.
  assert.doesNotMatch(code, /OMNI_AUTONOMY_REVIEWED_RELEASE=.*>/);
});

test("the dry run validates the SHA and checkout and changes nothing", () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "omni-stage-release-"));
  try {
    const git = (...args) =>
      execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
    git("init", "-q");
    git("config", "user.email", "ci@example.invalid");
    git("config", "user.name", "CI");
    fs.mkdirSync(path.join(repo, "scripts/omni-sandbox"), { recursive: true });
    fs.mkdirSync(path.join(repo, "services/omni-sandbox"), { recursive: true });
    fs.copyFileSync(SCRIPT, path.join(repo, SCRIPT));
    fs.chmodSync(path.join(repo, SCRIPT), 0o755);
    fs.writeFileSync(path.join(repo, "services/omni-sandbox/host-service.mjs"), "\n");
    git("add", ".");
    git("commit", "-q", "-m", "fixture");
    const sha = git("rev-parse", "HEAD");
    const run = (...args) =>
      spawnSync(path.join(repo, SCRIPT), args, { encoding: "utf8", env: { ...process.env } });

    const plan = run(sha);
    assert.equal(plan.status, 0, plan.stderr);
    assert.match(plan.stdout, /no changes will be made/);
    assert.match(plan.stdout, /PLAN: install -d -o root -g root -m 0755 \/opt\/omni-releases$/m);
    assert.match(plan.stdout, /force every directory to 0755 and every file to 0644/);

    assert.equal(run(sha.slice(0, 12)).status, 2, "short SHA refused");
    assert.equal(run("not-a-sha").status, 2);
    assert.equal(run(sha, "--force").status, 2);
    const mismatch = run("f".repeat(40));
    assert.equal(mismatch.status, 1);
    assert.match(mismatch.stderr, /the checkout is at/);

    fs.writeFileSync(path.join(repo, "services/omni-sandbox/host-service.mjs"), "dirty\n");
    const dirty = run(sha);
    assert.equal(dirty.status, 1);
    assert.match(dirty.stderr, /uncommitted changes/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test(
  "--apply is refused away from Omni-Staging",
  { skip: os.hostname() === "Omni-Staging" },
  () => {
    const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], {
      encoding: "utf8",
    });
    const result = spawnSync(SCRIPT, [sha, "--apply"], { encoding: "utf8" });
    assert.notEqual(result.status, 0);
    if (!status.trim()) assert.match(result.stderr, /only permitted host is Omni-Staging/);
  },
);
