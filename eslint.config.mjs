import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Invariant: apps/web talks only to Project 1, apps/admin only to Project 2
const forbid = (path) => ({ "no-restricted-imports": ["error", { paths: [{ name: path, message: "Cross-project DB access is forbidden (CLAUDE.md §4.2)." }] }] });

const config = [
  ...nextVitals,
  ...nextTs,
  { settings: { next: { rootDir: ["apps/web/", "apps/admin/"] } } },
  { files: ["apps/web/**"], rules: forbid("@quiver/db/warehouse") },
  { files: ["apps/admin/**"], rules: forbid("@quiver/db/operational") },
  { ignores: ["**/.next/**", "**/node_modules/**", "**/next-env.d.ts", "packages/db/src/*.types.ts", "apps/web/public/pdf/**", "apps/web/public/ocr/**"] },
];
export default config;
