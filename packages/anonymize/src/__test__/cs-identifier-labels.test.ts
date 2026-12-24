/**
 * Labelled identifiers in Czech and Slovak text, over the ways a label can be
 * written: its case form, its spacing, the separator behind it and the words
 * that may stand before the value. Near misses pin what must stay untouched.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { DEFAULT_ENTITY_LABELS } from "../constants";
import type { PipelineConfig } from "../types";
import { detectNative } from "./native-detect";

setDefaultTimeout(60_000);

const config = (language: "cs" | "pl" | "sk"): PipelineConfig => ({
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
  workspaceId: `identifier-labels-${language}`,
});

const CONFIGS = { cs: config("cs"), sk: config("sk"), pl: config("pl") };

const isMasked = async (
  language: keyof typeof CONFIGS,
  text: string,
  value: string,
): Promise<boolean> => {
  const start = text.indexOf(value);
  const end = start + value.length;
  const entities = await detectNative(CONFIGS[language], text);
  return entities.some((entity) => entity.start <= start && entity.end >= end);
};

/** The sentences of a class in which the value stays readable. */
const unmasked = async (
  language: keyof typeof CONFIGS,
  labels: readonly string[],
  value: string,
  separators: readonly string[] = [" ", ": ", ":\n"],
): Promise<string[]> => {
  const missed: string[] = [];
  for (const label of labels) {
    for (const separator of separators) {
      const text = `Uvádí se ${label}${separator}${value} a dále nic.`;
      if (!(await isMasked(language, text, value))) missed.push(text);
    }
  }
  return missed;
};

const PARCEL = "1234/5";
const DATA_BOX = "ab3de5f";
const VIN = "TMBAA11A1A1234567";

const CLASSES = [
  {
    name: "birth number",
    // The check digit is wrong, so only the label can carry the value.
    value: "900101/0005",
    cs: ["r.č.", "r. č.", "r.  č.", "r.\nč.", "rodné číslo", "rodného čísla"],
    sk: ["r.č.", "r. č.", "rodné číslo", "rodného čísla"],
  },
  {
    name: "bank account",
    value: "123456789/0800",
    cs: [
      "č.ú.",
      "č. ú.",
      "číslo účtu",
      "čísla účtu",
      "č. účtu",
      "č. účtu poskytovatele",
      "ze svého účtu č.",
      "bankovní účet č.",
      "bankovního účtu číslo",
      "bankovním účtem č.",
    ],
    sk: ["č.ú.", "č. ú.", "číslo účtu", "bankový účet č.", "bankového účtu č."],
  },
  {
    name: "data box",
    value: DATA_BOX,
    cs: [
      "datová schránka",
      "datové schránky",
      "datové schránce",
      "datovou schránkou",
      "ID datové schránky",
      "ID DS",
    ],
    sk: [],
  },
  {
    name: "vehicle registration",
    value: "1Z7 1409",
    cs: [
      "SPZ",
      "RZ",
      "registrační značka",
      "registrační značky",
      "registrační značkou",
      "státní poznávací značky",
      "SPZ vozidla",
    ],
    sk: [],
  },
  {
    name: "land parcel",
    value: PARCEL,
    cs: [
      "parc.č.",
      "parc. č.",
      "p. č.",
      "parcela č.",
      "parcela číslo",
      "parcely číslo",
      "parcelou č.",
    ],
    sk: ["parc.č.", "parc. č.", "parcela č.", "parcely č."],
  },
  {
    name: "ownership sheet",
    value: "8164",
    cs: ["LV č.", "LV číslo", "listu vlastnictví č.", "listem vlastnictví č."],
    sk: ["LV č.", "liste vlastníctva č."],
  },
  {
    name: "reference",
    value: "ABC-123/2026",
    cs: [
      "č.j.",
      "č. j.",
      "sp.zn.",
      "sp. zn.",
      "číslo jednací",
      "číslo projektu",
      "číslo smlouvy",
      "č. smlouvy",
      "č. smlouvy objednatele",
      "Smlouva č.",
      "Dodatek č. 2 ke Smlouvě č.",
      "Dodatek č. 1 ke smlouvě o dílo č.",
    ],
    sk: ["č. j.", "sp. zn.", "číslo zmluvy", "Zmluva č.", "číslo projektu"],
  },
  {
    name: "vehicle identification number",
    value: VIN,
    cs: ["VIN", "VIN kód", "identifikační číslo vozidla"],
    sk: ["VIN", "identifikačné číslo vozidla"],
  },
] as const;

describe("labelled identifiers in every written form of the label", () => {
  test.each(CLASSES)("Czech: $name", async ({ cs, value }) => {
    expect(await unmasked("cs", cs, value)).toEqual([]);
  });

  test.each(CLASSES.filter(({ sk }) => sk.length > 0))(
    "Slovak: $name",
    async ({ sk, value }) => {
      expect(await unmasked("sk", sk, value)).toEqual([]);
    },
  );

  test("spacing of abbreviations varies in other languages too", async () => {
    expect(
      await unmasked("pl", ["dz. nr", "dz.nr", "dz.  nr", "dz.\nnr"], "123/4"),
    ).toEqual([]);
  });
});

describe("values that prove themselves", () => {
  test.each([
    [
      "birth number with a valid check digit",
      "Uveden byl 900101/0007 v textu.",
    ],
    ["birth number of a woman", "Uveden byl 905101/0012 v textu."],
    ["account number", "Zaplatí na 1000000005/0800 do pěti dnů."],
    ["account number with a prefix", "Zaplatí na 19-1000000013/0100 ihned."],
    ["grouped account number", "Zaplatí na 1 000 000 005/0800 ihned."],
    ["vehicle identification number", `Vozidlo ${VIN} bylo předáno.`],
    ["company number on a line of its own", "Obec\n12345679\nzastoupená"],
  ])("%s needs no label", async (_name, text) => {
    const value = text.match(/\d[\d /-]*\d|TMB\w+/)?.[0] ?? "";

    expect(await isMasked("cs", text, value)).toBe(true);
  });

  test.each([
    ["contract number", "smlouva 1234567890/2026 ze dne", "1234567890/2026"],
    [
      "wrong account weights",
      "položka 1000000006 / 0800 rozpočtu",
      "1000000006",
    ],
    ["unknown bank code", "položka 1000000005 / 9999 rozpočtu", "1000000005"],
    ["wrong birth-number check", "položka 900101/0008 rozpočtu", "900101/0008"],
    ["company number inside a line", "položka 12345679 rozpočtu", "12345679"],
    ["wrong company check digit", "Obec\n12345678\nzastoupená", "12345678"],
    ["code of seventeen characters", "kód ABCDEFGHJKLMNPRST v textu", "ABCDEF"],
  ])("%s stays", async (_name, text, value) => {
    expect(await isMasked("cs", text, value)).toBe(false);
  });

  // "č." also numbers clauses and invoices, so a number behind it is dropped
  // unless its check digits vouch for it.
  test.each([
    ["900101/0007", true],
    ["900101/0008", false],
    ["1000000005/0800", true],
    ["1000000006/0800", false],
  ])("behind the abbreviation of number: %s", async (value, masked) => {
    const text = `Uvedeno pod č. ${value} dále.`;

    expect(await isMasked("cs", text, value)).toBe(masked);
  });
});

describe("company and register entries", () => {
  test.each([
    ["glued label", "Dodavatel, IČ12345679, dodá", "12345679"],
    ["spaced value", "Dodavatel, IČO: 123 45 679, dodá", "123 45 679"],
    ["register section", "oddíl C, vložka 4321 u soudu", "C, vložka 4321"],
    [
      "inflected section",
      "v oddílu Dr, vložce 4321 u soudu",
      "Dr, vložce 4321",
    ],
    ["section and entry", "značka B 4321 vedená u soudu", "B 4321"],
    ["file mark", "pod sp. zn. Pr 4321 u soudu", "Pr 4321"],
  ])("%s", async (_name, text, value) => {
    expect(await isMasked("cs", text, value)).toBe(true);
  });
});

describe("the name of a number follows what it numbers", () => {
  const NAMES = [
    {
      name: "file numbers",
      label: "case number",
      values: ["ABC-123/2026", "ABC 1234/2026"],
      cs: [
        "sp. zn.",
        "sp.zn.",
        "spisová značka",
        "pod spisovou značkou",
        "č. j.",
        "čj.",
        "číslo jednací",
        "čísla jednacího",
        "číslo spisu",
      ],
      sk: ["sp. zn.", "spisovej značky", "č. j.", "číslo spisu"],
    },
    {
      name: "court file numbers",
      label: "case number",
      values: ["12 C 345/2024", "KSAB 60 INS 123/2024-5"],
      cs: ["sp. zn.", "sp.zn.", "spisová značka", "pod spisovou značkou"],
      sk: ["sp. zn.", "spisovej značky"],
    },
    {
      name: "register entries",
      label: "registration number",
      values: ["C 12345", "Pr 432", "B 1234/KSAB"],
      cs: ["sp. zn.", "sp.zn.", "spisová značka", "pod spisovou značkou"],
      sk: ["sp. zn.", "pod spisovou značkou"],
    },
    {
      name: "contract, order, invoice, project and payment numbers",
      label: "reference number",
      values: ["1234562026"],
      cs: [
        "číslo smlouvy",
        "č. smlouvy",
        "Smlouva č.",
        "číslo objednávky",
        "Faktura č.",
        "číslo projektu",
        "variabilní symbol",
      ],
      sk: [
        "číslo zmluvy",
        "Zmluva č.",
        "číslo objednávky",
        "variabilný symbol",
      ],
    },
  ] as const;
  const CASES = NAMES.flatMap(({ name, label, values, cs, sk }) => [
    { language: "cs", name, label, values, cues: cs } as const,
    { language: "sk", name, label, values, cues: sk } as const,
  ]);

  test.each(CASES)(
    "$language: $name",
    async ({ language, label, values, cues }) => {
      const wrong: string[] = [];
      for (const cue of cues) {
        for (const value of values) {
          const text = `Uvádí se ${cue} ${value}, a dále nic.`;
          const found = (await detectNative(CONFIGS[language], text)).map(
            (entity) => `${entity.label}: ${entity.text}`,
          );
          if (found.join() !== `${label}: ${value}`) {
            wrong.push(`${text} -> ${found.join()}`);
          }
        }
      }

      expect(wrong).toEqual([]);
    },
  );
});

describe("citations of law are not references", () => {
  test.each([
    ["cs", "podle zákona č. 89/2012 Sb., občanský zákoník", "89/2012"],
    ["cs", "podle vyhlášky č. 358/2013 Sb.", "358/2013"],
    ["cs", "Smlouva podle zákona č. 134/2016 Sb.", "134/2016"],
    ["cs", "smlouva uzavřená dle § 2586 zákona č. 89/2012 Sb.", "89/2012"],
    ["sk", "podľa zákona č. 40/1964 Zb.", "40/1964"],
    ["sk", "Zmluva podľa zákona č. 513/1991 Zb.", "513/1991"],
  ] as const)("%s: %s", async (language, text, value) => {
    expect(await isMasked(language, text, value)).toBe(false);
  });
});
