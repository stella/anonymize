// Installs the packed packages into an empty folder, as a user does, and makes
// PDFs safe with them: check-installed.mjs <folder with the .tgz files>
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const INSTALL_TIMEOUT_MS = 300_000;
const CHECK_TIMEOUT_MS = 300_000;
const VERSION = String.raw`\d+\.\d+\.\d+(?:-[a-z]+\.\d+)?\.tgz$`;
/** @type {readonly (readonly [label: string, pattern: RegExp])[]} */
const REQUIRED = [
  ["the PDF package", new RegExp(`^stll-anonymize-pdf-${VERSION}`, "u")],
  ["the main package", new RegExp(`^stll-anonymize-${VERSION}`, "u")],
  [
    "the native package of this system",
    new RegExp(
      `^stll-anonymize-${process.platform}-${process.arch}(?:-gnu|-msvc)?-${VERSION}`,
      "u",
    ),
  ],
];
/** Otherwise it comes from the registry: it has its own releases. */
const DATA_PACKAGE = new RegExp(`^stll-anonymize-data-${VERSION}`, "u");

const folder = resolve(process.argv[2] ?? ".");
const tarballs = readdirSync(folder);
const selected = tarballs.filter((name) => DATA_PACKAGE.test(name));
for (const [label, pattern] of REQUIRED) {
  const found = tarballs.filter((name) => pattern.test(name));
  if (found.length !== 1) {
    throw new Error(`${folder} has ${found.length} tarballs of ${label}`);
  }
  selected.push(...found);
}

const directory = mkdtempSync(join(tmpdir(), "stella pdf install-"));
try {
  writeFileSync(
    join(directory, "package.json"),
    JSON.stringify({ name: "check", private: true, type: "module" }),
  );
  const isWindows = process.platform === "win32";
  execFileSync(
    isWindows ? "npm.cmd" : "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      ...selected.map((name) => {
        const path = join(folder, name);
        return isWindows ? `"${path}"` : path;
      }),
    ],
    {
      cwd: directory,
      shell: isWindows,
      stdio: "inherit",
      timeout: INSTALL_TIMEOUT_MS,
    },
  );
  for (const file of [
    "../src/__test__/made-up-pdfs.ts",
    "installed-consumer.mjs",
  ]) {
    copyFileSync(
      fileURLToPath(new URL(file, import.meta.url)),
      join(directory, file.split("/").at(-1) ?? file),
    );
  }
  const { SystemRoot, TEMP, TMP, TMPDIR } = process.env;
  execFileSync(process.execPath, ["installed-consumer.mjs"], {
    cwd: directory,
    // Without PATH no other program can be found.
    env: Object.fromEntries(
      Object.entries({ SystemRoot, TEMP, TMP, TMPDIR }).filter(
        ([, value]) => value !== undefined,
      ),
    ),
    stdio: "inherit",
    timeout: CHECK_TIMEOUT_MS,
  });
} finally {
  rmSync(directory, { force: true, recursive: true });
}
