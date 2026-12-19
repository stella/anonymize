import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const workflow = readFileSync(
  new URL("../workflows/release.yml", import.meta.url),
  "utf8",
);
/**
 * @param {string} left
 * @param {string} right
 */
const byName = (left, right) => left.localeCompare(right);
const forbiddenFinalizerConfiguration =
  /CHANGELOG_APP|update-changelog|(?:pull-requests|"pull-requests"|'pull-requests')\s*:/;

/** @param {string} source */
const parseJobs = (source) => {
  const marker = source.match(/^jobs:\n/m);
  assert.ok(marker, "release workflow has no jobs section");
  const jobsSource = source.slice(marker.index + marker[0].length);
  const matches = [...jobsSource.matchAll(/^  ([A-Za-z_][A-Za-z0-9_-]*):\n/gm)];
  return Object.fromEntries(
    matches.map((match, index) => [
      match[1],
      jobsSource.slice(
        match.index,
        matches.at(index + 1)?.index ?? jobsSource.length,
      ),
    ]),
  );
};

const jobs = parseJobs(workflow);

void test("release packages stream inventories larger than a command argument", () => {
  const pack = {
    name: "@stll/anonymize-data",
    version: "1.0.0",
    filename: "stll-anonymize-data-1.0.0.tgz",
    files: [
      { path: "index.cjs" },
      { path: "stella_anonymize_napi.node" },
      ...Array.from({ length: 6000 }, (_, i) => ({
        path: `dictionary/file-${i}.json`,
      })),
    ],
  };
  const input = JSON.stringify([pack]);
  assert.ok(input.length > 131072);
  for (const mode of ["native", "runtime", "data"]) {
    const job = jobs[`pack-${mode}`];
    assert.ok(typeof job === "string");
    const command = job.match(
      /npm pack --json [^|\n]+\| bun "\$GITHUB_WORKSPACE\/(\.github\/tools\/[\w-]+\.mjs)" (\w+)/u,
    );
    assert.ok(command !== null);
    assert.equal(command[2], mode);
    const script = fileURLToPath(
      new URL(`../../${command[1]}`, import.meta.url),
    );
    /** @param {string} source */
    const run = (source) =>
      spawnSync("bun", [script, mode], {
        encoding: "utf8",
        env: { ...process.env, EXPECTED_VERSION: pack.version },
        input: source,
        timeout: 10000,
      });
    const result = run(input);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, pack.filename);
    const invalid = [{ ...pack, version: "2.0.0", files: [] }];
    if (mode === "runtime") invalid.push(pack);
    const rejected = run(JSON.stringify(invalid));
    assert.equal(rejected.status, 1);
    assert.equal(rejected.stdout, "");
  }
});

void test("PyPI publishing uses the release-policy runner", () => {
  assert.match(jobs["publish-pypi"], /^    runs-on: ubuntu-latest$/m);
});

/** @param {string} source */
const finalizerPackageFiles = (source) => {
  const block = source.match(/^      package-files: \|\n((?:        .+\n)+)/m);
  assert.ok(block, "finalizer package-files input is missing");
  return block[1]
    .trim()
    .split("\n")
    .map((line) => line.trim());
};

void test("finalizer package manifests equal the fixed release group and pack matrices", () => {
  const packageFiles = finalizerPackageFiles(jobs["github-release"]);
  const configuredPackages = JSON.parse(
    readFileSync(
      new URL("../../.changeset/config.json", import.meta.url),
      "utf8",
    ),
  ).fixed.at(0);
  const finalizedPackages = packageFiles.map(
    (packageFile) =>
      JSON.parse(
        readFileSync(new URL(`../../${packageFile}`, import.meta.url), "utf8"),
      ).name,
  );
  assert.deepEqual(
    finalizedPackages.toSorted(byName),
    configuredPackages.toSorted(byName),
  );

  const packedDirectories = [
    ...jobs["pack-native"].matchAll(/^          - package: (packages\/.+)$/gm),
    ...jobs["pack-runtime"].matchAll(/^          - (packages\/.+)$/gm),
  ].map((match) => match[1]);
  assert.deepEqual(
    packedDirectories
      .map((directory) => `${directory}/package.json`)
      .toSorted(byName),
    packageFiles.toSorted(byName),
  );
});

void test("caller binds finalization and data publishing to its exact artifacts", () => {
  assert.match(
    jobs["github-release"],
    /^      artifact-pattern: npm-tarball-\*$/m,
  );
  assert.match(jobs["github-release"], /^      publish-to-npm: true$/m);
  assert.doesNotMatch(jobs["github-release"], forbiddenFinalizerConfiguration);
  assert.match(
    jobs["publish-data"],
    /^      artifact-name: data-package-stll-anonymize-data$/m,
  );
  assert.match(
    jobs["publish-data"],
    /^      package-name: "@stll\/anonymize-data"$/m,
  );
  assert.match(
    jobs["publish-data"],
    /^      version: \$\{\{ needs\.pack-data\.outputs\.version \}\}$/m,
  );
  assert.match(
    jobs["publish-data"],
    /^      dist-tag: \$\{\{ needs\.pack-data\.outputs\.dist_tag \}\}$/m,
  );
});

void test("finalizer privilege guard recognizes quoted YAML keys", () => {
  assert.match(
    '      "pull-requests" : write',
    forbiddenFinalizerConfiguration,
  );
});

void test("manual publishing fails closed outside main", () => {
  assert.match(jobs.verify, /github\.ref != 'refs\/heads\/main'/);
  assert.match(jobs.verify, /inputs\.publish_to_npm/);
});

void test("the release reconciler checks the packages the release publishes", () => {
  const reconcile = readFileSync(
    new URL("../workflows/npm-release-reconcile.yml", import.meta.url),
    "utf8",
  );
  /** @param {string} source */
  const packageFiles = (source) =>
    [...source.matchAll(/package-files: \|\n((?: {8}\S.*\n)+)/gu)].map(
      (match) => match[1],
    );
  const [reconciled, ...extra] = packageFiles(reconcile);
  assert.ok(reconciled, "reconciler package-files input is missing");
  assert.deepEqual(extra, []);
  // The finalizer is the only release job that lists package manifests.
  assert.deepEqual(packageFiles(workflow), [reconciled]);
  const pin = reconcile.match(
    /uses: stella\/\.github\/\.github\/workflows\/npm-release-reconcile\.yml@([0-9a-f]{40})\n/u,
  )?.[1];
  const finalizerPin = jobs["github-release"].match(
    /uses: stella\/\.github\/\.github\/workflows\/npm-version-finalize\.yml@([0-9a-f]{40})\n/u,
  )?.[1];
  assert.ok(pin, "reconciler shared workflow pin is missing");
  assert.equal(pin, finalizerPin);
  /** @param {string} source */
  const releaseAppSecrets = (source) =>
    [
      ...source.matchAll(
        /^ {6}(RELEASE_APP_(?:ID|PRIVATE_KEY)): (\$\{\{ secrets\.[A-Z0-9_]+ \}\})$/gmu,
      ),
    ].map((match) => `${match[1]}=${match[2]}`);
  assert.equal(releaseAppSecrets(reconcile).length, 2);
  assert.deepEqual(
    releaseAppSecrets(reconcile),
    releaseAppSecrets(jobs["github-release"]),
  );
});
