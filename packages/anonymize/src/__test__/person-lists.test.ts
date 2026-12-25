/** People named one after another. */
import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { DEFAULT_ENTITY_LABELS } from "../constants";
import type { PipelineConfig } from "../types";
import { detectNative } from "./native-detect";

setDefaultTimeout(60_000);

const config = (language: string): PipelineConfig => ({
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
  language,
  workspaceId: "person-lists",
});

const LISTS = {
  cs: ["Jana Nováková", "Petr Svoboda", "Eva Dvořáková", "Tomáš Procházka"],
  sk: ["Jana Kováčová", "Peter Horváth", "Eva Nagyová", "Tomáš Kováč"],
  de: ["Anna Schneider", "Peter Schmidt", "Klaus Weber"],
  en: ["Mary Johnson", "Robert Williams", "James Anderson"],
} as const;

const uncovered = async (
  language: keyof typeof LISTS,
  text: string,
  names: readonly string[],
): Promise<string[]> => {
  const people = (await detectNative(config(language), text)).filter(
    ({ label }) => label === "person",
  );
  return names.filter((name) => {
    const at = text.indexOf(name);
    return !people.some(
      ({ start, end }) => start <= at && end >= at + name.length,
    );
  });
};

describe("a list of people", () => {
  test.each(["cs", "sk", "de", "en"] as const)(
    "loses nobody when it grows longer, in %s",
    async (language) => {
      const names = LISTS[language];
      const missed: unknown[] = [];
      for (let length = 1; length <= names.length * 3; length++) {
        const list = Array.from(
          { length },
          (_, index) => names[index % names.length],
        ).join(", ");
        const text = `(${list})`;
        const people = (await detectNative(config(language), text)).filter(
          ({ label }) => label === "person",
        );
        const covered = people.reduce(
          (total, { start, end }) => total + end - start,
          0,
        );
        // Separators between two spans may stay readable, names may not.
        if (covered < list.replaceAll(", ", "").length) {
          missed.push([length, people.map(({ text: name }) => name)]);
        }
      }

      expect(missed).toEqual([]);
    },
  );
});

describe("a name no list holds, among names that are sure", () => {
  const UNKNOWN = "Zorislav Brumlák";
  const SEPARATORS = [", ", " ml., ", "; ", ",\n", " a "] as const;

  test.each(SEPARATORS)("joined with %j", async (separator) => {
    for (const names of [
      [UNKNOWN, "Petr Svoboda", "Eva Dvořáková"],
      ["Petr Svoboda", UNKNOWN, "Eva Dvořáková"],
      ["Petr Svoboda", "Eva Dvořáková", UNKNOWN],
    ]) {
      const text = `přítomni byli ${names.join(separator)}.`;

      expect(await uncovered("cs", text, names)).toEqual([]);
    }
  });

  test("names on lines of their own stay apart", async () => {
    const names = ["Petr Svoboda", "Eva Dvořáková", "Jana Nováková"];
    const people = (
      await detectNative(config("cs"), `(${names.join(")\n(")}). Smlouva`)
    )
      .filter(({ label }) => label === "person")
      .map(({ text }) => text);

    expect(people).toEqual(names);
  });

  test("one sure name vouches for nobody", async () => {
    const text = `přítomni byli Petr Svoboda, ${UNKNOWN}.`;

    expect(await uncovered("cs", text, [UNKNOWN])).toEqual([UNKNOWN]);
  });

  test("a town in the list stays a town", async () => {
    const text = "Petr Svoboda, Eva Dvořáková, Nové Město";
    const people = (await detectNative(config("cs"), text))
      .filter(({ label }) => label === "person")
      .map(({ start, end }) => text.slice(start, end));

    expect(people.join()).not.toContain("Město");
  });
});

describe("a creative role announces a person", () => {
  test.each([
    "Režie",
    "Hudba",
    "Scéna",
    "Scéna a kostýmy",
    "Překlad",
    "Dramaturgie",
    "Autor",
    "Herecké obsazení",
  ])("%s", async (role) => {
    for (const name of ["Zorislav Brumlák", "Śliwomir Brumelski"]) {
      expect(await uncovered("cs", `${role}: ${name}\n`, [name])).toEqual([]);
    }
  });

  test.each(["Hudba: Národní Divadlo", "Překlad: Nové Město"])(
    "%s names nobody",
    async (text) => {
      const labels = (await detectNative(config("cs"), text)).map(
        ({ label }) => label,
      );

      expect(labels).not.toContain("person");
    },
  );
});
