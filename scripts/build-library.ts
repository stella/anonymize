import { rm } from "node:fs/promises";

const [profile, ...entrypoints] = Bun.argv.slice(2);
if (
  !entrypoints.length ||
  (profile !== "library" &&
    profile !== "native" &&
    profile !== "browser" &&
    profile !== "cli")
) {
  throw new Error(
    "Expected a library build profile and at least one entry point",
  );
}

const outdir = profile === "browser" ? "wasm/dist" : "dist";
// Lint may run over a completed build. Retain the separately assembled WASM assets.
if (process.env["STLL_PREPARE_LINT"] !== "1") {
  await rm(outdir, { recursive: true, force: true });
}

const build = await Bun.build({
  entrypoints,
  outdir,
  naming: { entry: "[name].mjs", chunk: "chunk-[hash].mjs" },
  packages: "external",
  target: profile === "browser" ? "browser" : "node",
  dts: profile !== "cli",
  sourcemap: "linked",
  // Shared SDK state must have one identity. Dynamic dictionary imports
  // also need separate chunks to avoid loading all countries at startup.
  splitting: entrypoints.length > 1,
  // Bun matches relative externals against the package root, not src/.
  external: profile === "native" ? ["./index.cjs", "./native-libc.mjs"] : [],
});
if (profile === "native") {
  const imports = new Set<string>();
  const scanner = new Bun.Transpiler({ loader: "js" });
  for (const artifact of build.outputs) {
    if (artifact.kind !== "entry-point" && artifact.kind !== "chunk") continue;
    for (const { path } of scanner.scanImports(await artifact.text())) {
      imports.add(path);
    }
  }
  for (const path of ["../index.cjs", "../native-libc.mjs"]) {
    if (!imports.has(path))
      throw new Error(`Missing external native loader ${path}`);
  }
}
