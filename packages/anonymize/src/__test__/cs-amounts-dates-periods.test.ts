/**
 * Amounts, dates and accounting periods with the spacing found in Czech and
 * Slovak documents: units glued to the number, a dash for the missing cents,
 * dates broken over a line.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";

import type { PipelineConfig } from "../types";
import { detectNative } from "./native-detect";

setDefaultTimeout(60_000);

const EVERY_LANGUAGE: PipelineConfig = {
  threshold: 0.3,
  enableTriggerPhrases: true,
  enableRegex: true,
  enableLegalForms: false,
  enableNameCorpus: false,
  enableDenyList: false,
  enableGazetteer: false,
  enableConfidenceBoost: false,
  enableCoreference: false,
  enableHotwordRules: false,
  labels: ["date", "monetary amount"],
  workspaceId: "cs-amounts-dates-periods",
};
const CONFIG: PipelineConfig = { ...EVERY_LANGUAGE, language: "cs" };

const found = async (text: string, label: string): Promise<string[]> =>
  (await detectNative(CONFIG, text))
    .filter((entity) => entity.label === label)
    .map(({ start, end }) => text.slice(start, end));

const NUMBERS = ["999", "9 999", "999 999", "9.999.999"] as const;
const ENDINGS = ["Kč", " Kč", ",- Kč", ",-- Kč", ", -- Kč", " ,- Kč", ",--Kč"];

describe("amounts", () => {
  test("every spelling of the missing cents belongs to the amount", async () => {
    const wrong: string[] = [];
    for (const number of NUMBERS) {
      for (const ending of ENDINGS) {
        const amount = `${number}${ending}`;
        const amounts = await found(
          `Cena činí ${amount} celkem.`,
          "monetary amount",
        );
        if (!amounts.includes(amount))
          wrong.push(`${amount} -> ${amounts.join(" | ")}`);
      }
    }

    expect(wrong).toEqual([]);
  });

  test("a magnitude that is a word elsewhere needs its language", async () => {
    const text = "$25 mil. for the film";
    const everyLanguage = await detectNative(EVERY_LANGUAGE, text);

    expect(await found(text, "monetary amount")).toEqual(["$25 mil."]);
    expect(
      everyLanguage.map(({ start, end }) => text.slice(start, end)),
    ).toEqual(["$25"]);
  });

  test("a word that only starts like a unit is no amount", async () => {
    expect(await found("model 999Kčr v katalogu", "monetary amount")).toEqual(
      [],
    );
  });
});

describe("dates", () => {
  test("any single gap may be missing, doubled or a line break", async () => {
    const gaps = ["", " ", "  ", "\n"];
    const wrong: string[] = [];
    for (const first of gaps) {
      for (const second of gaps) {
        if (first === "\n" && second === "\n") continue;
        const date = `24.${first}9.${second}2026`;
        const dates = await found(`uzavřená dne ${date} v Praze`, "date");
        if (!dates.includes(date)) wrong.push(JSON.stringify([date, dates]));
      }
    }

    expect(wrong).toEqual([]);
  });

  test("numbered clauses are no dates", async () => {
    expect(await found("viz body 4. 12. 30 a násl.", "date")).toEqual([]);
  });
});

describe("accounting periods", () => {
  test.each([
    ["behind its label", "za období 11/2025 bude", ["11/2025"]],
    ["as a range", "platí 11/2025-12/2025 dle", ["11/2025-12/2025"]],
    ["as a table cell", "Období\n01/2027\n02/2027\n", ["01/2027", "02/2027"]],
  ])("%s", async (_name, text, expected) => {
    expect(await found(text, "date")).toEqual(expected);
  });

  test.each([
    "nařízení č. 10/2011 stanoví",
    "zákon č. 12/2020 Sb.",
    "časopis 5/2026 vyšel",
  ])("a number that is no period stays: %s", async (text) => {
    expect(await found(text, "date")).toEqual([]);
  });
});
