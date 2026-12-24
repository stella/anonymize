/**
 * Layouts that are read the same way in every language: units glued to their
 * number, dates broken over a line, vehicle numbers and defined short names.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { DEFAULT_ENTITY_LABELS } from "../constants";
import type { PipelineConfig } from "../types";
import { detectNative } from "./native-detect";

setDefaultTimeout(60_000);

const LANGUAGES = ["cs", "de", "en", "es", "fr", "it", "pl", "sk"] as const;

const found = async (
  language: (typeof LANGUAGES)[number],
  text: string,
  label: string,
): Promise<string[]> => {
  const config: PipelineConfig = {
    threshold: 0.3,
    enableTriggerPhrases: true,
    enableRegex: true,
    enableLegalForms: true,
    enableNameCorpus: true,
    enableDenyList: true,
    enableGazetteer: false,
    enableConfidenceBoost: false,
    enableCoreference: true,
    enableHotwordRules: false,
    labels: [...DEFAULT_ENTITY_LABELS],
    language,
    workspaceId: `shared-layouts-${language}`,
  };
  return (await detectNative(config, text))
    .filter((entity) => entity.label === label)
    .map(({ start, end }) => text.slice(start, end));
};

describe.each([...LANGUAGES])("in %s", (language) => {
  test.each([
    ["monetary amount", "50EUR"],
    ["monetary amount", "1 250EUR"],
    ["date", "24. 9.\n2026"],
    ["date", "24.\n9. 2026"],
    ["registration number", "TMBAA11A1A1234567"],
  ])("a %s written %j is whole", async (label, value) => {
    expect(await found(language, `(${value})`, label)).toEqual([value]);
  });

  test("letters behind the unit make it another word", async () => {
    expect(await found(language, "(50EURO7)", "monetary amount")).toEqual([]);
  });
});

test("Polish thousands belong to the amount", async () => {
  for (const amount of ["10 tys. PLN", "10 tys PLN"]) {
    expect(
      await found("pl", `kwota ${amount} netto`, "monetary amount"),
    ).toEqual([amount]);
  }
});

test("a Polish year heading is no country", async () => {
  expect(await found("pl", "ROK 2026", "country")).toEqual([]);
  expect(await found("en", "The ROK embassy", "country")).toEqual(["ROK"]);
});

test.each([
  ["„", "“"],
  ["“", "”"],
  ["‚", "‘"],
  ['"', '"'],
])("a German short name quoted with %s%s carries on", async (open, close) => {
  const text = `Lindenbau GmbH (nachfolgend ${open}Linde${close}). Linde liefert.`;
  const names = await found("de", text, "organization");

  expect(names.filter((name) => name === "Linde")).toHaveLength(2);
});
