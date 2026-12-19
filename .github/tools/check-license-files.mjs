import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import process from "node:process";

import { isJsonObject, parseJsonObject } from "./json-values.mjs";

const APACHE_LICENSE = "Apache-2.0";
const LEGAL_FILES = ["LICENSE", "NOTICE"];
const IGNORED_DIRECTORIES = new Set(["dist", "node_modules", "target"]);

const root = process.cwd();
const errors = [];
const rootLegalFiles = new Map(
  LEGAL_FILES.map((file) => [file, readFileSync(join(root, file), "utf8")]),
);

assertRootLicense();
assertNpmPackages();
assertPythonPackage();
assertRustPackages();

if (errors.length > 0) {
  for (const error of errors) {
    console.error(error);
  }
  process.exit(1);
}

console.log(
  "All workspace manifests use Apache-2.0 and published packages carry the canonical legal files.",
);

function assertRootLicense() {
  const packageJson = readJson(join(root, "package.json"));
  assertEqual(packageJson.license, APACHE_LICENSE, "package.json license");

  const license = rootLegalFiles.get("LICENSE") ?? "";
  if (
    !license.includes("Apache License\n                           Version 2.0")
  ) {
    errors.push("LICENSE must contain the canonical Apache License 2.0 text");
  }

  const workspace = readToml(join(root, "Cargo.toml"));
  assertEqual(
    tomlValue(workspace, "workspace", "package", "license"),
    APACHE_LICENSE,
    "Cargo.toml workspace license",
  );
}

function assertNpmPackages() {
  const manifests = findFiles(join(root, "packages"), "package.json");
  for (const manifest of manifests) {
    const packageJson = readJson(manifest);
    const directory = dirname(manifest);
    const label = relative(root, directory);
    assertEqual(packageJson.license, APACHE_LICENSE, `${label} license`);

    if (packageJson.private === true) {
      continue;
    }

    if (!Array.isArray(packageJson.files)) {
      errors.push(`${label} must define an explicit package files allowlist`);
      continue;
    }

    for (const [file, rootContents] of rootLegalFiles) {
      if (!packageJson.files.includes(file)) {
        errors.push(`${label} package files must include ${file}`);
      }
      assertFileMatchesRoot(directory, file, rootContents, label);
    }
  }
}

function assertPythonPackage() {
  const directory = join(root, "crates", "anonymize-py");
  const manifest = readToml(join(directory, "pyproject.toml"));
  assertEqual(
    tomlValue(manifest, "project", "license"),
    APACHE_LICENSE,
    "crates/anonymize-py project license",
  );
  assertEqual(
    tomlValue(manifest, "project", "license-files"),
    LEGAL_FILES,
    "crates/anonymize-py project license files",
  );
  for (const [file, rootContents] of rootLegalFiles) {
    assertFileMatchesRoot(directory, file, rootContents, "crates/anonymize-py");
  }
}

function assertRustPackages() {
  const manifests = findFiles(join(root, "crates"), "Cargo.toml");
  for (const manifest of manifests) {
    const contents = readToml(manifest);
    const label = relative(root, manifest);
    for (const field of ["license", "publish"]) {
      assertEqual(
        tomlValue(contents, "package", field, "workspace"),
        true,
        `${label} ${field}.workspace`,
      );
    }
  }
}

/**
 * @param {string} directory
 * @param {string} file
 * @param {string} rootContents
 * @param {string} label
 */
function assertFileMatchesRoot(directory, file, rootContents, label) {
  let contents;
  try {
    contents = readFileSync(join(directory, file), "utf8");
  } catch {
    errors.push(`${label} is missing ${file}`);
    return;
  }
  if (contents !== rootContents) {
    errors.push(`${label}/${file} must match the repository root ${file}`);
  }
}

function assertEqual(actual, expected, label) {
  if (!Bun.deepEquals(actual, expected, true)) {
    errors.push(`${label} must be ${JSON.stringify(expected)}`);
  }
}

/**
 * @param {string} start
 * @param {string} filename
 */
function findFiles(start, filename) {
  const matches = [];
  const pending = [start];
  while (pending.length > 0) {
    const directory = pending.pop();
    if (directory === undefined) {
      continue;
    }
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!IGNORED_DIRECTORIES.has(entry.name)) {
          pending.push(join(directory, entry.name));
        }
        continue;
      }
      if (entry.name === filename) {
        matches.push(join(directory, entry.name));
      }
    }
  }
  return matches.sort((left, right) => left.localeCompare(right));
}

/**
 * @param {string} path
 */
function readJson(path) {
  return parseJsonObject(readFileSync(path, "utf8"));
}

/** @param {string} path */
function readToml(path) {
  return Bun.TOML.parse(readFileSync(path, "utf8"));
}

/**
 * @param {unknown} value
 * @param {...string} keys
 */
function tomlValue(value, ...keys) {
  for (const key of keys) {
    if (!isJsonObject(value)) return undefined;
    value = value[key];
  }
  return value;
}
