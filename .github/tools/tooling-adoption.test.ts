import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { bunRules, bunTestRules, library } from "@stll/oxlint-config";
import {
  portableSafetyPluginSpecifiers,
  portableSafetyRules,
} from "@stll/oxlint-plugin";

import config from "../../oxlint.config";
import { isJsonObject, parseJsonObject } from "./json-values.mjs";

// Workspace-only export condition: programs resolve sibling packages to their
// sources, so typecheck never needs build outputs.
const sourceCondition = "@stll/anonymize-source";

const read = (path: string) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const object = (value: unknown) => {
  if (!isJsonObject(value)) throw new TypeError("Expected an object");
  return value;
};
const property = (value: unknown, name: string) => object(value)[name];

test("Bun lint reports native and plugin diagnostics together", () => {
  const result = Bun.spawnSync(
    [
      process.execPath,
      "lint",
      "--no-script",
      "-c",
      "oxlint.config.ts",
      "--format=json",
      "--stdin",
      "--stdin-filename=lint-probe.ts",
    ],
    {
      stdin: Buffer.from(`
        export const padding = " ".repeat(-1);
        export const labels = { a: 1 } satisfies Partial<Record<"a" | "b", number>>;
        export const load = (name: string) => import(name);
      `),
    },
  );
  expect(result.exitCode, result.stderr.toString()).toBe(1);
  const diagnostics = result.stdout.toString();
  expect(diagnostics).toContain("no-negative-repeat-count");
  expect(diagnostics).toContain("no-partial-record-satisfies");
  expect(diagnostics).toContain("no-dynamic-import-specifier");
});

test("uses shared library defaults and the complete portable safety pack", async () => {
  expect(config.rules).toMatchObject({ ...bunRules, ...portableSafetyRules });
  expect(config.overrides).toContainEqual({
    files: ["**/*.{test,spec}.{ts,tsx,js,jsx,mts,cts,mjs,cjs}"],
    rules: bunTestRules,
  });
  expect(config.options.reportUnusedDisableDirectives).toBe("error");
  expect(read("oxlint.config.ts")).not.toContain('"off"');
  expect(config.jsPlugins).toEqual([
    ...library().jsPlugins,
    ...portableSafetyPluginSpecifiers,
    "./oxlint.plugin.ts",
  ]);
  // Every program pins the root's exact @stll/typescript-config release.
  const sharedTypeScriptConfig: unknown = property(
    property(parseJsonObject(read("package.json")), "devDependencies"),
    "@stll/typescript-config",
  );
  expect(sharedTypeScriptConfig).toMatch(/^\d+\.\d+\.\d+$/u);
  // Select the environment of the complete program: shipped Node adapters,
  // Bun benchmark/corpus programs, and runtime-neutral dictionary data.
  const environments = new Map(
    Object.entries({
      "packages/anonymize/tsconfig.json": "node",
      "packages/benchmark/tsconfig.json": "bun",
      "packages/cli/tsconfig.json": "node",
      "packages/corpus/tsconfig.json": "bun",
      "packages/data/tsconfig.json": "library",
      "packages/document-docx/tsconfig.json": "node",
      "packages/document-pdf/tsconfig.json": "node",
      "packages/mcp/tsconfig.json": "node",
    }),
  );
  const projects = [...new Bun.Glob("packages/*/tsconfig.json").scanSync()];
  expect(projects.toSorted()).toEqual([...environments.keys()].toSorted());
  for (const path of projects) {
    const environment = environments.get(path);
    if (environment === undefined)
      throw new Error(`Unclassified program: ${path}`);
    const tsconfig = parseJsonObject(await Bun.file(path).text());
    const preset = `@stll/typescript-config/${environment}.json`;
    expect(tsconfig["extends"]).toBe(preset);
    expect(Object.keys(object(tsconfig["compilerOptions"] ?? {}))).toEqual(
      path === "packages/anonymize/tsconfig.json"
        ? ["customConditions", "lib"]
        : ["customConditions"],
    );
    expect(property(tsconfig["compilerOptions"], "customConditions")).toEqual([
      sourceCondition,
    ]);
    const manifest = parseJsonObject(
      await Bun.file(path.replace("tsconfig.json", "package.json")).text(),
    );
    expect(
      property(manifest["devDependencies"], "@stll/typescript-config"),
    ).toBe(sharedTypeScriptConfig);
    expect(
      Bun.resolveSync(preset, path.replace("tsconfig.json", "")),
    ).toContain("@stll");
  }
});

test("test and tool programs use the shared Bun environment", async () => {
  for (const path of [
    "packages/anonymize/tsconfig.test.json",
    "packages/cli/tsconfig.test.json",
    "packages/mcp/tsconfig.test.json",
    "packages/document-docx/tsconfig.test.json",
    "packages/document-pdf/tsconfig.test.json",
    "packages/data/__test__/tsconfig.json",
    "packages/data/scripts/tsconfig.json",
    "packages/anonymize/scripts/tsconfig.json",
    "packages/mcp/scripts/tsconfig.json",
    "packages/mcp/test-fixtures/tsconfig.json",
  ]) {
    const tsconfig = parseJsonObject(await Bun.file(path).text());
    expect(tsconfig["extends"]).toBe("@stll/typescript-config/bun.json");
    expect(tsconfig["compilerOptions"]).toEqual({
      customConditions: [sourceCondition],
    });
  }
});

test("every program reads workspace packages from their sources", async () => {
  const tracked = Bun.spawnSync(["git", "ls-files", "*tsconfig*.json"])
    .stdout.toString()
    .split("\n")
    .filter((path) => path !== "");
  expect(tracked.length).toBeGreaterThan(0);
  const conditions = async (path: string): Promise<unknown> => {
    const tsconfig = parseJsonObject(await Bun.file(path).text());
    const own =
      tsconfig["compilerOptions"] === undefined
        ? undefined
        : property(tsconfig["compilerOptions"], "customConditions");
    if (own !== undefined) return own;
    const parent: unknown = tsconfig["extends"];
    if (typeof parent !== "string" || !parent.startsWith(".")) return undefined;
    return conditions(join(dirname(path), parent));
  };
  for (const path of tracked)
    expect({ path, conditions: await conditions(path) }).toEqual({
      path,
      conditions: [sourceCondition],
    });
  // Workspace packages that programs import. The nested wasm package is only
  // smoke-tested from its built output, so it has no source condition.
  const manifests = [...new Bun.Glob("packages/*/package.json").scanSync()];
  for (const manifestPath of manifests) {
    const manifest = parseJsonObject(await Bun.file(manifestPath).text());
    for (const [entry, target] of Object.entries(
      object(manifest["exports"] ?? {}),
    )) {
      if (
        typeof target !== "object" ||
        target === null ||
        !("types" in target) ||
        typeof target.types !== "string" ||
        !target.types.startsWith("./dist/")
      )
        continue;
      const source = Object.hasOwn(target, sourceCondition)
        ? Reflect.get(target, sourceCondition)
        : undefined;
      expect({ manifestPath, entry, first: Object.keys(target)[0] }).toEqual({
        manifestPath,
        entry,
        first: sourceCondition,
      });
      // A package export target is `./`-relative and stays in the package.
      expect({ manifestPath, entry, source }).toEqual({
        manifestPath,
        entry,
        source: expect.stringMatching(
          /^\.\/(?!.*(?:^|\/)\.\.(?:\/|$)).+\.ts$/u,
        ),
      });
      expect(
        typeof source === "string" &&
          (await Bun.file(join(dirname(manifestPath), source)).exists()),
      ).toBe(true);
    }
  }
});

test("declares runtime-only generated cloud setup with Rust checks", () => {
  const toolchain = parseJsonObject(read("stll-toolchain.json"));
  expect(property(toolchain["cloud"], "install")).toBe(
    "bun install --frozen-lockfile",
  );
  const rust = object(Bun.TOML.parse(read("rust-toolchain.toml")));
  expect(property(rust["toolchain"], "components")).toEqual([
    "rustfmt",
    "clippy",
  ]);
  expect(property(rust["toolchain"], "targets")).toEqual([
    "wasm32-unknown-unknown",
  ]);
  const script = read(".agents/cloud-setup.sh");
  expect(script).toContain("Generated");
  expect(script).toContain(read(".node-version").trim());
  expect(script).toContain("install --frozen-lockfile");
  expect(script).not.toContain(".env.cloud");
  const settings = parseJsonObject(read(".claude/settings.json"));
  expect(property(settings["hooks"], "SessionStart")).toHaveLength(1);
});

test("fuzz and runtime lock the same external Rust engines", () => {
  // Detached fuzzing has its own lockfile. Local package versions can differ
  // on a release PR, but the engine sources under test must be identical.
  const isEngine = (name: string) =>
    name.startsWith("stella-") && name.endsWith("-core");
  const engines = (file: string) => {
    const packages = property(Bun.TOML.parse(read(file)), "package");
    if (!Array.isArray(packages))
      throw new TypeError(`Missing packages in ${file}`);
    const locked = new Map<
      string,
      { version: string; source: string; checksum: unknown }
    >();
    for (const entry of packages) {
      const { name, version, source, checksum } = object(entry);
      if (typeof name !== "string" || !isEngine(name) || source === undefined)
        continue;
      if (typeof version !== "string" || typeof source !== "string")
        throw new TypeError(`Invalid engine resolution for ${name} in ${file}`);
      expect(
        locked.has(name),
        `Multiple resolutions of ${name} in ${file}`,
      ).toBe(false);
      locked.set(name, { version, source, checksum });
    }
    return locked;
  };

  const runtime = engines("Cargo.lock");
  const fuzz = engines("fuzz/Cargo.lock");
  expect(runtime.size).toBeGreaterThan(0);
  expect(fuzz).toEqual(runtime);
  const manifest = object(
    Bun.TOML.parse(read("crates/anonymize-core/Cargo.toml")),
  );
  for (const [name, dependency] of Object.entries(
    object(manifest["dependencies"]),
  )) {
    if (!isEngine(name)) continue;
    const { git, tag, version } = object(dependency);
    if (typeof git !== "string" || typeof version !== "string")
      throw new TypeError(`Missing Git source or version for ${name}`);
    expect(tag, name).toBe(`v${version}`);
    const resolved = runtime.get(name);
    expect(resolved?.version, name).toBe(version);
    expect(resolved?.source.split("#").at(0), name).toBe(
      `git+${git}?tag=v${version}`,
    );
    expect(resolved?.source, name).toMatch(/#[a-f0-9]{40}$/u);
  }
});

test("workspaces importing Node modules declare their own Node types", () => {
  const owners = new Set<string>();
  for (const file of new Bun.Glob(
    "packages/*/{src,scripts}/**/*.{ts,mts,cts,mjs}",
  ).scanSync()) {
    if (!/\b(?:from\s*|import\s*\()\s*["']node:/u.test(read(file))) continue;
    const owner = file.split("/").slice(0, 2).join("/");
    owners.add(owner);
    const manifest = parseJsonObject(read(`${owner}/package.json`));
    expect(
      property(manifest["devDependencies"], "@types/node"),
      owner,
    ).toBeDefined();
    expect(
      Bun.resolveSync("@types/node/package.json", `${process.cwd()}/${owner}`),
    ).toContain("@types");
  }
  expect(owners.has("packages/anonymize")).toBe(true);
  expect(owners.has("packages/data")).toBe(true);
});

test("keeps third-party quarantine and exact first-party tooling exemptions", () => {
  const bunfig = object(Bun.TOML.parse(read("bunfig.toml")));
  expect(property(bunfig["install"], "minimumReleaseAge")).toBe(432_000);
  expect(property(bunfig["install"], "linker")).toBe("isolated");
  const exceptions = property(bunfig["install"], "minimumReleaseAgeExcludes");
  for (const name of [
    "@stll/oxlint-config",
    "@stll/oxlint-plugin",
    "@stll/typescript-config",
  ]) {
    expect(exceptions).toContain(name);
  }
  // Third-party exclusions are temporary: each one carries an exact UTC
  // expiry that has not passed yet.
  const expiring = new Map(
    Array.from(
      read("bunfig.toml").matchAll(
        /^\s*"(?<name>[^"@][^"*]*)"\s*,?\s*#\s*quarantine-expires:\s*(?<timestamp>\S+)\s*$/gm,
      ),
      (entry) => [
        entry.groups?.["name"] ?? "",
        entry.groups?.["timestamp"] ?? "",
      ],
    ),
  );
  const excluded: unknown = exceptions;
  if (
    !Array.isArray(excluded) ||
    !excluded.every((name: unknown): name is string => typeof name === "string")
  )
    throw new Error("Quarantine exclusions must be package names");
  for (const name of excluded) {
    expect(name.includes("*"), name).toBe(false);
    if (name.startsWith("@stll/")) {
      continue;
    }
    const expiry = expiring.get(name);
    if (expiry === undefined) throw new Error(`Missing expiry for ${name}`);
    expect(new Date(expiry).toISOString()).toBe(expiry);
    expect(Date.parse(expiry)).toBeGreaterThan(Date.now());
  }
});

test("every first-party quarantine exemption carries an exact UTC annotation", () => {
  const source = read("bunfig.toml");
  const parsed = object(Bun.TOML.parse(source));
  const entries = Array.from(
    source.matchAll(
      /^\s*"(?<name>@stll\/[^"*]+)"\s*,?\s*#\s*quarantine-excluded-since:\s*(?<timestamp>\S+)\s*$/gm,
    ),
  );
  const names = entries.map((entry) => {
    const name = entry.groups?.["name"];
    if (name === undefined) throw new Error("Missing exemption package name");
    return name;
  });
  const exclusions: unknown = property(
    parsed["install"],
    "minimumReleaseAgeExcludes",
  );
  if (
    !Array.isArray(exclusions) ||
    !exclusions.every((entry: unknown) => typeof entry === "string")
  )
    throw new Error("Quarantine exclusions must be package names");
  const compare = (left: string, right: string) => left.localeCompare(right);
  expect(names.toSorted(compare)).toEqual(
    exclusions.filter((name) => name.startsWith("@stll/")).toSorted(compare),
  );
  for (const entry of entries) {
    const timestamp = entry.groups?.["timestamp"];
    if (timestamp === undefined) throw new Error("Missing exemption timestamp");
    expect(new Date(timestamp).toISOString()).toBe(timestamp);
    expect(Date.parse(timestamp)).toBeLessThanOrEqual(Date.now());
  }
});
