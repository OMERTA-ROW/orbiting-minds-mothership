// @vitest-environment node
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig, sandboxPrivilegeDrop } from "../../services/omni-sandbox/server.mjs";
import { workerPrivilegeDrop } from "../../services/omni-sandbox/supervisor.mjs";

// Omni-Staging's omni-worker-1 is UID 993 with primary GID 979: the GID must never be derived
// from the UID.
const uid = 993;
const gid = 979;

function expectRealIdentity(argv: string[]) {
  expect(argv).toContain("--reuid=993");
  expect(argv).toContain("--regid=979");
  expect(argv).not.toContain("--regid=993");
  expect(argv.filter((arg) => arg.startsWith("--regid="))).toEqual(["--regid=979"]);
  for (const flag of [
    "--clear-groups",
    "--inh-caps=-all",
    "--ambient-caps=-all",
    "--bounding-set=-all",
    "--no-new-privs",
  ])
    expect(argv).toContain(flag);
  expect(argv.at(-1)).toBe("--");
}

describe("worker setpriv identity", () => {
  it("supervisor drops to the worker's real UID and primary GID", () => {
    const argv = workerPrivilegeDrop({ uid, gid });
    expect(argv[0]).toBe("/usr/bin/setpriv");
    expectRealIdentity(argv);
  });

  it("session sandbox drops to the worker's real UID and primary GID", () => {
    const argv = sandboxPrivilegeDrop(uid, gid);
    expect(argv[0]).toBe("setpriv");
    expectRealIdentity(argv);
  });

  it.each([
    [0, gid],
    [uid, 0],
    [-1, gid],
    [uid, -1],
    [uid, 1.5],
    [uid, Number.NaN],
    [uid, undefined],
    [uid, "979"],
  ])("refuses invalid identity uid=%s gid=%s", (badUid, badGid) => {
    expect(() => workerPrivilegeDrop({ uid: badUid as number, gid: badGid as number })).toThrow(
      /Invalid workspace worker identity/,
    );
    expect(() => sandboxPrivilegeDrop(badUid as number, badGid as number)).toThrow(
      /Invalid sandbox worker identity/,
    );
  });
});

const baseEnv = {
  OMNI_SANDBOX_CLIENT_ID: "mothership-test",
  OMNI_SANDBOX_HMAC_SECRET: "t".repeat(48),
  OMNI_SANDBOX_UID_BASE: "20000",
};
const gidRefusal = /OMNI_SANDBOX_GID_BASE must be set/;

describe("sandbox worker GID source", () => {
  it("refuses to load config without a worker GID source", () => {
    expect(() => loadConfig(baseEnv)).toThrow(gidRefusal);
  });

  it.each(["", " ", "0", "-979", "abc", "979x", "9.5", "0x3d3", "1e3", "99999999999"])(
    "refuses an invalid OMNI_SANDBOX_GID_BASE %j",
    (value) => {
      expect(() => loadConfig({ ...baseEnv, OMNI_SANDBOX_GID_BASE: value })).toThrow(gidRefusal);
    },
  );

  it.each([0, -1, 1.5, Number.NaN])("refuses an invalid account GID %s", (gidBase) => {
    expect(() => loadConfig(baseEnv, { gidBase })).toThrow(gidRefusal);
  });

  it("never derives the GID base from the UID base", () => {
    const config = loadConfig({ ...baseEnv, OMNI_SANDBOX_GID_BASE: "979" });
    expect(config.uidBase).toBe(20000);
    expect(config.gidBase).toBe(979);
  });

  it("uses an explicit account GID over the environment", () => {
    expect(
      loadConfig({ ...baseEnv, OMNI_SANDBOX_GID_BASE: "19000" }, { gidBase: 979 }).gidBase,
    ).toBe(979);
  });

  it("server.mjs refuses to start without a valid GID source", () => {
    const entry = path.resolve("services/omni-sandbox/server.mjs");
    for (const gid of [undefined, "", "0", "abc"]) {
      const result = spawnSync(process.execPath, [entry], {
        env: {
          PATH: process.env["PATH"] ?? "/usr/bin:/bin",
          ...baseEnv,
          OMNI_SANDBOX_ROOT: "/nonexistent/omni-sandbox-root",
          ...(gid === undefined ? {} : { OMNI_SANDBOX_GID_BASE: gid }),
        },
        encoding: "utf8",
        timeout: 10_000,
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/refused to start: OMNI_SANDBOX_GID_BASE must be set/);
      expect(result.stdout).not.toMatch(/listening on/);
    }
  });
});
