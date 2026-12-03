// One ESLint configuration for every TypeScript package. Each package runs `eslint .` in its own
// folder; ESLint finds this file by walking up.
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/dist/**", "**/.next/**", "apps/web/.wrangler/**", "**/out/**", "**/coverage/**", "**/.turbo/**", "apps/web/public/globe/worker-*.js"] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
  },
);
