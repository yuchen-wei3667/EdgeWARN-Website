import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // eslint-plugin-react (from eslint-config-next) cannot detect the React version under ESLint 10.
  { settings: { react: { version: "19.3" } } },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".kilo/**",
    // Copied from node_modules by scripts/copy-maplibre-worker.mjs (gitignored).
    "public/maplibre/**",
  ]),
  {
    rules: {
      // Use debugLog (src/utils/helpers/debug.ts) instead of raw
      // console.log/debug so logging is stripped from production builds.
      "no-console": ["warn", { allow: ["warn", "error"] }],
      // `const { dropped, ...rest } = x` is how a key is left out of a copy.
      "@typescript-eslint/no-unused-vars": ["warn", { ignoreRestSiblings: true }],
    },
  },
  {
    // The debug util is the sanctioned console wrapper.
    files: ["src/utils/helpers/debug.ts"],
    rules: {
      "no-console": "off",
    },
  },
  {
    // Command-line scripts report on stdout; they never ship in a bundle.
    files: ["scripts/**"],
    rules: {
      "no-console": "off",
    },
  },
]);

export default eslintConfig;
