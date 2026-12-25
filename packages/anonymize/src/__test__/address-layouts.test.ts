/**
 * Czech and Slovak addresses as letterheads, forms and tables lay them out:
 * the street on one line, the postal code and town on another.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";

import csTriggers from "../../../data/config/triggers.cs.json";
import skTriggers from "../../../data/config/triggers.sk.json";
import { DEFAULT_ENTITY_LABELS } from "../constants";
import type { PipelineConfig } from "../types";
import { detectNative } from "./native-detect";

setDefaultTimeout(60_000);

const config = (language: "cs" | "sk" | "en" | "de"): PipelineConfig => ({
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
  workspaceId: "address-layouts",
});
const CONFIGS = {
  cs: config("cs"),
  sk: config("sk"),
  en: config("en"),
  de: config("de"),
};

const detect = async (
  language: keyof typeof CONFIGS,
  text: string,
): Promise<[string, string][]> =>
  (await detectNative(CONFIGS[language], text)).map(({ start, end, label }) => [
    label,
    text.slice(start, end),
  ]);

const addresses = async (
  language: keyof typeof CONFIGS,
  text: string,
): Promise<string[]> =>
  (await detect(language, text))
    .filter(([label]) => label === "address")
    .map(([, value]) => value);

const LAYOUTS = {
  cs: {
    streets: [
      "Lipová 1234",
      "Mírové náměstí 123/45",
      "Kovářovo nám. 12",
      "nám. Míru 5a",
      "náměstí Míru 12",
      "Nová stezka 12/XV.",
      "Horní mlýny 12",
      "28. října 45",
      "U Zimního stadionu 1234/5",
      "Nová pod lesem 12",
      "Horní Lhota č. p. 45",
      "ul. Lipová čp. 45",
    ],
    towns: ["602 00 Brno", "466 01 Jablonec nad Nisou", "110 00 Praha 1"],
  },
  sk: {
    streets: ["Hlavná 12", "nám. Slobody 5", "Námestie Slobody 5", "1. mája 7"],
    towns: ["811 01 Bratislava", "949 01 Nitra"],
  },
} as const;
const BREAKS = ["\n", "\n\n", ",\n", ",\n\n", "\n \n"] as const;

describe("a street above its postal code and town", () => {
  test.each(["cs", "sk"] as const)("is one address in %s", async (language) => {
    const wrong: unknown[] = [];
    for (const street of LAYOUTS[language].streets) {
      for (const town of LAYOUTS[language].towns) {
        for (const lineBreak of BREAKS) {
          const address = `${street}${lineBreak}${town}`;
          const found = await addresses(
            language,
            `Lípa, s. r. o.\n${address}\n\nIČO: 12345679`,
          );
          if (found.length !== 1 || found[0] !== address) {
            wrong.push([address, found]);
          }
        }
      }
    }

    expect(wrong).toEqual([]);
  });

  test.each([
    "Telefon 601 234 567",
    "Příloha 3",
    "Strana 5",
    "Září 2026",
    "Dne 12. 5. 2026",
    "Cena 5 000 Kč",
    "Smlouva č. 12/2026",
  ])("leaves the line %s alone", async (line) => {
    const found = await addresses("cs", `${line}\n\n602 00 Brno\n`);

    expect(found).toEqual(["602 00 Brno"]);
  });

  test("does not reach over a line in between", async () => {
    const found = await addresses(
      "cs",
      "Lipová 1234\nV zastoupení ředitele\n602 00 Brno\n",
    );

    expect(found).not.toContain(
      "Lipová 1234\nV zastoupení ředitele\n602 00 Brno",
    );
  });
});

describe("a street above a town in the middle of a line", () => {
  test.each([
    "Lipová 12\n110 00 Praha 1",
    "Lipová 12\n602 00 Horní Lhota",
    "Lipová 12\n602 00 Lhota nad Lipou",
  ])("keeps the whole town: %j", async (address) => {
    expect(await addresses("cs", `${address}, zastoupená ředitelem`)).toEqual([
      address,
    ]);
  });
});

test.each([
  ". Smlouva končí",
  ") Smlouva končí",
  "“ Smlouva končí",
  "\nSmlouva končí",
  "; Smlouva končí",
  ", zastoupená Janem",
])("an address ends before %j", async (rest) => {
  const address = "Lipová 12, 602 00 Brno";

  expect(await addresses("cs", `(sídlo: ${address}${rest}`)).toEqual([address]);
});

test("a Slovak street without a town keeps its number", async () => {
  const address = "Lipová, na budove č. 12";

  expect(await addresses("sk", `práce v ulici ${address} - oprava`)).toEqual([
    address,
  ]);
});

describe("other orders of the same parts", () => {
  test.each([
    ["postal code on the street line", "Lipová 12, 60200"],
    ["town above the postal code", "Praha 8 - Karlín\n180 00"],
    ["postal code behind its label", "Dlouhá 5, České\nBudějovice PSČ: 370 01"],
    ["country code before the postal code", "CZ-602 00"],
    ["a Polish postal code", "00-001 Varšava"],
    ["a square with two numbers", "Lipové náměstí č. 4, čp. 123\nv Brně"],
  ])("%s", async (_, address) => {
    const text = `Obec/město\n${address}\n\nZastoupena ředitelem`;

    expect(await addresses("cs", text)).toEqual([address]);
  });
});

describe("a street that a line break or a scan has damaged", () => {
  test.each([
    ["wrapped before its street word", "Lipové\nnáměstí 123/4, 602 00 Brno"],
    ["wrapped, with a possessive name", "Dvořákovo\nnábřeží 7, 602 00 Brno"],
    ["stray spaces in the number", "Na Lukách 12 18/3 4, 602 00 Brno"],
    [
      "stray spaces before a district",
      "Na Lukách 12 18/3 4, Horní Předměstí, 602 00 Brno",
    ],
    ["no capital letter", "lipová 12, 602 00 Brno"],
    ["no capital letter and no town", "lipová 12, 60200"],
  ])("is read whole: %s", async (_, address) => {
    const text = `Základní údaje\n${address}\n\nZastoupena ředitelem`;

    expect(await addresses("cs", text)).toEqual([address]);
  });

  test.each([
    "podle přílohy\nstrany 12, 60200 kusů",
    "podle přílohy\nstrany 12, 602 00 kusů",
    "V roce 12 18/3 4, vždy",
    "Odběratel Dvořák\nnáměstí opraví",
  ])("is not read from %j", async (text) => {
    expect((await addresses("cs", text)).join()).not.toMatch(
      /strany|roce|Dvořák/u,
    );
  });

  test("takes no name where the street word comes first", async () => {
    const text = "Firmado por García\ncalle 5, 28001 Madrid";
    const found = await detectNative({ ...CONFIGS.cs, language: "es" }, text);

    expect(
      found
        .filter(({ label }) => label === "address")
        .map(({ start }) => start),
    ).not.toContain(text.indexOf("García"));
  });
});

describe("a street named after a day", () => {
  test.each([
    ["cs", "28. října 12, 602 00 Horní Rybníček"],
    ["cs", "1. máje 123/4, 602 00 Brno"],
    ["cs", "28. října 12\n602 00 Horní Rybníček"],
    ["sk", "1. mája 7, 811 01 Horný Rybníček"],
  ] as const)("in %s needs no known town: %j", async (language, address) => {
    expect(await addresses(language, `sídlo: ${address}`)).toEqual([address]);
  });

  test.each([
    "Smlouva ze dne 28. října 2026, 602 00 kusů",
    "podle přílohy 28. října 2026\n602 00 Brno",
  ])("is a date in front of a year: %j", async (text) => {
    expect((await addresses("cs", text)).join()).not.toContain("října");
  });
});

describe("the definition behind an address", () => {
  test.each([
    ["cs", "Dlouhá 5, 602 00 Praha 1", ", dále jen Zhotovitel"],
    ["cs", "Dlouhá 5, 602 00 Praha 1", ", dále též jen „Zhotovitel“"],
    ["cs", "Dlouhá 5, 602 00 Horní Rybníček", ", dále jen jako Zhotovitel"],
    ["sk", "Dlhá 5, 811 01 Bratislava 1", ", ďalej len Zhotoviteľ"],
  ] as const)("in %s stays outside: %s%s", async (language, address, rest) => {
    expect(
      await addresses(language, `Ateliér se sídlem ${address}${rest}`),
    ).toEqual([address]);
  });
});

describe("a street without a town", () => {
  const NUMBERS = ["45", "1234/56", "12a"] as const;
  const LABELS = ["č. p. ", "č.p. ", "čp. ", ""] as const;
  const STREETS = ["Lipová", "U Stadionu", "Nad Lesem", "28. října"] as const;

  test("keeps its number behind every house number label", async () => {
    const wrong: unknown[] = [];
    for (const street of STREETS) {
      for (const label of LABELS) {
        for (const number of NUMBERS) {
          const address = `${street} ${label}${number}`;
          const found = await addresses(
            "cs",
            `práce v ulici ${address} - oprava`,
          );
          if (found.length !== 1 || found[0] !== address) {
            wrong.push([address, found]);
          }
        }
      }
    }

    expect(wrong).toEqual([]);
  });

  test("ends before an amount that follows without a space", async () => {
    const text = "oprava ul. Lipová č.p. 1234/56+3 570 Kč";

    expect(await detect("cs", text)).toEqual([
      ["address", "ul. Lipová č.p. 1234/56"],
      ["monetary amount", "3 570 Kč"],
    ]);
  });

  test("covers the building named between street and number", async () => {
    const address = "Lipová, na domě č.p. 1234/56";

    expect(
      await addresses("cs", `nová lavička v ulici ${address}, a to`),
    ).toEqual([address]);
  });

  test.each([
    ["ul. Lipová 37", " za 5 dní"],
    ["ul. Lipová 37", ", cena 3 570 Kč"],
    ["ul. Lipová čp. 123", " - oprava střechy"],
  ])("ends at the number: %s%s", async (address, rest) => {
    expect(await addresses("cs", `práce na ${address}${rest}`)).toEqual([
      address,
    ]);
  });

  test("needs a number", async () => {
    expect(await addresses("cs", "práce v ulici Lipová začnou zítra")).toEqual(
      [],
    );
  });
});

test("the street under the name of an institution is its address", async () => {
  const address = "Nová stezka 12\n602 00 Brno";

  expect(await addresses("cs", `Nemocnice\n${address}`)).toEqual([address]);
});

test("a preposition before the street stays in the sentence", async () => {
  const text = "vive en Calle Larga 12, 28001 Madrid";
  const found = await detectNative({ ...CONFIGS.cs, language: "es" }, text);

  expect(found.map(({ start }) => start)).toEqual([text.indexOf("Calle")]);
});

test.each([
  ["cs", "Strana bydlí na adrese ", "Lipová 5, 602 00 Brno"],
  ["cs", "Strana, bytem ", "Lipová 5, 602 00 Brno"],
  ["cs", "Strana (bytem ", "Lipová 5, 602 00 Brno"],
  ["cs", "Strana\n", "Lipová 5\n602 00 Brno"],
  ["sk", "Strana, sídlom ", "Lipová 5, 811 01 Bratislava"],
  ["en", "The office is at ", "12 Main Street, New York, NY 10001"],
  ["en", "Notices go to ", "500 Park Avenue, New York, NY 10022"],
  ["de", "Die Partei wohnt in der ", "Gartenstraße 17, 10115 Berlin"],
] as const)(
  "a clause behind the full stop is no address in %s: %s%s",
  async (language, before, address) => {
    const clause = {
      cs: ["Článek 5, odst. 1 se nepoužije.", "Příloha 2, bod 3 platí."],
      sk: ["Článok 5, ods. 1 sa nepoužije.", "Príloha 2, bod 3 platí."],
      en: [
        "Section 4, as amended, applies.",
        "Article 7, paragraph 2 applies.",
      ],
      de: ["Artikel 3, Abs. 1 gilt entsprechend."],
    }[language];
    for (const each of clause) {
      expect(await addresses(language, `${before}${address}. ${each}`)).toEqual(
        [address],
      );
    }
  },
);

test.each([
  "Dílo se předá takto: 1. etapa 5, Praha, do konce roku.",
  "Předání proběhne: 2. patro 12,\nBrno, Lipová 5.",
])("an ordinal number opens no street: %j", async (text) => {
  expect(await addresses("cs", text)).toEqual([]);
});

describe("an address in brackets", () => {
  const TRIGGERS = { cs: csTriggers, sk: skTriggers };
  const PROSE = {
    cs: [" prodává kupujícímu automobil.", ", dále jen A", "\nprodává dům."],
    sk: [" predáva kupujúcemu automobil.", ", ďalej len A", "\npredáva dom."],
  };

  test.each(["cs", "sk"] as const)(
    "ends at the bracket behind every configured trigger, in %s",
    async (language) => {
      const triggers = TRIGGERS[language]
        .filter(({ label }) => label === "address")
        .flatMap(({ triggers: each }) => each);
      const wrong: unknown[] = [];
      for (const trigger of triggers) {
        for (const address of ["Lipová 5, 602 00 Brno", "Lipová 5, Brno"]) {
          for (const [open, close] of ["()", "[]"]) {
            const start = `Strana ${open}${trigger} ${address}`;
            const alone = await addresses(language, start);
            for (const prose of PROSE[language]) {
              const text = `${start}${close}${prose}`;
              const values = await addresses(language, text);
              if (values.join("|") !== alone.join("|")) {
                wrong.push([text, values, alone]);
              }
            }
          }
        }
      }

      expect(triggers.length).toBeGreaterThan(20);
      expect(wrong).toEqual([]);
    },
  );

  test.each(["(", "["])("behind the label of a seat: %s", async (open) => {
    const close = open === "(" ? ")" : "]";
    const text = `Strana ${open}se sídlem Lipová 5, 602 00 Brno${close} prodává automobil.`;

    expect(await addresses("cs", text)).toEqual(["Lipová 5, 602 00 Brno"]);
  });
});

test.each([
  "nám. Prof. Lípy 5, 602 00 Brno",
  "ul. MUDr. Lípy 5, 602 00 Brno",
  "T.G. Lípy 12, 602 00 Brno",
])("an abbreviation stays in the street: %s", async (address) => {
  for (const [before, after] of [
    ["", ". Smlouva končí."],
    ["(", ") prodává dům."],
    ["„", "“ a dále"],
    ["", "\nSmlouva končí."],
  ] as const) {
    const text = `Strana ${before}se sídlem ${address}${after}`;

    expect(await addresses("cs", text)).toEqual([address]);
  }
});

test.each(["cena 12, 50000", "strana 12, 60200"])(
  "a line with an amount is no street: %s",
  async (line) => {
    expect(await addresses("cs", `Smlouva\n${line}\nkonec`)).toEqual([]);
  },
);

test("two labelled addresses on one line stay apart", async () => {
  const text =
    "sídlo: Lipové náměstí 45\tadresa: Lipových mlýnů 12, 602 00 Brno";

  expect(await addresses("cs", text)).toEqual([
    "Lipové náměstí 45",
    "Lipových mlýnů 12, 602 00 Brno",
  ]);
});
