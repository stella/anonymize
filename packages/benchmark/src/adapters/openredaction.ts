import type { OpenRedaction as OpenRedactionDetector } from "@openredaction/core";

import manifest from "../../package.json" with { type: "json" };
import type { GroundTruthDocument } from "../ground-truth";
import {
  type Adapter,
  type NativePrediction,
  totalUtf16CodeUnits,
} from "./types";

export const OPENREDACTION_VERSION =
  manifest.dependencies["@openredaction/core"];

/** Keep context rules but exclude local learning state and optional NLP peers. */
export const createStatelessOpenRedaction = (
  Detector: typeof OpenRedactionDetector,
) =>
  new Detector({
    profile: "standard",
    features: { learning: false, ner: false },
  });

const detectDocument = async (
  detector: OpenRedactionDetector,
  { text }: GroundTruthDocument,
): Promise<NativePrediction[]> => {
  const { detections } = await detector.detect(text);
  return detections.map(({ position: [start, end], type, value }) => {
    if (
      !Number.isInteger(start) ||
      start < 0 ||
      !Number.isInteger(end) ||
      end <= start ||
      end > text.length ||
      text.slice(start, end) !== value
    ) {
      throw new Error("openredaction returned an invalid entity span");
    }
    return { start, end, label: type, text: value };
  });
};

export const createOpenRedactionAdapter = (): Adapter => ({
  name: "openredaction",
  version: OPENREDACTION_VERSION,
  run: async (docs: readonly GroundTruthDocument[]) => {
    const initStart = performance.now();
    const { OpenRedaction } = await import("@openredaction/core");
    const detector = createStatelessOpenRedaction(OpenRedaction);
    const patternCount = detector.getPatterns().length;
    const initSeconds = (performance.now() - initStart) / 1000;

    const predictions = new Map<string, readonly NativePrediction[]>();
    const coldStart = performance.now();
    for (const doc of docs) {
      predictions.set(doc.id, await detectDocument(detector, doc));
    }
    const coldSeconds = (performance.now() - coldStart) / 1000;

    const warmStart = performance.now();
    for (const doc of docs) {
      const warmPredictions = await detectDocument(detector, doc);
      if (
        JSON.stringify(warmPredictions) !==
        JSON.stringify(predictions.get(doc.id))
      ) {
        throw new Error("openredaction returned non-deterministic predictions");
      }
    }
    const warmSeconds = (performance.now() - warmStart) / 1000;

    return {
      status: "ok",
      predictions,
      timing: {
        initSeconds,
        coldSeconds,
        warmSeconds,
        totalChars: totalUtf16CodeUnits(docs),
      },
      notes: `${patternCount} built-in regex patterns; stateless local configuration; learning and NER disabled`,
    };
  },
});
