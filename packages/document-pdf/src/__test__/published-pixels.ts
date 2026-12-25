import { inflateSync } from "node:zlib";

/** The pixels of the one image in a one-page output. */
export const publishedPixels = (document: Uint8Array): Uint8Array => {
  const bytes = Buffer.from(document);
  const image = bytes.indexOf("/Subtype/Image");
  const start = bytes.indexOf("stream", image) + "stream".length;
  return inflateSync(
    bytes.subarray(bytes[start] === 13 ? start + 2 : start + 1),
  );
};
