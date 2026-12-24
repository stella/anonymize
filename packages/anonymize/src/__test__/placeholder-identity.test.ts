/**
 * Two spellings of one number share a placeholder. The rule lives in the native
 * engine and in the TypeScript operators, so for every label both have to say
 * whether its values are numbers with separators.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { ENTITY_LABELS } from "../constants";
import { loadNativeAnonymizeBinding } from "../native-node";
import { createNativePipelineFromConfig } from "../native-pipeline";
import { redactText } from "../redact";
import type { Entity } from "../types";

setDefaultTimeout(60_000);

const SPELLINGS = [
  "AB 12/2026",
  "AB 12 / 2026",
  "AB12/2026",
  "AB-12-2026",
  "ab 12/2026",
  "AB  12/2026",
  "AB 13/2026",
] as const;
const JOINT = " ; then ; ";
const TEXT = SPELLINGS.join(JOINT);

const spans: { start: number; end: number }[] = [];
for (const value of SPELLINGS) {
  const start = (spans.at(-1)?.end ?? -JOINT.length) + JOINT.length;
  spans.push({ start, end: start + value.length });
}

const pipeline = await createNativePipelineFromConfig({
  binding: loadNativeAnonymizeBinding(),
  config: {
    threshold: 0.3,
    enableTriggerPhrases: false,
    enableRegex: false,
    enableLegalForms: false,
    enableNameCorpus: false,
    enableDenyList: false,
    enableGazetteer: false,
    enableConfidenceBoost: false,
    enableCoreference: false,
    labels: [...ENTITY_LABELS],
    workspaceId: "placeholder-identity",
  },
});

const nativeText = (label: string): string =>
  pipeline.redactTextWithCallerDetections(TEXT, {
    detections: spans.map((span, index) => ({
      ...span,
      label,
      score: 1,
      providerId: "spellings",
      detectionId: `spelling-${index}`,
    })),
  }).redaction.redactedText;

const typescriptText = (label: string): string => {
  const entities = spans.map(({ start, end }): Entity => ({
    start,
    end,
    label,
    text: TEXT.slice(start, end),
    score: 1,
    source: "ner",
  }));
  return redactText(TEXT, entities).redactedText;
};

/** Whether the first six spellings, which differ in separators, are one value. */
const isOneValue = (text: string): boolean =>
  new Set(text.split(JOINT).slice(0, 6)).size === 1;

describe("placeholder identity", () => {
  test.each([...ENTITY_LABELS])(
    "%s: both engines agree whether separators matter",
    (label) => {
      expect(isOneValue(typescriptText(label))).toBe(
        isOneValue(nativeText(label)),
      );
    },
  );

  test.each([
    "case number",
    "reference number",
    "registration number",
  ] as const)("%s: the separators are a matter of spelling", (label) => {
    const key = label.toUpperCase().replace(" ", "_");

    expect(nativeText(label)).toBe(
      [1, 1, 1, 1, 1, 1, 2].map((number) => `[${key}_${number}]`).join(JOINT),
    );
  });
});
