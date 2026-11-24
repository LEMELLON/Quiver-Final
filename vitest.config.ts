import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["{apps,packages}/**/*.test.{ts,tsx}", "supabase/**/functions/**/*.test.ts"], exclude: ["**/node_modules/**", "**/.next/**"] },
});
