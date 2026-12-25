/** Public bodies, schools, and cultural or care institutions by head word. */
import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { DEFAULT_ENTITY_LABELS } from "../constants";
import type { PipelineConfig } from "../types";
import { detectNative } from "./native-detect";

setDefaultTimeout(60_000);

type Language = "cs" | "sk";

const organizations = async (
  language: Language,
  text: string,
): Promise<string[]> => {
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
    workspaceId: "institution-names",
  };
  return (await detectNative(config, text))
    .filter(({ label }) => label === "organization")
    .map(({ start, end }) => text.slice(start, end));
};

/** One name through the cases a contract puts it in. */
const NAMES: Record<Language, readonly (readonly string[])[]> = {
  cs: [
    ["Ministerstvo kultury", "Ministerstva kultury", "Ministerstvem kultury"],
    [
      "Český statistický úřad",
      "Českého statistického úřadu",
      "Českým statistickým úřadem",
    ],
    [
      "Úřad pro ochranu osobních údajů",
      "Úřadu pro ochranu osobních údajů",
      "Úřadem pro ochranu osobních údajů",
    ],
    [
      "Městský úřad Kamenice",
      "Městského úřadu Kamenice",
      "Městským úřadem Kamenice",
      "Městskému úřadu v Kamenici",
    ],
    [
      "Magistrát města Horní Lhota",
      "Magistrátu města Horní Lhota",
      "Magistrátem města Horní Lhota",
    ],
    ["Gymnázium Dolní Lhota", "Gymnázia Dolní Lhota", "Gymnáziem Dolní Lhota"],
    [
      "Domov pro seniory Slunečnice",
      "Domova pro seniory Slunečnice",
      "Domovem pro seniory Slunečnice",
    ],
    [
      "Krajská knihovna Kamenice",
      "Krajské knihovny Kamenice",
      "Krajskou knihovnou Kamenice",
    ],
    [
      "Dvořákova krajská galerie",
      "Dvořákovy krajské galerie",
      "Dvořákovou krajskou galerií",
    ],
    ["Lesnická fakulta", "Lesnické fakulty", "Lesnickou fakultou"],
  ],
  sk: [
    ["Ministerstvo kultúry", "Ministerstva kultúry", "Ministerstvom kultúry"],
    ["Štatistický úrad", "Štatistického úradu", "Štatistickým úradom"],
    [
      "Mestský úrad Kamenica",
      "Mestského úradu Kamenica",
      "Mestským úradom Kamenica",
    ],
    [
      "Gymnázium Dolná Lehota",
      "Gymnázia Dolná Lehota",
      "Gymnáziom Dolná Lehota",
    ],
    [
      "Domov pre seniorov Slnečnica",
      "Domova pre seniorov Slnečnica",
      "Domovom pre seniorov Slnečnica",
    ],
  ],
};

const SENTENCES: Record<Language, readonly ((name: string) => string)[]> = {
  cs: [
    (name) => `podle údajů, které uvádí ${name}, se cena mění`,
    (name) => `Objednatel:\n${name}\nzastoupený ředitelem`,
    (name) => `se zavazuje předat ${name} do 14 dnů`,
  ],
  sk: [
    (name) => `podľa údajov, ktoré uvádza ${name}, sa cena mení`,
    (name) => `Objednávateľ:\n${name}\nzastúpený riaditeľom`,
    (name) => `sa zaväzuje odovzdať ${name} do 14 dní`,
  ],
};

describe("an institution", () => {
  test.each(["cs", "sk"] as const)(
    "is found whole in every case form, in %s",
    async (language) => {
      const missed: unknown[] = [];
      for (const name of NAMES[language].flat()) {
        for (const sentence of SENTENCES[language]) {
          const names = await organizations(language, sentence(name));
          if (!names.includes(name)) missed.push([name, names]);
        }
      }
      expect(missed).toEqual([]);
    },
  );

  test.each([
    ["cs", "Úřad práce České republiky"],
    ["cs", "Česká asociace pojišťoven"],
    ["cs", "Základní škola J. K. Lípy"],
    ["cs", "Základní škola J.K. Lípy Dolní Lhota"],
    ["cs", "Nemocnice s poliklinikou Lhota"],
    ["cs", "Nemocnice Na Lipách"],
    ["cs", "Univerzity J. K. Lípy v Horní Lhotě"],
    ["sk", "Školská jedáleň Lehota"],
    ["sk", "Školskou jedálňou Lehota"],
    ["sk", "Ministerstva investícií, regionálneho rozvoja a informatizácie SR"],
    ["sk", "Ministerstva cestovného ruchu a športu SR"],
    ["sk", "Ministerstvo školstva, výskumu, vývoja a mládeže SR"],
    ["sk", "Základná škola"],
    ["sk", "Katastrálny úrad Lehota"],
    ["sk", "Stavebnému úradu"],
  ] as const)("is found whole in %s: %s", async (language, name) => {
    const [subject, prose] =
      language === "cs"
        ? ["smlouvu uzavírá", "zaplatí cenu. Smlouva končí."]
        : ["zmluvu uzatvára", "zaplatí cenu. Zmluva končí."];
    for (const text of [
      `${subject} ${name}, která ${prose}`,
      `${subject} (${name}) a ${prose}`,
      `${subject} „${name}“ a ${prose}`,
      `${subject}\n${name}\n${prose}`,
      `${subject} ${name}. Smlouva končí.`,
    ]) {
      expect(await organizations(language, text)).toEqual([name]);
    }
  });

  test.each([
    "Základní škola a Mateřská škola Dolní Lhota",
    "Lipová střední škola zemědělská, Dolní Lhota, příspěvková organizace",
    "Lipová střední škola zemědělská, Dolní Lhota, příspěvková\norganizace",
    "Základní škola speciální, Dolní Lhota, Lipová 12, příspěvková organizace",
    "Dům sociálních služeb Kamenice, příspěvková organizace",
    "Domov Kamenice, poskytovatel sociálních služeb",
    "Správa a údržba silnic Lhoteckého kraje",
    "ZŠ a MŠ Dolní Lhota",
  ])("keeps its town and legal status: %s", async (name) => {
    expect(await organizations("cs", `Strany:\n${name}\nzastoupená`)).toEqual([
      name,
    ]);
  });

  test.each([
    ["Katastrální úřad provede vklad.", "Katastrální úřad"],
    ["u Katastrálního úřadu požádá", "Katastrálního úřadu"],
    ["Městský úřad vydal povolení.", "Městský úřad"],
    ["podle Finančního úřadu dluží", "Finančního úřadu"],
    ["Mateřská škola je zavřená.", "Mateřská škola"],
    ["evidence, kterou vede Úřad práce, je", "Úřad práce"],
  ])("of a known kind needs no place: %s", async (text, name) => {
    expect(await organizations("cs", text)).toEqual([name]);
  });

  test.each([
    "Škola se zavazuje zaplatit Kupujícímu cenu.",
    "Příslušný úřad vydá rozhodnutí.",
    "Nemocnice poskytne Zhotoviteli součinnost.",
    "Veřejná knihovna je otevřena.",
    "Takovou školu nelze založit.",
    "Dům č. p. 12 stojí na pozemku.",
    "Domov je objekt bydlení.",
    "Ústav předá Poskytovateli data.",
    "Ústava zaručuje právo vlastnit majetek.",
    "Centrum pozemku tvoří zeleň.",
    "Obchodní centrum bude otevřeno.",
    "Správa majetku se řídí smlouvou.",
    "Správa nemovitosti je zajištěna Pronajímatelem.",
    "Správou silnic se rozumí jejich údržba.",
    "Běžná správa bytu náleží Nájemci.",
    "Služba bude poskytnuta Objednateli.",
    "Poštovní služby hradí Kupující.",
    "Bankovní služby poskytuje Dodavatel.",
    "Soubory jsou v MS Word a MS Excel.",
    "Balík MS Office a MS Teams hradí strana.",
    "Dodá 10 KS Monitor a 5 KS Notebook.",
    "OS pro Android je součástí dodávky.",
    "Uvedená fakulta předá data.",
    "Fakulta předá Objednateli data.",
    "Fakulta stanoví cenu.",
    "Nemocnice v České republice poskytují péči.",
    "Domov pro seniory v České republice je služba.",
    "Úřad obce Objednatel",
    "Škola Vám sdělí termín.",
  ])("is not read from an ordinary word: %s", async (text) => {
    expect(await organizations("cs", text)).toEqual([]);
  });

  test.each([
    "Nemocnice v Slovenskej republike poskytujú služby.",
    "Úrad obce Objednávateľ",
    "Škola Vám oznámi termín.",
    "Uvedená fakulta odovzdá údaje.",
  ])("is not read from an ordinary Slovak word: %s", async (text) => {
    expect(await organizations("sk", text)).toEqual([]);
  });

  test.each([
    "MŠ Lhota",
    "MS v Praze",
    "KS Brno",
    "hlavní\nměsto Praha",
    "Krajská nemocnice Lhota",
  ])("needs no other word in the text: %j", async (name) => {
    expect(await organizations("cs", `platí ${name}, dále`)).toEqual([name]);
  });

  test("of a known kind is no name where it only opens a sentence", async () => {
    const text =
      "Zápis se koná v dubnu. Mateřská škola je právnickou osobou. Okresní úřad v sídle kraje odvolání postoupí.";

    expect(await organizations("cs", text)).toEqual([]);
  });

  test.each([
    ["cs", "§ 10\nStavební úřad rozhodne do 30 dnů."],
    ["cs", "Smlouva\na) Stavební úřad rozhodne."],
    ["cs", "Smlouva\n- Základní škola zajistí dozor."],
    ["cs", "Rozhodnutí: Stavební úřad rozhodne."],
    ["sk", "§ 10\nStavebný úrad rozhodne do 30 dní."],
    ["cs", "Dodá 50 KS v Praze."],
  ] as const)(
    "of a known kind is no name at the start of a paragraph in %s: %j",
    async (language, text) => {
      expect(await organizations(language, text)).toEqual([]);
    },
  );

  test("of a known kind may open a sentence once its full name is known", async () => {
    const text =
      "Smlouva se uzavírá s Mateřskou školou Kamenice. Mateřská škola uhradí cenu.";

    expect(await organizations("cs", text)).toEqual([
      "Mateřskou školou Kamenice",
      "Mateřská škola",
    ]);
  });

  test("does not take the sentence behind its head word", async () => {
    const text =
      "Žadatelem je univerzita podle zákona o vysokých školách, která žádá.";

    expect(await organizations("cs", text)).toEqual([]);
  });

  test("ends before a title and starts behind a noun", async () => {
    const text =
      "Rozhodnutí Okresního úřadu v Kamenici převzal za Městský úřad Kamenice Mgr. Jan Novák.";

    expect(await organizations("cs", text)).toEqual([
      "Okresního úřadu v Kamenici",
      "Městský úřad Kamenice",
    ]);
  });
});

test("a legal status above an address takes no name from it", async () => {
  for (const status of ["příspěvková organizace", "základní škola"]) {
    const text = `${status}\nlipová 12, 602 00 Brno`;

    expect((await organizations("cs", text)).join()).not.toContain("lipová");
  }
});

describe("an acronym defined behind an organization", () => {
  test.each([
    "Alfa Beta, a.s. (dále jen „XYZ“)",
    "Alfa Beta, a.s. (dále jen XYZ)",
    "Galerie hlavního města Lhoty (GHML)",
  ])("stands for it later: %s", async (definition) => {
    const acronym = definition.includes("XYZ") ? "XYZ" : "GHML";
    const text = `${definition} uzavírá smlouvu. Zároveň ${acronym} platí cenu.`;
    const later = text.lastIndexOf(acronym);
    const config = await organizations("cs", text);

    expect(config.filter((name) => name === acronym)).toHaveLength(2);
    expect(later).toBeGreaterThan(0);
  });

  test("needs the definition right behind the name", async () => {
    const text =
      "Alfa Beta, a.s. dodá přístroj podle normy (dále jen „XYZ“). Tedy XYZ platí.";

    expect(await organizations("cs", text)).not.toContain("XYZ");
  });

  test("a bracket alone defines nothing without matching letters", async () => {
    const text = "Alfa Beta, a.s. (DPH) platí a DPH odvede.";

    expect(await organizations("cs", text)).not.toContain("DPH");
  });

  test("a word in small letters names the kind, not the institution", async () => {
    const text =
      "Městský úřad Kamenice (dále jen „úřad“) sdělil, že jiný úřad rozhodl.";

    expect(await organizations("cs", text)).toEqual(["Městský úřad Kamenice"]);
  });
});
