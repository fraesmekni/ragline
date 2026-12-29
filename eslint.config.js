// @ts-check
import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["dist/", "coverage/", "node_modules/", "docs/", "docs-api/"],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      // Security: no code from strings, ever.
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      // Security: no dynamic module loading. Every import is static and auditable.
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.name='require']",
          message: "Use static ESM imports; dynamic require is not allowed.",
        },
        {
          selector: "ImportExpression[source.type!='Literal']",
          message: "Dynamic import() must use a string literal.",
        },
      ],
      // Never log from library code: it can leak keys or document text.
      "no-console": "error",
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
  {
    // Examples, scripts and the app generator are allowed to print.
    files: ["examples/**", "scripts/**", "packages/create-ragline-app/**"],
    rules: { "no-console": "off" },
  },
  {
    // The generated app's components run in the browser.
    files: ["packages/create-ragline-app/template/**"],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  {
    // The demo's chat page runs in the browser.
    files: ["examples/**/public/**"],
    languageOptions: { globals: { ...globals.browser } },
  },
  prettier,
);
