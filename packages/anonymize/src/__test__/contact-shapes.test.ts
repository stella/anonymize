/** Bank accounts, phones, e-mail and data box addresses in uncommon layouts. */
import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { DEFAULT_ENTITY_LABELS } from "../constants";
import type { PipelineConfig } from "../types";
import { detectNative } from "./native-detect";

setDefaultTimeout(60_000);

const LANGUAGES = ["cs", "sk", "de", "en"] as const;

const detect = async (
  language: (typeof LANGUAGES)[number],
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
    workspaceId: "contact-shapes",
  };
  return (await detectNative(config, text)).map(({ start, end, label }) => [
    label,
    text.slice(start, end),
  ]);
};

describe("an IBAN of any length", () => {
  /** The example numbers of the public IBAN registry. */
  const IBANS = [
    "NO93 8601 1117 947",
    "BE68 5390 0754 7034",
    "DK50 0040 0440 1162 43",
    "NL91 ABNA 0417 1643 00",
    "AT61 1904 3002 3457 3201",
    "CH93 0076 2011 6238 5295 7",
    "DE89 3704 0044 0532 0130 00",
    "CZ65 0800 0000 1920 0014 5399",
    "SK31 1200 0000 1987 4263 7541",
    "IT60 X054 2811 1010 0000 0123 456",
    "FR14 2004 1010 0505 0001 3M02 606",
    "PL61 1090 1014 0000 0712 1981 2874",
  ] as const;

  test.each(LANGUAGES)("is one span in %s", async (language) => {
    const wrong: unknown[] = [];
    for (const iban of IBANS) {
      for (const written of [iban, iban.replaceAll(" ", "")]) {
        for (const text of [`IBAN\n${written}\nBIC`, `(${written})`]) {
          const found = await detect(language, text);
          if (
            !found.some(
              ([label, value]) => label === "iban" && value === written,
            )
          ) {
            wrong.push([text, found]);
          }
        }
      }
    }

    expect(wrong).toEqual([]);
  });

  test.each(LANGUAGES)(
    "may break the line behind its check digits, in %s",
    async (language) => {
      for (const iban of [
        "GB29\nNWBK 6016 1331 9268 19",
        "NL91\nABNA 0417 1643 00",
        "CZ65\n0800 0000 1920 0014 5399",
      ]) {
        expect(await detect(language, `IBAN ${iban}`)).toEqual([
          ["iban", iban],
        ]);
      }
      expect(
        await detect(language, "NL92\nABNA 0417 1643 00"),
      ).not.toContainEqual(["iban", "NL92\nABNA 0417 1643 00"]);
    },
  );

  test("survives a tax number of the same country above it", async () => {
    const iban = "BE68 5390 0754 7034";

    expect(await detect("en", `BE0456123456\n${iban}\nBIC`)).toContainEqual([
      "iban",
      iban,
    ]);
  });

  test.each([" ", ", ", "/", "; "])(
    "and the bank identifier behind it, joined with %j",
    async (separator) => {
      for (const [iban, code] of [
        ["CZ65 0800 0000 1920 0014 5399", "LIPACZPX"],
        ["BE68 5390 0754 7034", "LIPABEBBXXX"],
      ]) {
        const text = `${iban}${separator}${code}`;

        expect(await detect("cs", text)).toEqual([["iban", text]]);
      }
    },
  );

  test.each([
    " DATABASE",
    "; DATABASE",
    "/DATABASE",
    "\nDATABASE",
    "\nDOKLADEM",
    ") DATABASE",
    "“ DATABASE",
    ". DATABASE je veden",
  ])("leaves the word behind it readable: %j", async (rest) => {
    const iban = "CZ65 0800 0000 1920 0014 5399";

    expect(await detect("cs", `${iban}${rest}`)).toEqual([["iban", iban]]);
  });

  test("a short one with a wrong check digit is none", async () => {
    for (const text of [
      "NO94 8601 1117 947",
      "NO94 8601 1117 947 LIPANOPX",
      "BE69 5390 0754 7034",
    ]) {
      const labels = (await detect("en", text)).map(([label]) => label);

      expect(labels).not.toContain("iban");
    }
  });
});

describe("a bank identifier code", () => {
  test.each([
    "SWIFT",
    "BIC",
    "SWIFT/BIC",
    "BIC/SWIFT",
    "BIC (SWIFT)",
    "SWIFT code",
    "SWIFT kód",
    "BIC kód banky",
  ])("is found behind %s", async (label) => {
    for (const separator of [" ", ": ", ":\n"]) {
      for (const code of ["LIPACZPX", "LIPACZPPXXX", "lipaczpx"]) {
        expect(await detect("cs", `${label}${separator}${code}, dále`)).toEqual(
          [["bank account number", code]],
        );
      }
    }
  });
});

describe("a phone number", () => {
  test.each(LANGUAGES)(
    "keeps the trunk zero in brackets, in %s",
    async (language) => {
      const wrong: unknown[] = [];
      for (const phone of [
        "+43(0)1 2345 678",
        "+43 (0)1 2345 678",
        "+49 (0)30/1234567-12",
        "+43(0)1/2345678",
        "0043(0)1 2345678",
      ]) {
        const found = await detect(language, `(${phone})`);
        if (found.length !== 1 || found[0]?.[1] !== phone) {
          wrong.push([phone, found]);
        }
      }

      expect(wrong).toEqual([]);
    },
  );

  test.each(["601 234 567", "601234567", "555000000"])(
    "alone on its line is no company number: %s",
    async (phone) => {
      expect(
        await detect("cs", `v zastoupení\n\n${phone}\n\nBRNO`),
      ).toContainEqual(["phone number", phone]);
    },
  );
});

describe("an e-mail address with a stray space", () => {
  test.each([
    "jan.novak @example.cz",
    "jan.novak@ example.cz",
    "jan.novak@example. cz",
    "jan.novak@example,cz",
    "jan. novak@example.cz",
  ])("%s", async (email) => {
    for (const language of ["cs", "sk"] as const) {
      expect(await detect(language, `e-mail: ${email}, dále`)).toEqual([
        ["email address", email],
      ]);
    }
  });

  test("a handle behind a word is none", async () => {
    const labels = (await detect("cs", "pište nám @lipa, děkujeme")).map(
      ([label]) => label,
    );

    expect(labels).not.toContain("email address");
  });
});

describe("a data box address without a digit", () => {
  const LABELS = [
    "ID datové schránky",
    "ID DS",
    "IDDS",
    "IS DS",
    "adresa datové schránky",
    "identifikátor datové schránky",
  ] as const;

  test("is found behind every label", async () => {
    const wrong: unknown[] = [];
    for (const label of LABELS) {
      for (const [separator, ids] of [
        [" ", ["abcd2ef"]],
        [": ", ["abcdefg", "abcd2ef"]],
        [":", ["abcdefg", "abcd2ef"]],
        [":\n", ["abcdefg", "abcd2ef"]],
      ] as const) {
        for (const id of ids) {
          const found = await detect(
            "cs",
            `${label}${separator}${id}\nzastoupená`,
          );
          if (!found.some(([, value]) => value === id)) {
            wrong.push([label, separator, id, found]);
          }
        }
      }
    }

    expect(wrong).toEqual([]);
  });

  test.each([
    "ID datové schránky uvedené níže",
    "ID datové schránky kterou",
    "ID datové schránky subjekt uvede",
    "datová schránka zadavatele",
    "ID datové schránky: uvedena níže",
    "ID datové schránky: viz (abcdefg)",
    "ID datové schránky.\nabcdefg",
  ])("%s names none", async (text) => {
    expect(await detect("cs", text)).toEqual([]);
  });
});
