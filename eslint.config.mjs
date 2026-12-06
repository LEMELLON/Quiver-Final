import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

// Invariant: apps/web talks only to Project 1, apps/admin only to Project 2
const forbid = (path) => ({ "no-restricted-imports": ["error", { paths: [{ name: path, message: "Cross-project DB access is forbidden between operational and warehouse clients." }] }] });

export default [
  { ignores: ["**/node_modules/**", "**/.turbo/**", "**/.vercel/**", "archive/**", "packages/db/src/*.types.ts", "packages/doc-ingest/reference/**", "apps/*/vendor/**", "apps/web/js/vendor/**", "apps/web/ocr/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ["apps/*/js/**/*.js"], languageOptions: { sourceType: "module", globals: globals.browser } },
  { files: ["apps/*/api/**/*.js", "packages/**", "supabase/**"], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  { files: ["apps/web/**"], rules: forbid("@quiver/db/warehouse") },
  { files: ["apps/admin/**"], rules: forbid("@quiver/db/operational") },
];
