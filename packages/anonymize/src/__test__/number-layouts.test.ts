/** File, contract, parcel and company numbers in Czech and Slovak layouts. */
import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { DEFAULT_ENTITY_LABELS } from "../constants";
import type { PipelineConfig } from "../types";
import { detectNative } from "./native-detect";

setDefaultTimeout(60_000);

const detect = async (
  language: "cs" | "sk",
  text: string,
): Promise<[string, string][]> => {
  const config: PipelineConfig = {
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
    workspaceId: "number-layouts",
  };
  return (await detectNative(config, text)).map(({ start, end, label }) => [
    label,
    text.slice(start, end),
  ]);
};

const found = async (
  language: "cs" | "sk",
  text: string,
  label: string,
): Promise<string[]> =>
  (await detect(language, text))
    .filter(([each]) => each === label)
    .map(([, value]) => value);

describe("a file number", () => {
  const VALUES = [
    "12 C 345/2024",
    "12 C 345/2024-56",
    "1234/2003 – 7 – QX",
    "QWX 12345/2027 RTY",
    "QWXZ/123456/2027/RTY/uvw",
    "93/2027",
  ];

  test.each(["č. j.", "č.j.", "čj.", "číslo jednací"])(
    "is read whole behind %s",
    async (label) => {
      const missed: unknown[] = [];
      for (const value of VALUES) {
        const text = `rozhodnutí ${label} ${value}, které nabylo právní moci`;
        const values = await found("cs", text, "case number");
        if (!values.includes(value)) missed.push([value, values]);
      }
      expect(missed).toEqual([]);
    },
  );

  test.each(["cs", "sk"] as const)(
    "ends before the label of the next field, in %s",
    async (language) => {
      for (const next of [
        " IČO: 12345679",
        " IČO 12345679",
        " - DIČ: CZ12345679",
        " KUPNÍ SMLOUVA",
        ") KUPNÍ SMLOUVA",
        "“ KUPNÍ SMLOUVA",
        "\nKUPNÍ SMLOUVA",
        ". Kupní smlouva",
      ]) {
        const text = `č. j. 93/2027${next}`;

        expect(await found(language, text, "case number")).toEqual(["93/2027"]);
      }
    },
  );

  test("may break the line behind its first letters", async () => {
    const value = "QWX\n12345/2027 RTY";

    expect(await found("cs", `čj. ${value} ze dne`, "case number")).toEqual([
      value,
    ]);
  });
});

describe("a citation of law behind the label of a number", () => {
  test.each(["č. j.", "pod č.", "smlouva číslo"])("%s", async (label) => {
    for (const law of ["89/2012 Sb.", "89 / 2012 Sb.", "89/2012  Sb."]) {
      const text = `${label} ${law}, o cenách`;
      const labels = (await detect("cs", text)).map(([each]) => each);

      expect(labels).not.toContain("case number");
      expect(labels).not.toContain("reference number");
    }
  });
});

describe("a reference number", () => {
  test.each([
    ["(QWX-123/2027-456)", "QWX-123/2027-456"],
    ["„QWX-123/2027-456“", "QWX-123/2027-456"],
    ["QWX-123/2027-456\nSmlouva", "QWX-123/2027-456"],
    ["QWX-123/2027-456. Smlouva končí", "QWX-123/2027-456"],
    ["QWX-RTY-123/27 - Smlouva", "QWX-RTY-123/27"],
  ])("needs no label: %s", async (text, number) => {
    expect(await found("cs", text, "reference number")).toEqual([number]);
  });

  test.each([
    ["cs", "geometrický plán byl potvrzen pod číslem QWX-123/2027-456"],
    ["cs", "záměr byl zveřejněn pod č. QWX-123/2027-456"],
    ["cs", "v nabídce č. QWX-123/2027-456"],
    ["cs", "záměr č. QWX-123/2027-456"],
    ["cs", "Dodatek ke smlouvě QWX-123/2027-456"],
    ["cs", "smlouva číslo QWX-123/2027-456"],
    ["sk", "zámer bol zverejnený pod číslom QWX-123/2027-456"],
    ["sk", "v ponuke č. QWX-123/2027-456"],
  ] as const)("in %s: %s", async (language, text) => {
    expect(await found(language, text, "reference number")).toEqual([
      "QWX-123/2027-456",
    ]);
  });

  test.each([
    ["cs", "Dodatek č. 1/2027 ke smlouvě"],
    ["cs", "podle Dodatku č. 1/2027 se cena mění"],
    ["sk", "podľa Dodatku č. 1/2027 sa cena mení"],
  ] as const)("numbers an amendment in %s: %s", async (language, text) => {
    expect(await found(language, text, "reference number")).toEqual(["1/2027"]);
  });

  test.each([
    "zákon č. 89/2012 Sb., občanský zákoník",
    "podle ČSN EN 1992-1-1/2006 a ISO 9001/2015",
    "nařízení (EU) 2016/679",
    "Dodatek č. 1 ke smlouvě",
    "uvedeno pod č. 3 přílohy",
    "školní rok 2026/2027",
    "norma ČSN 73-0802/2009",
    "podle EN1992-1-1/2006",
    "podle ČSN73-0540/2011",
    "podle ČSN73 0540",
    "podle ISO9001/2015-1",
    "podle GDPR-2016/679",
    "(CVE-2024-12345)",
    "pokyny „EBA/GL/2020/06“",
    "Strana-1/10\nSmlouva",
    "systém Ubuntu-24/04. Dodavatel",
  ])("is not read from %s", async (text) => {
    expect(await found("cs", text, "reference number")).toEqual([]);
  });
});

describe("a cadastral number", () => {
  test.each([
    ["cs", "zápis V-12/2024-701 v katastru", "V-12/2024-701"],
    ["cs", "zápis V 12/2024-701 v katastru", "V 12/2024-701"],
    ["cs", "v řízení V 12/2024 byla", "V 12/2024"],
    ["cs", "řízení sp. zn. V 12/2024 bylo", "V 12/2024"],
    ["sk", "v konaní V 12/2024 bola", "V 12/2024"],
    ["cs", "(V-12/2024-701)", "V-12/2024-701"],
    ["cs", "„V-12/2024-701“", "V-12/2024-701"],
    ["cs", "V-12/2024-701\nPraha", "V-12/2024-701"],
    ["cs", "V-12/2024-701. Smlouva", "V-12/2024-701"],
  ] as const)("is found in %s: %s", async (language, text, number) => {
    expect(await found(language, text, "case number")).toEqual([number]);
  });

  test.each([
    "V 89/2012 Sb. je uvedeno",
    "řízení V 89/2012 Sb.",
    "V 10/2024 byla cena změněna",
    "Z 12/2024 nevyplývá nic",
  ])("is not read from %s", async (text) => {
    expect(await found("cs", text, "case number")).toEqual([]);
  });
});

describe("parcels", () => {
  test.each([
    "parc. č.",
    "p. č.",
    "pp. č.",
    "pare. č.",
    "parcely katastru nemovitostí č.",
    "pozemku č.",
  ])("are all read from a list behind %s", async (label) => {
    const text = `vlastník ${label} 12/3, 45/6 a 789/10 v katastru`;
    const covered = (await found("cs", text, "land parcel")).join(" ");

    for (const parcel of ["12/3", "45/6", "789/10"]) {
      expect(covered).toContain(parcel);
    }
  });

  test("end before a count that is no parcel", async () => {
    const text = "parc. č. 12/3 a 14 dní poté";

    expect(await found("cs", text, "land parcel")).toEqual(["12/3"]);
  });
});

describe("a company number whose label was damaged", () => {
  // Eight digits with a valid check digit.
  test.each(["12345679", "123 45 679", "123 45679"])(
    "is known by its check digit: %s",
    async (value) => {
      for (const label of ["lC0:", "1Č:", "_ČO:"]) {
        expect(
          await found(
            "cs",
            `${label} ${value}\nzapsaná`,
            "registration number",
          ),
        ).toEqual([value]);
      }
    },
  );

  test.each([
    "zapsaní 12345679 123 45 679, kteří",
    "(12345679 123 45 679)",
    "„12345679 123 45 679“",
    "12345679 123 45 679\nPraha",
    "12345679 123 45 679. Smlouva",
  ])("is known next to another one: %s", async (text) => {
    expect(await found("cs", text, "registration number")).toEqual([
      "12345679 123 45 679",
    ]);
  });

  test.each([
    "12345678",
    "12345679 Kč",
    "12 345 679",
    "12345679/2",
    "12345678 123 45 679",
    "(12345679)",
    "„12345679“",
  ])("%s is none", async (value) => {
    expect(
      await found("cs", `hodnota: ${value} dále`, "registration number"),
    ).toEqual([]);
  });

  test.each([
    "Kód produktu: 12345679",
    "Počet: 12345679",
    "(objednávka: 12345679)",
    "„Kód: 12345679“",
    "Smlouva\nPočet kusů: 12345679\nCena",
    "Zakázka: 12345679. Smlouva končí",
    "Variabilní symbol: 12345679",
  ])("is not read from another field: %s", async (text) => {
    for (const language of ["cs", "sk"] as const) {
      expect(await found(language, text, "registration number")).toEqual([]);
    }
  });

  test("needs a field of its own", async () => {
    const text = "celkem 12345679 kusů a dalších 123 45 679 kusů";

    expect(await found("cs", text, "registration number")).toEqual([]);
  });
});
