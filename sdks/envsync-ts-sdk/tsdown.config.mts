import MagicString from "magic-string";
import { defineConfig } from "tsdown";

// Matches `let X; (function(_X) { ... })(X || (X = {}));` at the top level of a chunk.
const namespacePattern =
  /^let (\w+);\n\(function\((\w+)\) \{\n[\s\S]*?^(\}\)\(\1 \|\| \(\1 = \{\}\)\);)$/gm;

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
        const edited = new MagicString(code);
        for (const match of code.matchAll(namespacePattern)) {
          const [text, name, param, tail] = match;
          const semicolon = match.index + `let ${name}`.length;
          const end = match.index + text.length;
          edited.overwrite(semicolon, semicolon + 1, " =");
          edited.appendLeft(semicolon + 2, "/* @__PURE__ */ ");
          edited.overwrite(end - tail.length, end, `return ${param}; })({});`);
        }
        return { code: edited.toString(), map: edited.generateMap({ hires: "boundary" }) };
      },
    },
  ],
});
