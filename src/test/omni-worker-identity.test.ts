import { describe, expect, it } from "vitest";
import { sandboxPrivilegeDrop } from "../../services/omni-sandbox/server.mjs";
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
