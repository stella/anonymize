/**
 * People whose names no list holds, recognised by what stands around them,
 * and the same people again in every case form further down the document.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { DEFAULT_ENTITY_LABELS } from "../constants";
import type { PipelineConfig } from "../types";
import { detectNative } from "./native-detect";

setDefaultTimeout(60_000);

const EVERY_LANGUAGE: PipelineConfig = {
  threshold: 0.3,
  enableTriggerPhrases: true,
  enableRegex: true,
  enableLegalForms: true,
  enableNameCorpus: true,
  enableDenyList: true,
  enableGazetteer: false,
  enableConfidenceBoost: true,
  enableCoreference: true,
  enableHotwordRules: true,
  labels: [...DEFAULT_ENTITY_LABELS],
  workspaceId: "person-clues",
};

const CONFIGS = {
  cs: { ...EVERY_LANGUAGE, language: "cs" },
  sk: { ...EVERY_LANGUAGE, language: "sk" },
  de: { ...EVERY_LANGUAGE, language: "de" },
  en: { ...EVERY_LANGUAGE, language: "en" },
};

const people = async (
  language: keyof typeof CONFIGS,
  text: string,
): Promise<string[]> =>
  (await detectNative(CONFIGS[language], text))
    .filter(({ label }) => label === "person")
    .map(({ start, end }) => text.slice(start, end));

/** Invented names that no name list holds. */
const NAMES = ["Zorislav Brumlák", "Drahotín Korbeš", "Vlasta Hruštičková"];

const CS_CONTEXTS = [
  ["", ", nar. 1. 2. 1980"],
  ["", ", r. č. 900101/0007"],
  ["", ", bytem Dlouhá 12, 602 00 Brno"],
  ["Zaměstnanec: ", "\nDatum nástupu: 1. 9. 2026"],
  ["Dárce ", ", bytem Brno"],
  ["Kontaktní osobou je ", "."],
  ["Kontaktní osobou objednatele je ", ", tel. 601 234 567."],
  ["Smlouvu za objednatele podepsal ", " dne 3. 9. 2026."],
  ["Ing. ", " převzal dílo."],
  ["převzal ", ", Ph.D. osobně"],
] as const;

const SK_CONTEXTS = [
  ["", ", nar. 1. 2. 1980"],
  ["", ", bytom Dlhá 12, 811 01 Bratislava"],
  ["Zamestnanec: ", "\nDátum nástupu: 1. 9. 2026"],
  ["Kontaktnou osobou je ", "."],
  ["Ing. ", " prevzal dielo."],
] as const;

describe("a name that no list holds", () => {
  test.each([
    ["cs", CS_CONTEXTS],
    ["sk", SK_CONTEXTS],
  ] as const)("is found by its context (%s)", async (language, contexts) => {
    const missed: string[] = [];
    for (const name of NAMES) {
      for (const [before, after] of contexts) {
        const text = `${before}${name}${after}`;
        const found = await people(language, text);
        if (!found.some((person) => person.includes(name))) missed.push(text);
      }
    }

    expect(missed).toEqual([]);
  });

  test("is followed through its case forms", async () => {
    const text = [
      "Zaměstnanec: Zorislav Brumlák",
      "",
      "Bez Brumláka to nejde. Odměna náleží Brumlákovi a smlouva s Brumlákem trvá.",
    ].join("\n");

    expect(await people("cs", text)).toEqual([
      "Zorislav Brumlák",
      "Brumláka",
      "Brumlákovi",
      "Brumlákem",
    ]);
  });

  test("is not followed before it was introduced anywhere", async () => {
    expect(await people("cs", "Bez Brumláka to nejde.")).toEqual([]);
  });
});

describe("capitalised words that are no people", () => {
  test.each([
    "Smluvní Strany prohlašují, že Předmět Smlouvy znají.",
    "Kontaktní osobou je Vedoucí Oddělení.",
    "zastoupená společností Brumlák Stavby s.r.o.",
    "v ulici Zorislava Brumláka 12",
    "KUPNÍ SMLOUVA",
    "Obecná Ustanovení\n\nTato část platí.",
  ])("cs: %s", async (text) => {
    expect(await people("cs", text)).toEqual([]);
  });
});

test("a year heading is no country where the word means year", async () => {
  const countries = async (config: PipelineConfig, text: string) =>
    (await detectNative(config, text))
      .filter(({ label }) => label === "country")
      .map(({ start, end }) => text.slice(start, end));

  expect(await countries(CONFIGS.cs, "ROK 2026")).toEqual([]);
  expect(await countries(CONFIGS.sk, "ROK 2026")).toEqual([]);
  for (const config of [CONFIGS.en, EVERY_LANGUAGE]) {
    expect(await countries(config, "The ROK embassy was notified.")).toEqual([
      "ROK",
    ]);
  }
});

test("clues of one language do not act in another", async () => {
  // The Czech label and the Czech birth cue mean nothing to a German setup.
  expect(await people("de", "Kontaktní osobou je Zorislav Brumlák.")).toEqual(
    [],
  );
});
