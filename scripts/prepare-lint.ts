import { $ } from "bun";

process.env["STLL_PREPARE_LINT"] = "1";
await $`bun run build:js`.cwd("packages/anonymize");
await $`bun run build`.cwd("packages/document-docx");
