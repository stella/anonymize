import { createZipArchiveSync, ZipBuffer, ZipEntry } from "node:zlib";

// Some extraction fixtures deliberately use paths that Bun.Archive normalizes.
export const zipFixture = (files: Record<string, Uint8Array>) => {
  const entries = Object.entries(files).map(([name, data]) =>
    ZipEntry.createSync(name, data),
  );
  return Buffer.concat([...createZipArchiveSync(entries)]);
};

export const readFixture = (archive: Uint8Array) =>
  Object.fromEntries(
    Array.from(
      new ZipBuffer(archive),
      ([name, entry]) => [name, new Uint8Array(entry.contentSync())] as const,
    ),
  );
