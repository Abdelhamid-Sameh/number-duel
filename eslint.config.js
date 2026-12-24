import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", ".wrangler", "test-results", "playwright-report", ".github", "src/client/sw.js", "eslint.config.js", "reference-game.html"] },
  ...tseslint.configs.recommended,
  {
    files: ["src/client/**"],
    ...reactHooks.configs.flat.recommended,
  },
  {
    // The project's own rules (SPEC.md 4.2, 4.3 and T8), checked by a machine instead of by memory.
    files: ["src/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: "Never inject HTML (T8)." },
      ],
    },
  },
  {
    files: ["src/shared/**"],
    rules: { "no-restricted-globals": ["error", "Date", "crypto", "fetch", "setTimeout", "setInterval"] },
  },
  {
    files: ["src/server/**"],
    rules: { "no-restricted-globals": ["error", "setTimeout", "setInterval"] },
  },
);
