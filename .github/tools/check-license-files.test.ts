import { expect, test } from "bun:test";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("the license guard checks TOML values across Cargo inheritance layouts", () => {
  const root = mkdtempSync(join(tmpdir(), "license-guard-"));
  try {
    const crate = join(root, "crates", "anonymize-py");
    mkdirSync(crate, { recursive: true });
    mkdirSync(join(root, "packages"));
    for (const file of ["LICENSE", "NOTICE"]) {
      const source = join(import.meta.dir, "../..", file);
      copyFileSync(source, join(root, file));
      copyFileSync(source, join(crate, file));
    }
    writeFileSync(join(root, "package.json"), '{"license":"Apache-2.0"}');
    writeFileSync(
      join(root, "Cargo.toml"),
      'workspace.package.license = "Apache-2.0"',
    );
    writeFileSync(
      join(crate, "pyproject.toml"),
      "[project]\nlicense = 'Apache-2.0'\nlicense-files = [\n'LICENSE',\n'NOTICE',\n]",
    );

    const check = (manifest: string) => {
      writeFileSync(join(crate, "Cargo.toml"), manifest);
      return Bun.spawnSync(
        [process.execPath, join(import.meta.dir, "check-license-files.mjs")],
        { cwd: root },
      );
    };

    for (const manifest of [
      "[package]\nlicense.workspace = true\npublish.workspace = true",
      "[package.license]\nworkspace = true\n[package.publish]\nworkspace = true",
      "[package]\nlicense = { workspace = true }\npublish = { workspace = true }",
    ]) {
      const result = check(manifest);
      expect(result.exitCode, result.stderr.toString()).toBe(0);
    }
    const invalid = check(
      '[package]\nlicense.workspace = "true"\npublish.workspace = false\n[package.metadata]\nlicense.workspace = true\npublish.workspace = true',
    );
    expect(invalid.exitCode).toBe(1);
    expect(invalid.stderr.toString()).toContain(
      "license.workspace must be true",
    );
    expect(invalid.stderr.toString()).toContain(
      "publish.workspace must be true",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
