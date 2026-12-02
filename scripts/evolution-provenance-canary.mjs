import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import { test } from "node:test";

const statementType = "https://in-toto.io/Statement/v1";
const predicateType = "https://slsa.dev/provenance/v1";
const digest = (artifact) => createHash("sha256").update(artifact).digest("hex");

function verifyCanary(artifact, bundle, trustedKey, expected) {
  assert.ok(bundle, "Missing provenance");
  assert.ok(verify(null, bundle.payload, trustedKey, bundle.signature), "Invalid signature");

  const statement = JSON.parse(bundle.payload.toString("utf8"));
  assert.equal(statement._type, statementType);
  assert.equal(statement.predicateType, predicateType);
  assert.deepEqual(statement.subject, [
    { name: expected.artifactName, digest: { sha256: digest(artifact) } },
  ]);
  assert.deepEqual(statement.predicate.buildDefinition.externalParameters, {
    repository: expected.repository,
    commit: expected.commit,
    workflow: expected.workflow,
  });
  assert.equal(statement.predicate.runDetails.builder.id, expected.builder);
  assert.equal(statement.predicate.runDetails.metadata.invocationId, expected.run);
}

test("offline provenance canary verifies trusted bytes and build identity", () => {
  const trusted = generateKeyPairSync("ed25519");
  const unrelated = generateKeyPairSync("ed25519");
  const artifact = Buffer.from("Evolution provenance canary\n");
  const expected = {
    artifactName: "canary.txt",
    repository: "https://example.invalid/evolution/provenance-canary",
    commit: "a".repeat(40),
    workflow: "offline-canary",
    builder: "https://example.invalid/evolution/canary-builder",
    run: "offline-canary-run",
  };
  const payload = Buffer.from(
    JSON.stringify({
      _type: statementType,
      subject: [{ name: expected.artifactName, digest: { sha256: digest(artifact) } }],
      predicateType,
      predicate: {
        buildDefinition: {
          buildType: "https://example.invalid/evolution/offline-canary/v1",
          externalParameters: {
            repository: expected.repository,
            commit: expected.commit,
            workflow: expected.workflow,
          },
          resolvedDependencies: [],
        },
        runDetails: {
          builder: { id: expected.builder },
          metadata: { invocationId: expected.run },
        },
      },
    }),
  );
  const bundle = { payload, signature: sign(null, payload, trusted.privateKey) };

  verifyCanary(artifact, bundle, trusted.publicKey, expected);
  const altered = Buffer.from(artifact);
  altered[0] ^= 1;
  assert.throws(() => verifyCanary(altered, bundle, trusted.publicKey, expected));
  assert.throws(() =>
    verifyCanary(artifact, bundle, trusted.publicKey, {
      ...expected,
      commit: "b".repeat(40),
    }),
  );
  assert.throws(
    () => verifyCanary(artifact, bundle, unrelated.publicKey, expected),
    /Invalid signature/,
  );
  assert.throws(
    () => verifyCanary(artifact, undefined, trusted.publicKey, expected),
    /Missing provenance/,
  );
});
