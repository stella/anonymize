// Writes the licence texts of everything that is compiled into the PDF reader
// or shipped beside it. `--check` fails when the committed file is out of date.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { isJsonObject, parseJsonObject } from "./json-values.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const OUTPUT = join(ROOT, "packages/document-pdf/THIRD-PARTY-LICENSES.txt");
const PROGRAM = "stella-anonymize-pdf-reader";
const DARKLINE = "https://github.com/anomalyco/darkline";
const LICENSE_FILE = /licen[cs]e|copying|copyright|notice|^ofl/iu;
const NOT_A_TEXT = /\.(?:c|h|html|json|lock|ps1|py|rs|sh|toml|yaml|yml)$/iu;
const RULE = "=".repeat(78);
/** A licence that these libraries offer beside others, and that is not used. */
const NOT_CHOSEN = /gpl/iu;
/** Their own packages have no text; these of the same project name the authors. */
const SAME_PROJECT = new Map([
  ["alloc-stdlib", "alloc-no-stdlib"],
  ["objc2-foundation", "objc2"],
]);
/** Shipped beside the program, so cargo does not know them. */
const MODELS_NOTICE = "models/ocr/NOTICE.txt";
const mitText = (/** @type {string} */ holder) => `MIT License

Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

/** @typedef {{ authors: string, name: string, version: string, license: string, directory: string, source: string }} Crate */

/**
 * @param {unknown} value
 * @returns {Record<string, unknown>[]}
 */
const records = (value) => {
  if (!Array.isArray(value) || !value.every(isJsonObject)) {
    throw new TypeError("cargo metadata has an unexpected form");
  }
  return value;
};

/** @returns {Crate[]} */
const linkedCrates = () => {
  const metadata = parseJsonObject(
    execFileSync(
      "cargo",
      ["metadata", "--format-version=1", "--locked", "--all-features"],
      { cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
    ),
  );
  const packages = new Map(
    records(metadata["packages"]).map((entry) => [String(entry["id"]), entry]),
  );
  const resolved = metadata["resolve"];
  if (!isJsonObject(resolved)) throw new TypeError("cargo resolved nothing");
  const nodes = new Map(
    records(resolved["nodes"]).map((node) => [String(node["id"]), node]),
  );
  const pending = [...packages.values()]
    .filter(({ name }) => name === PROGRAM)
    .map(({ id }) => String(id));
  if (pending.length !== 1) throw new Error(`${PROGRAM} was not found`);
  const seen = new Set(pending);
  for (const id of pending) {
    for (const dependency of records(nodes.get(id)?.["deps"])) {
      const next = String(dependency["pkg"]);
      const isLinked = records(dependency["dep_kinds"]).some(
        ({ kind }) => kind === null,
      );
      if (!isLinked || seen.has(next)) continue;
      seen.add(next);
      pending.push(next);
    }
  }
  return [...seen]
    .map((id) => packages.get(id))
    .filter((entry) => entry !== undefined && entry["source"] !== null)
    .map((entry) => ({
      authors: Array.isArray(entry?.["authors"])
        ? entry["authors"].join(", ").replaceAll(/ <[^>]*>/gu, "")
        : "",
      directory: dirname(String(entry?.["manifest_path"])),
      license: String(entry?.["license"]),
      name: String(entry?.["name"]),
      source: String(entry?.["source"]),
      version: String(entry?.["version"]),
    }))
    .toSorted((left, right) =>
      `${left.name} ${left.version}` < `${right.name} ${right.version}`
        ? -1
        : 1,
    );
};

/**
 * @param {string} directory
 * @param {boolean} isRecursive
 */
const licenseFiles = (directory, isRecursive) =>
  readdirSync(directory, { recursive: isRecursive, withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        LICENSE_FILE.test(entry.name) &&
        !NOT_CHOSEN.test(entry.name) &&
        !NOT_A_TEXT.test(entry.name),
    )
    .map((entry) => join(entry.parentPath, entry.name))
    .toSorted();

/** @param {string} directory */
const repositoryRoot = (directory) => {
  let parent = directory;
  while (!existsSync(join(parent, ".cargo-ok"))) {
    if (dirname(parent) === parent) {
      throw new Error(`${directory} is in no git checkout`);
    }
    parent = dirname(parent);
  }
  return parent;
};

const crates = linkedCrates();
/** @type {Map<string, string[]>} */
const usersOfText = new Map();
/**
 * @param {string} text
 * @param {string} user
 */
const addText = (text, user) => {
  const normalized = text
    .replaceAll("\r\n", "\n")
    .replaceAll(/[ \t]+$/gmu, "")
    .trim();
  usersOfText.set(normalized, [...(usersOfText.get(normalized) ?? []), user]);
};

const filesOf = (/** @type {Crate} */ crate) => {
  const files = licenseFiles(crate.directory, true);
  return files.length > 0 || !crate.source.startsWith(`git+${DARKLINE}`)
    ? files
    : licenseFiles(repositoryRoot(crate.directory), false);
};

for (const crate of crates) {
  const label = `${crate.name} ${crate.version}`;
  const related = crates.find(
    ({ name }) => name === SAME_PROJECT.get(crate.name),
  );
  const files = filesOf(related ?? crate);
  for (const file of files) addText(readFileSync(file, "utf8"), label);
  if (files.length > 0) continue;
  const { authors } = related ?? crate;
  if (/Apache-2\.0/u.test(crate.license)) {
    addText(readFileSync(join(ROOT, "LICENSE"), "utf8"), label);
  } else if (crate.license === "MIT" && authors !== "") {
    addText(mitText(authors), label);
  } else {
    throw new Error(`${label} (${crate.license}) has no licence text`);
  }
}

const reader = crates.find(({ name }) => name === "reader-ocr");
if (reader === undefined) throw new Error("reader-ocr was not found");
addText(
  readFileSync(join(repositoryRoot(reader.directory), MODELS_NOTICE), "utf8"),
  "PP-OCRv6_small_det, PP-OCRv6_small_rec and PP-LCNet_x1_0_doc_ori (models)",
);
addText(
  readFileSync(join(ROOT, "LICENSE"), "utf8"),
  "Rust standard library, copyright The Rust Project contributors",
);

const contents = `Third-party software in the PDF reader
${RULE}

The programs and models in the reader folder of this package contain the
software and fonts below. The Foxit fonts stand in for fonts that a PDF uses
without containing them.

${crates.map(({ license, name, version }) => `${name} ${version}: ${license}`).join("\n")}
${[...usersOfText]
  .map(
    ([text, users]) =>
      `\n${RULE}\n${[...new Set(users)].join("\n")}\n${"-".repeat(78)}\n\n${text}\n`,
  )
  .join("")}`;

if (!process.argv.includes("--check")) {
  writeFileSync(OUTPUT, contents);
} else if (!existsSync(OUTPUT) || readFileSync(OUTPUT, "utf8") !== contents) {
  console.error(
    "THIRD-PARTY-LICENSES.txt is out of date; run: bun run reader:licenses",
  );
  process.exit(1);
}
