import { describe, expect, test } from "bun:test";

import type { NativePipelineEntity } from "../native";
import type { PipelineConfig } from "../types";
import { detectNative } from "./native-detect";

const makeConfig = (language: "cs" | "sk"): PipelineConfig => ({
  language,
  threshold: 0.5,
  enableTriggerPhrases: true,
  enableRegex: false,
  enableLegalForms: false,
  enableNameCorpus: false,
  enableDenyList: false,
  enableGazetteer: false,
  enableConfidenceBoost: false,
  enableCoreference: false,
  labels: ["registration number"],
  workspaceId: `vehicle-registration-plates-${language}-test`,
});

const detect = (
  language: "cs" | "sk",
  fullText: string,
): Promise<NativePipelineEntity[]> =>
  detectNative(makeConfig(language), fullText);

describe("Czech and Slovak vehicle registration triggers", () => {
  test.each([
    ["cs", "SPZ 1AB 2345 je vozidlo", "1AB 2345"],
    ["cs", "SPZ 1AB 2345 JE vozidlo", "1AB 2345"],
    ["cs", "SPZ: 5A2 1234, barva černá", "5A2 1234"],
    ["cs", "RZ EL1 23AB v majetku", "EL1 23AB"],
    ["cs", "RZ EL1 ABCD v majetku", "EL1 ABCD"],
    ["cs", "SPZ 3SJ0753", "3SJ0753"],
    ["cs", 'SPZ "3SJ0753"', "3SJ0753"],
    ["cs", "SPZ 3sj0753", "3sj0753"],
    ["cs", "SPZ „1ab 2345“", "1ab 2345"],
    ["cs", "SPZ ABA 12-34 dne", "ABA 12-34"],
    ["cs", "SPZ ABA12-34 dne", "ABA12-34"],
    ["cs", "SPZ 001 CD 12", "001 CD 12"],
    ["cs", "registrační značka: 1AB-2345.", "1AB-2345"],
    ["sk", "EČV BA 123AB v majetku", "BA 123AB"],
    ["sk", "EČV BA 123AB 2024", "BA 123AB"],
    ["sk", "EČV: BA-123AB.", "BA-123AB"],
    ["sk", "ŠPZ BA123AB", "BA123AB"],
    ["sk", 'ŠPZ "BA123AB"', "BA123AB"],
    ["sk", "ŠPZ ba123ab", "ba123ab"],
    ["sk", "EČV «ba-123ab»", "ba-123ab"],
    ["sk", "EČV BASTELA v majetku", "BASTELA"],
    ["sk", "EČV TATRY24", "TATRY24"],
    ["sk", "EČV taTRy24", "taTRy24"],
    ["sk", "ŠPZ BA123 AB", "BA123 AB"],
    ["sk", "EČV BA STELA v majetku", "BA STELA"],
    ["sk", "evidenčné číslo vozidla KE 789 EF je platné", "KE 789 EF"],
  ] as const)("[%s] %s captures %s", async (language, text, expected) => {
    const entities = await detect(language, text);

    expect(entities).toEqual([
      expect.objectContaining({
        label: "registration number",
        text: expected,
      }),
    ]);
  });

  test.each([
    ["cs", "SPZ vozidla není uvedena"],
    ["sk", "EČV vozidla nie je uvedené"],
  ] as const)(
    "[%s] %s does not capture plain prose without digits",
    async (language, text) => {
      const entities = await detect(language, text);
      expect(entities).toEqual([]);
    },
  );
});
