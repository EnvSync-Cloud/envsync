import { defineConfig } from "tsdown";

// Matches `let X; (function(_X) { ... })(X || (X = {}));` at the top level of a chunk.
const namespacePattern =
  /^let (\w+);\n\(function\((\w+)\) \{\n([\s\S]*?)^\}\)\(\1 \|\| \(\1 = \{\}\)\);$/gm;

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["cjs", "esm"],
  platform: "neutral",
  fixedExtension: false,
  sourcemap: true,
  dts: true,
  plugins: [
    {
      // Generated namespaces only hold enums. Marking each one pure lets apps drop those they don't use.
      name: "pure-enum-namespaces",
      renderChunk(code, chunk) {
        if (!/\.m?js$/.test(chunk.fileName)) return null;
        // Line breaks stay where they were, so the source map still points at the right lines.
        return {
          code: code.replace(
            namespacePattern,
            "let $1 =\n/* @__PURE__ */ (function($2) {\n$3return $2; })({});",
          ),
          map: null,
        };
      },
    },
  ],
});
