import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { isJsonObject, parseJsonValue } from "./json-values.mjs";

const mode = process.argv[2];
const packs = parseJsonValue(readFileSync(0, "utf8"));
assert.ok(
  Array.isArray(packs) && packs.length === 1,
  "Expected one npm package",
);
const [pack] = packs;
assert.ok(isJsonObject(pack));
const filename = pack["filename"];
assert.ok(typeof filename === "string" && /^[\w.-]+\.tgz$/u.test(filename));

if (mode === "native") {
  const files = pack["files"];
  assert.ok(Array.isArray(files));
  const paths = new Set(
    files.map((file) => {
      assert.ok(isJsonObject(file));
      return file["path"];
    }),
  );
  for (const required of ["index.cjs", "stella_anonymize_napi.node"]) {
    assert.ok(paths.has(required), `${filename} is missing ${required}`);
  }
} else if (mode === "data") {
  assert.equal(pack["name"], "@stll/anonymize-data");
  assert.ok(process.env["EXPECTED_VERSION"]);
  assert.equal(pack["version"], process.env["EXPECTED_VERSION"]);
} else {
  assert.equal(mode, "runtime");
}

process.stdout.write(filename);
