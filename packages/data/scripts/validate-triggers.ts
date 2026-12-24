/**
 * Build-time validation for trigger v2 config files.
 * Ensures all JSON configs conform to the schema
 * before the data package is published.
 *
 * Usage: bun run scripts/validate-triggers.ts
 */

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const VALID_STRATEGY_TYPES = new Set([
  "to-next-comma",
  "to-end-of-line",
  "n-words",
  "company-id-value",
  "address",
  "match-pattern",
]);

const VALID_VALIDATION_TYPES = new Set([
  "starts-uppercase",
  "min-length",
  "max-length",
  "no-digits",
  "has-digits",
  "matches-pattern",
  "valid-id",
]);

// Allow-list of named ID validators implemented by the
// runtime. Keep in sync with `ValidIdValidator` in
// packages/anonymize/src/types.ts.
const VALID_ID_VALIDATORS = new Set(["br.cpf", "br.cnpj", "us.rtn"]);

const VALID_EXTENSIONS = new Set([
  "add-colon",
  "add-trailing-space",
  "add-colon-space",
  "normalize-spaces",
]);

type ValidationError = {
  file: string;
  groupIndex: number;
  message: string;
};

const validateFile = async (filePath: string): Promise<ValidationError[]> => {
  const errors: ValidationError[] = [];
  const fileName = filePath.split("/").pop() ?? filePath;

  let raw: string;
  try {
    raw = await readFile(filePath, "utf-8");
  } catch {
    errors.push({
      file: fileName,
      groupIndex: -1,
      message: `Failed to read file`,
    });
    return errors;
  }

  let groups: unknown[];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      errors.push({
        file: fileName,
        groupIndex: -1,
        message: `Top-level value must be an array`,
      });
      return errors;
    }
    groups = parsed;
  } catch {
    errors.push({
      file: fileName,
      groupIndex: -1,
      message: `Invalid JSON`,
    });
    return errors;
  }

  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    if (typeof group !== "object" || group === null || Array.isArray(group)) {
      errors.push({
        file: fileName,
        groupIndex: i,
        message: `Group must be an object`,
      });
      continue;
    }

    const g = group as Record<string, unknown>;

    // Required: triggers (string[])
    if (!Array.isArray(g.triggers) || g.triggers.length === 0) {
      errors.push({
        file: fileName,
        groupIndex: i,
        message: `"triggers" must be a non-empty array`,
      });
    } else {
      for (const t of g.triggers) {
        if (typeof t !== "string" || t.length === 0) {
          errors.push({
            file: fileName,
            groupIndex: i,
            message: `Each trigger must be a non-empty string`,
          });
          break;
        }
      }
    }

    // Required: label (string)
    if (typeof g.label !== "string" || g.label.length === 0) {
      errors.push({
        file: fileName,
        groupIndex: i,
        message: `"label" must be a non-empty string`,
      });
    }

    // Required: strategy
    if (typeof g.strategy !== "object" || g.strategy === null) {
      errors.push({
        file: fileName,
        groupIndex: i,
        message: `"strategy" must be an object`,
      });
    } else {
      const s = g.strategy as Record<string, unknown>;
      if (!VALID_STRATEGY_TYPES.has(s.type as string)) {
        errors.push({
          file: fileName,
          groupIndex: i,
          message: `Invalid strategy type: "${String(s.type)}"`,
        });
      }
      if (
        s.type === "n-words" &&
        (typeof s.count !== "number" || s.count < 1)
      ) {
        errors.push({
          file: fileName,
          groupIndex: i,
          message: `n-words strategy requires count >= 1`,
        });
      }
      if (
        s.type === "address" &&
        s.maxChars !== undefined &&
        (typeof s.maxChars !== "number" || s.maxChars < 1)
      ) {
        errors.push({
          file: fileName,
          groupIndex: i,
          message: `address strategy maxChars must be >= 1`,
        });
      }
      if (s.type === "match-pattern") {
        if (typeof s.pattern !== "string" || s.pattern.length === 0) {
          errors.push({
            file: fileName,
            groupIndex: i,
            message: `match-pattern strategy requires a non-empty pattern`,
          });
        } else {
          try {
            new RegExp(s.pattern, typeof s.flags === "string" ? s.flags : "");
          } catch (err) {
            errors.push({
              file: fileName,
              groupIndex: i,
              message: `match-pattern strategy has invalid regex: ${
                err instanceof Error ? err.message : String(err)
              }`,
            });
          }
        }
        if (s.flags !== undefined && typeof s.flags !== "string") {
          errors.push({
            file: fileName,
            groupIndex: i,
            message: `match-pattern strategy flags must be a string`,
          });
        }
      }
    }

    // Optional: extensions
    if (g.extensions !== undefined) {
      if (!Array.isArray(g.extensions)) {
        errors.push({
          file: fileName,
          groupIndex: i,
          message: `"extensions" must be an array`,
        });
      } else {
        for (const ext of g.extensions) {
          if (!VALID_EXTENSIONS.has(ext as string)) {
            errors.push({
              file: fileName,
              groupIndex: i,
              message: `Invalid extension: "${ext}"`,
            });
          }
        }
      }
    }

    // Optional: validations
    if (g.validations !== undefined) {
      if (!Array.isArray(g.validations)) {
        errors.push({
          file: fileName,
          groupIndex: i,
          message: `"validations" must be an array`,
        });
      } else {
        for (const val of g.validations) {
          if (typeof val !== "object" || val === null) {
            errors.push({
              file: fileName,
              groupIndex: i,
              message: `Each validation must be an object`,
            });
            continue;
          }
          const v = val as Record<string, unknown>;
          if (!VALID_VALIDATION_TYPES.has(v.type as string)) {
            errors.push({
              file: fileName,
              groupIndex: i,
              message: `Invalid validation type: "${String(v.type)}"`,
            });
          }
          if (v.type === "min-length") {
            if (typeof v.min !== "number" || v.min < 1) {
              errors.push({
                file: fileName,
                groupIndex: i,
                message: `min-length requires "min" to be a number >= 1`,
              });
            }
          }
          if (v.type === "max-length") {
            if (typeof v.max !== "number" || v.max < 1) {
              errors.push({
                file: fileName,
                groupIndex: i,
                message: `max-length requires "max" to be a number >= 1`,
              });
            }
          }
          if (v.type === "matches-pattern") {
            if (typeof v.pattern !== "string") {
              errors.push({
                file: fileName,
                groupIndex: i,
                message: `matches-pattern requires "pattern" string`,
              });
            } else {
              const flags = typeof v.flags === "string" ? v.flags : "";
              if (/[gy]/.test(flags)) {
                errors.push({
                  file: fileName,
                  groupIndex: i,
                  message:
                    `matches-pattern: "g" and "y" ` +
                    `flags are not allowed (regex ` +
                    `is shared and stateful)`,
                });
              }
              try {
                new RegExp(v.pattern, flags || undefined);
              } catch (err) {
                errors.push({
                  file: fileName,
                  groupIndex: i,
                  message:
                    `Invalid regex pattern or flags: ` +
                    `"${v.pattern}"` +
                    (flags ? ` (flags: "${flags}")` : "") +
                    (err instanceof Error ? `: ${err.message}` : ""),
                });
              }
            }
          }
          if (v.type === "valid-id") {
            if (
              typeof v.validator !== "string" ||
              !VALID_ID_VALIDATORS.has(v.validator)
            ) {
              errors.push({
                file: fileName,
                groupIndex: i,
                message:
                  `valid-id requires "validator" to be ` +
                  `one of: ${[...VALID_ID_VALIDATORS].join(", ")} ` +
                  `(got: ${JSON.stringify(v.validator)})`,
              });
            }
          }
        }
      }
    }
  }

  // Intra-file duplicate trigger detection.
  // Warn when the same base trigger string appears in
  // multiple groups with different strategies or labels,
  // which causes double-extraction at runtime.
  // NOTE: only checks base triggers, not extension-
  // generated variants. Extension-generated conflicts
  // (e.g., group A "test" + add-colon vs group B
  // "test:") are caught at runtime by
  // buildTriggerPatterns' duplicate warning.
  const triggerIndex = new Map<
    string,
    { groupId: string; strategy: string; label: string; pattern: unknown }
  >();
  for (const [i, group] of groups.entries()) {
    // group is Record<string, unknown> from JSON parse
    const g = group as Record<string, unknown>;
    const stratObj = g.strategy;
    const strategy =
      typeof stratObj === "object" && stratObj !== null && "type" in stratObj
        ? String((stratObj as Record<string, unknown>).type)
        : "unknown";
    const pattern =
      typeof stratObj === "object" && stratObj !== null && "pattern" in stratObj
        ? stratObj.pattern
        : undefined;
    const label = typeof g.label === "string" ? g.label : "unknown";
    const gid = typeof g.id === "string" ? g.id : `group[${i}]`;
    const triggers = Array.isArray(g.triggers) ? (g.triggers as unknown[]) : [];
    // Detect intra-group duplicates (copy-paste errors)
    const groupSeen = new Set<string>();
    for (const t of triggers) {
      if (typeof t === "string") {
        const lc = t.toLowerCase();
        if (groupSeen.has(lc)) {
          errors.push({
            file: fileName,
            groupIndex: i,
            message: `Duplicate trigger "${t}" within group "${gid}"`,
          });
        }
        groupSeen.add(lc);
      }
    }
    for (const t of triggers) {
      if (typeof t !== "string") continue;
      const key = t.toLowerCase();
      const prev = triggerIndex.get(key);
      if (prev !== undefined) {
        const stratDiff = prev.strategy !== strategy;
        // "sp. zn." opens both a court file and a register entry. Two groups
        // may share a phrase when each reads its own shape of the value.
        const shapeDecides =
          strategy === "match-pattern" &&
          prev.strategy === "match-pattern" &&
          prev.pattern !== pattern;
        const labelDiff = prev.label !== label && !shapeDecides;
        if (stratDiff || labelDiff) {
          errors.push({
            file: fileName,
            groupIndex: i,
            message:
              `Duplicate trigger "${t}" also in ` +
              `"${prev.groupId}"` +
              (stratDiff
                ? ` (strategy: "${prev.strategy}" vs "${strategy}")`
                : "") +
              (labelDiff ? ` (label: "${prev.label}" vs "${label}")` : ""),
          });
        }
      }
      triggerIndex.set(key, {
        groupId: gid,
        strategy,
        label,
        pattern,
      });
    }
  }

  return errors;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Problems of a word list that must hold distinct, trimmed strings. */
const wordListErrors = (path: string, value: unknown): string[] => {
  if (!Array.isArray(value) || value.length === 0) {
    return [`${path} must be a non-empty array`];
  }
  const seen = new Set<string>();
  const errors: string[] = [];
  for (const word of value) {
    if (typeof word !== "string" || word.length === 0 || word !== word.trim()) {
      errors.push(`${path} must hold trimmed, non-empty strings`);
      continue;
    }
    if (seen.has(word)) errors.push(`${path} repeats "${word}"`);
    seen.add(word);
  }
  return errors;
};

const unknownLanguageErrors = (
  path: string,
  languages: Record<string, unknown>,
  known: ReadonlySet<string>,
): string[] =>
  Object.keys(languages)
    .filter((language) => !known.has(language))
    .map((language) => `${path} names "${language}", which has no triggers`);

/** Case forms of label phrases: a form may belong to one paradigm only. */
const inflectionErrors = (
  data: unknown,
  known: ReadonlySet<string>,
): string[] => {
  if (!isRecord(data) || !isRecord(data.languages)) {
    return [`"languages" must be an object`];
  }
  const errors = unknownLanguageErrors("languages", data.languages, known);
  for (const [language, entry] of Object.entries(data.languages)) {
    if (!isRecord(entry) || !Array.isArray(entry.phrases)) {
      errors.push(`${language}.phrases must be an array`);
      continue;
    }
    errors.push(...wordListErrors(`${language}.numberWords`, entry.numberWords));
    const headOf = new Map<string, number>();
    for (const [index, forms] of entry.phrases.entries()) {
      const path = `${language}.phrases[${index}]`;
      const formErrors = wordListErrors(path, forms);
      errors.push(...formErrors);
      if (formErrors.length > 0 || !Array.isArray(forms)) continue;
      const citation = String(forms.at(0));
      const other = headOf.get(citation);
      if (other !== undefined) {
        errors.push(`${path} repeats the head of phrases[${other}]`);
      }
      headOf.set(citation, index);
    }
  }
  return errors;
};

const PERSON_CLUE_LISTS = [
  "personLabels",
  "partyLabels",
  "connectors",
  "personalData",
  "surnameEndings",
  "commonEndings",
  "commonWords",
  "places",
] as const;

const personClueErrors = (
  data: unknown,
  known: ReadonlySet<string>,
): string[] => {
  if (!isRecord(data) || !isRecord(data.weights) || !isRecord(data.languages)) {
    return [`"weights" and "languages" must be objects`];
  }
  const errors = unknownLanguageErrors("languages", data.languages, known);
  if (!Number.isInteger(data.threshold) || Number(data.threshold) < 1) {
    errors.push(`"threshold" must be a positive integer`);
  }
  for (const [clue, weight] of Object.entries(data.weights)) {
    if (!Number.isInteger(weight) || weight === 0) {
      errors.push(`weights.${clue} must be a non-zero integer`);
    }
  }
  for (const [language, entry] of Object.entries(data.languages)) {
    if (!isRecord(entry)) {
      errors.push(`${language} must be an object`);
      continue;
    }
    for (const list of PERSON_CLUE_LISTS) {
      errors.push(...wordListErrors(`${language}.${list}`, entry[list]));
    }
  }
  return errors;
};

const labelQualifierErrors = (
  data: unknown,
  known: ReadonlySet<string>,
): string[] => {
  if (!isRecord(data) || !isRecord(data.labelQualifiers)) {
    return [`"labelQualifiers" must be an object`];
  }
  const { _comment, ...languages } = data.labelQualifiers;
  return [
    ...unknownLanguageErrors("labelQualifiers", languages, known),
    ...Object.entries(languages).flatMap(([language, words]) =>
      wordListErrors(`labelQualifiers.${language}`, words),
    ),
  ];
};

/** Config files that extend the triggers, with the check each must pass. */
const COMPANION_CHECKS = {
  "trigger-inflections.json": inflectionErrors,
  "trigger-support.json": labelQualifierErrors,
  "person-clues.json": personClueErrors,
} as const;

const main = async (): Promise<void> => {
  const configDir = join(import.meta.dir, "..", "config");
  const files = await readdir(configDir);
  const triggerFiles = files.filter(
    (f) => f.startsWith("triggers.") && f.endsWith(".json"),
  );

  if (triggerFiles.length === 0) {
    console.error("No trigger config files found");
    process.exit(1);
  }

  let totalErrors = 0;

  for (const file of triggerFiles) {
    const filePath = join(configDir, file);
    const errors = await validateFile(filePath);
    totalErrors += errors.length;

    if (errors.length > 0) {
      console.error(`\n${file}:`);
      for (const err of errors) {
        const loc = err.groupIndex >= 0 ? ` [group ${err.groupIndex}]` : "";
        console.error(`  ${loc} ${err.message}`);
      }
    } else {
      console.log(`  ${file}: OK`);
    }
  }

  const languages = new Set(
    triggerFiles.map((file) => file.slice("triggers.".length, -".json".length)),
  );
  for (const [file, check] of Object.entries(COMPANION_CHECKS)) {
    const data: unknown = JSON.parse(
      await readFile(join(configDir, file), "utf-8"),
    );
    const errors = check(data, languages);
    totalErrors += errors.length;
    if (errors.length === 0) {
      console.log(`  ${file}: OK`);
      continue;
    }
    console.error(`\n${file}:`);
    for (const message of errors) console.error(`  ${message}`);
  }

  if (totalErrors > 0) {
    console.error(`\n${totalErrors} error(s) found.`);
    process.exit(1);
  }

  console.log(`\nAll ${triggerFiles.length} trigger configs valid.`);
};

await main();
