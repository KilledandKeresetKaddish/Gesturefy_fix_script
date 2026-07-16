import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

async function readJSON (relativePath) {
  return JSON.parse(await readFile(new URL(relativePath, import.meta.url), "utf8"));
}

test("release versions, documented artifact names, and bundle hash stay synchronized", async () => {
  const [packageJSON, packageLock, manifest, buildDocument, bundle] = await Promise.all([
    readJSON("../package.json"),
    readJSON("../package-lock.json"),
    readJSON("../src/manifest.json"),
    readFile(new URL("../BUILD.md", import.meta.url), "utf8"),
    readFile(new URL("../src/core/bundle/content.bundle.js", import.meta.url))
  ]);

  assert.equal(packageJSON.version, manifest.version);
  assert.equal(packageLock.version, manifest.version);
  assert.equal(packageLock.packages[""].version, manifest.version);
  assert.equal(manifest.manifest_version, 2);
  assert.equal(manifest.browser_specific_settings.gecko.strict_min_version, "148.0");

  const artifactName = `gesturefy_fix_script-${manifest.version}.zip`;
  assert.match(buildDocument, new RegExp(artifactName.replaceAll(".", "\\.")));
  assert.doesNotMatch(buildDocument, /gesturefy_fix_script-3\.2\.20\.zip/);

  const bundleHash = createHash("sha256").update(bundle).digest("hex");
  const documentedHashes = [...buildDocument.matchAll(/\b[a-f0-9]{64}\b/g)]
    .map(([hash]) => hash);
  assert.deepEqual(documentedHashes, [bundleHash, bundleHash]);
});
