/**
 * Czech and Slovak address lines: streets the name lists read as people,
 * labelled house numbers, and the point where an address ends.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { DEFAULT_ENTITY_LABELS } from "../constants";
import type { PipelineConfig } from "../types";
import { detectNative } from "./native-detect";

setDefaultTimeout(60_000);

const CONFIG: PipelineConfig = {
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
  language: "cs",
  workspaceId: "cs-address-lines",
};

const detect = async (
  text: string,
  config = CONFIG,
): Promise<[string, string][]> =>
  (await detectNative(config, text)).map(({ start, end, label }) => [
    label,
    text.slice(start, end),
  ]);

const STREETS = [
  "Na Výsluní 1287/4",
  "Na hlinách 5",
  "U Zimního stadionu 12",
  "Pod Lipou 7",
  "K Lesu 5",
  "Dlouhá 12",
  "Horní Lhota č. p. 45",
  "Horní Lhota č.p. 45",
  "Horní Lhota čp. 45",
  "ul. Lipová č. p. 45",
] as const;
const TOWNS = ["602 00 Brno", "250 01 Brandýs nad Labem"] as const;
const LEADS = ["", "bytem ", "se sídlem ", "na adrese "] as const;

describe("one address is one span", () => {
  test("for every street, town and lead-in", async () => {
    const wrong: unknown[] = [];
    for (const street of STREETS) {
      for (const town of TOWNS) {
        for (const lead of LEADS) {
          const address = `${street}, ${town}`;
          const entities = await detect(`${lead}${address}`);
          const exact =
            entities.length === 1 &&
            entities[0]?.[0] === "address" &&
            entities[0][1] === address;
          if (!exact) wrong.push([lead, address, entities]);
        }
      }
    }

    expect(wrong).toEqual([]);
  });
});

describe("a street named after a day", () => {
  const WITH_TOWNS: PipelineConfig = {
    ...CONFIG,
    dictionaries: { citiesByCountry: { CZ: ["Brno", "Brandýs nad Labem"] } },
  };

  test.each(["28. října 12", "1. máje 7", "5. května 1287/4"])(
    "%s is the start of the address",
    async (street) => {
      for (const town of TOWNS) {
        for (const lead of LEADS) {
          const address = `${street}, ${town}`;

          expect(await detect(`${lead}${address}`, WITH_TOWNS)).toEqual([
            ["address", address],
          ]);
        }
      }
    },
  );
});

describe("an address in three lines", () => {
  test.each([
    "Brno",
    "Aš",
    "Praha 1",
    "Horní Lhota",
    "Brandýs nad Labem",
    "Brandýs n. Labem",
  ])("ends with the town %s", async (town) => {
    const wrong: unknown[] = [];
    for (const street of ["Dlouhá 5", "ul. Dlouhá 5", "Na Výsluní 1287/4"]) {
      for (const joint of ["\n", ",\n"]) {
        for (const rest of [
          "",
          "\nDalší řádek",
          "\ndalší řádek",
          ", zastoupená",
          ".",
          ". Zastoupená jednatelem",
          ")",
          ") a dále",
        ]) {
          const address = `${street}${joint}602 00\n${town}`;
          const entities = await detect(`${address}${rest}`);
          if (entities[0]?.[1] !== address) wrong.push([address, entities]);
        }
      }
    }

    expect(wrong).toEqual([]);
  });

  test.each(["Telefon: neuvedeno", "dále jen dodavatel", "Podpis zhotovitele"])(
    "stops at the postal code when the next line is no town: %s",
    async (line) => {
      const address = "Dlouhá 5\n602 00";

      expect((await detect(`${address}\n${line}`))[0]).toEqual([
        "address",
        address,
      ]);
    },
  );
});

describe("a lone capital in front of an address", () => {
  const DE = { ...CONFIG, language: "de" };
  const EN = { ...CONFIG, language: "en" };

  test.each([
    [EN, "Section A 10001 New York"],
    [EN, "See A Main St, 10001 New York."],
    [EN, "as set out in Annex I 350 Fifth Avenue, New York, NY 10118"],
    [DE, "siehe Anlage B Lange Straße 5, 10115 Berlin"],
    [CONFIG, "v příloze A 12, 602 00 Brno"],
    [CONFIG, "blok B Dlouhá 5, 602 00 Brno"],
  ])("marks a section, not a street: %#", async (config, text) => {
    const marker = text.search(/\b[ABI] /u);
    const covering = (await detectNative(config, text)).filter(
      ({ start, end }) => start <= marker && marker < end,
    );

    expect(covering).toEqual([]);
  });
});

describe("an address ends before the sentence goes on", () => {
  test.each(TOWNS)("behind %s", async (town) => {
    const address = `Dlouhá 12, ${town}`;

    expect(
      await detect(`bytem ${address}, zmocňuji tímto k převodu vozidla`),
    ).toEqual([["address", address]]);
  });

  test("a later number is not pulled in", async () => {
    const address = "Dlouhá 12, 602 00 Brno";
    const entities = await detect(
      `bytem ${address}, žádá tímto o převod částky na účel 12345`,
    );

    expect(entities).toEqual([["address", address]]);
  });
});

describe("labels that announce something else than a postal address", () => {
  test.each([
    ["adresa: jana.mala@example.cz", "jana.mala@example.cz"],
    ["na adrese jana.mala@example.cz", "jana.mala@example.cz"],
  ])("%s is an e-mail address", async (text, email) => {
    expect(await detect(text)).toEqual([["email address", email]]);
  });

  test("a data box is no postal address", async () => {
    const labels = (await detect("adresa datové schránky: ab3de5f")).map(
      ([label]) => label,
    );

    expect(labels).toEqual(["registration number"]);
  });
});

describe("municipalities and regions", () => {
  test.each([
    ["Radou města Horní Lhota dne 3. 9. 2026", "města Horní Lhota"],
    ["obec Horní Lhota-Dolina je vlastníkem", "obec Horní Lhota-Dolina"],
    ["hejtman Jihočeského kraje v souladu", "Jihočeského kraje"],
    [
      "Statutární město Horní Lhota\tNázev díla",
      "Statutární město Horní Lhota",
    ],
    ["hrazeno Jihočeským krajem do měsíce", "Jihočeským krajem"],
    ["zastupitelstvo Kraje Vysočina rozhodlo", "Kraje Vysočina"],
    [
      "u Katastrálního úřadu pro Jihomoravský kraj, Katastrální pracoviště Brno-město na LV",
      "Katastrálního úřadu pro Jihomoravský kraj, Katastrální pracoviště Brno-město",
    ],
  ])("%s", async (text, organization) => {
    const organizations = (await detect(text))
      .filter(([label]) => label === "organization")
      .map(([, value]) => value);

    expect(organizations).toEqual([organization]);
  });

  test.each([
    "město a jeho orgány",
    "každý kraj má svůj úřad",
    "okres Podhůří-město\nTelefon neuveden",
  ])("a common noun is no organisation: %s", async (text) => {
    expect(await detect(text)).toEqual([]);
  });
});

describe("defined terms", () => {
  const QUOTES = [
    ["„", "“"],
    ["„", "”"],
    ["“", "”"],
    ['"', '"'],
    ["»", "«"],
    ["", ""],
  ] as const;

  test.each(QUOTES)("quoted with %s%s carry on", async (open, close) => {
    const text = `Lípa stavební, s. r. o. (dále jen ${open}LST${close}). LST dodá zboží.`;
    const aliases = (await detect(text)).filter(([, value]) => value === "LST");

    expect(aliases).toEqual([
      ["organization", "LST"],
      ["organization", "LST"],
    ]);
  });

  test("a contract role stays readable", async () => {
    const text =
      "Lípa stavební, s. r. o. (dále jen „dodavatel“). Dodavatel dodá zboží.";

    expect(await detect(text)).toEqual([
      ["organization", "Lípa stavební, s. r. o."],
    ]);
  });
});
