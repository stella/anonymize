// Puts the PDF reader and its OCR models into the `reader` folder, which is
// published with this package and never committed. Commands:
//
//   models              download the models named in models.json
//   program <path>      add the program built for this system
//   collect <folder>    add the programs from <folder>/pdf-reader-<system>
//   check               fail unless the folder is complete
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import models from "../models.json" with { type: "json" };

const READER = fileURLToPath(new URL("../reader/", import.meta.url));
const PROGRAM = "stella-anonymize-pdf-reader";
const CHECKSUM = "SHA256";
const DOWNLOAD_ATTEMPTS = 3;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const MEBIBYTE = 1024 * 1024;
const MAX_READER_BYTES = 110 * MEBIBYTE;

/**
 * How the program of each system starts. Must match PDF_READER_SYSTEMS.
 * @type {Readonly<Record<string, (program: Buffer) => boolean>>}
 */
const SYSTEMS = {
  "darwin-arm64": (program) => isMachO(program, 0x01_00_00_0c),
  "darwin-x64": (program) => isMachO(program, 0x01_00_00_07),
  "linux-arm64": (program) => isElf(program, 183),
  "linux-x64": (program) => isElf(program, 62),
  "win32-x64": (program) =>
    program.toString("latin1", 0, 2) === "MZ" &&
    program.readUInt16LE(program.readUInt32LE(0x3c) + 4) === 0x86_64,
};

/**
 * @param {Buffer} program
 * @param {number} machine
 */
const isMachO = (program, machine) =>
  program.readUInt32LE(0) === 0xfe_ed_fa_cf &&
  program.readUInt32LE(4) === machine;

/**
 * @param {Buffer} program
 * @param {number} machine
 */
const isElf = (program, machine) =>
  program.toString("latin1", 0, 4) === "\u007fELF" &&
  program.readUInt16LE(18) === machine;

/** A symbol table has the name of the program's crate after its length. */
const SYMBOL = `${PROGRAM.length}${PROGRAM.replaceAll("-", "_")}`;

/** @param {Uint8Array} bytes */
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** @param {string} system */
const programName = (system) =>
  system.startsWith("win32-") ? `${PROGRAM}.exe` : PROGRAM;

/** @param {string} url */
const download = async (url) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HTTP status ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === DOWNLOAD_ATTEMPTS) {
        throw new Error(`${url} could not be downloaded`, { cause: error });
      }
    }
  }
};

const addModels = async () => {
  for (const { name, path, sha256: expected } of models.files) {
    const target = join(READER, "models", path);
    if (existsSync(target) && sha256(readFileSync(target)) === expected) {
      continue;
    }
    const bytes = await download(`${models.source}/${expected}/${name}`);
    if (sha256(bytes) !== expected) {
      throw new Error(`${name} does not have the expected SHA-256`);
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
};

/**
 * @param {string} system
 * @param {string} path
 */
const addProgram = (system, path) => {
  const program = readFileSync(path);
  if (SYSTEMS[system]?.(program) !== true) {
    throw new Error(`${path} is no program for ${system}`);
  }
  if (program.includes(SYMBOL)) throw new Error(`${path} is not stripped`);
  const directory = join(READER, system);
  const target = join(directory, programName(system));
  mkdirSync(directory, { recursive: true });
  copyFileSync(path, target);
  // Artifact stores do not keep it, and npm packs what it finds.
  chmodSync(target, 0o755);
  writeFileSync(join(directory, CHECKSUM), `${sha256(program)}\n`);
};

/** @param {string} folder */
const collectPrograms = (folder) => {
  for (const system of Object.keys(SYSTEMS)) {
    const directory = join(folder, `pdf-reader-${system}`);
    const path = join(directory, programName(system));
    const expected = readFileSync(join(directory, CHECKSUM), "utf8").trim();
    if (sha256(readFileSync(path)) !== expected) {
      throw new Error(`${path} was changed after it was built`);
    }
    addProgram(system, path);
  }
};

const check = () => {
  const expected = new Map(
    models.files.map(({ path, sha256: hash }) => [`models/${path}`, hash]),
  );
  for (const system of Object.keys(SYSTEMS)) {
    const checksum = join(READER, system, CHECKSUM);
    if (!existsSync(checksum)) throw new Error(`no program for ${system}`);
    const hash = readFileSync(checksum, "utf8").trim();
    expected.set(`${system}/${programName(system)}`, hash);
    expected.set(`${system}/${CHECKSUM}`, sha256(readFileSync(checksum)));
  }
  let bytes = 0;
  for (const entry of readdirSync(READER, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (entry.isDirectory()) continue;
    const file = join(entry.parentPath, entry.name);
    const path = file.slice(READER.length).replaceAll("\\", "/");
    const contents = readFileSync(file);
    if (sha256(contents) !== expected.get(path)) {
      throw new Error(`${path} is not one of the expected files`);
    }
    expected.delete(path);
    bytes += contents.byteLength;
  }
  if (expected.size > 0) {
    throw new Error(`missing: ${[...expected.keys()].join(", ")}`);
  }
  if (bytes > MAX_READER_BYTES) {
    throw new Error(
      `the reader folder has ${bytes} bytes, more than ${MAX_READER_BYTES}`,
    );
  }
  console.log(`The reader folder is complete: ${bytes} bytes.`);
};

const [command, argument] = process.argv.slice(2);
if (command === "models" && argument === undefined) await addModels();
else if (command === "program" && argument !== undefined) {
  addProgram(`${process.platform}-${process.arch}`, argument);
} else if (command === "collect" && argument !== undefined) {
  collectPrograms(argument);
} else if (command === "check" && argument === undefined) check();
else {
  console.error(
    `Usage: ${basename(fileURLToPath(import.meta.url))} models | program <path> | collect <folder> | check`,
  );
  process.exit(2);
}
