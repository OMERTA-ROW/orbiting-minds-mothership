import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openSessionHelperAudit } from "../services/omni-sandbox/session-helper-audit.mjs";

test("helper audit persists a verified chain and excludes a second writer", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "omni-helper-audit-"));
  const log = openSessionHelperAudit({ directory });
  try {
    const first = log.append({ role: "coord", result: "accepted" });
    const second = log.append({ role: "coord", result: "completed" });
    assert.equal(first.sequence, 1);
    assert.equal(second.sequence, 2);
    assert.deepEqual(log.verify(), second);
    const entries = fs.readFileSync(path.join(directory, "audit.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
    assert.equal(entries[0].previousHash, "0".repeat(64));
    assert.equal(entries[1].previousHash, first.hash);
    assert.throws(() => openSessionHelperAudit({ directory }), /EEXIST/);
    log.close();
    const reopened = openSessionHelperAudit({ directory });
    try {
      assert.deepEqual(reopened.verify(), second);
    } finally {
      reopened.close();
    }
  } finally {
    log.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("helper audit detects changed, missing and incomplete entries while running", () => {
  for (const edit of [
    (text) => text.replace("accepted", "rejected"),
    (text) => text.slice(0, text.indexOf("\n") + 1),
    (text) => text.slice(0, -1),
  ]) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "omni-helper-audit-"));
    const log = openSessionHelperAudit({ directory });
    try {
      log.append({ result: "accepted" });
      log.append({ result: "completed" });
      const file = path.join(directory, "audit.jsonl");
      fs.writeFileSync(file, edit(fs.readFileSync(file, "utf8")));
      assert.throws(() => log.verify(), /changed|broken|incomplete/);
      assert.throws(() => log.append({ result: "other" }), /changed|broken|incomplete/);
    } finally {
      log.close();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }
});
