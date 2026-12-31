import { KEY_LENGTH, keyPattern, VALUE_LENGTH } from "./keys";

export type DotenvLine = { line: number; key: string; value: string; problem: string | null };

const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t" };
const unescape = (text: string) => text.replace(/\\(.)/gs, (_, char: string) => ESCAPES[char] ?? char);

/** Finds the quote that closes the one `text` starts with, or -1. */
function closingQuote(text: string) {
  const quote = text[0];
  for (let index = 1; index < text.length; index++) {
    if (text[index] === "\\" && quote === '"') index++;
    else if (text[index] === quote) return index;
  }
  return -1;
}

function problemWith(key: string, value: string) {
  if (!keyPattern.test(key)) return "Not a valid key";
  if (key.length > KEY_LENGTH) return "Key is too long";
  if (!value.trim()) return "No value";
  return value.length > VALUE_LENGTH ? "Value is too long" : null;
}

/** Reads a .env file. Quoted values may span lines, as a private key does. */
export function parseDotenv(text: string): DotenvLine[] {
  const lines = text.split(/\r?\n/);
  const found: DotenvLine[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = index + 1;
    const content = lines[index]!.trim().replace(/^export\s+/, "");
    if (!content || content.startsWith("#")) continue;
    const equals = content.indexOf("=");
    if (equals < 0) {
      found.push({ line, key: content, value: "", problem: "No = on this line" });
      continue;
    }
    const key = content.slice(0, equals).trim();
    let value = content.slice(equals + 1).trim();
    if (/^["']/.test(value)) {
      let end = closingQuote(value);
      let last = index;
      let whole = value;
      while (end < 0 && last + 1 < lines.length) {
        whole += `\n${lines[++last]}`;
        end = closingQuote(whole);
      }
      // A quote that never closes is part of the value, and the lines after it stand alone.
      if (end > 0) {
        const inside = whole.slice(1, end);
        value = whole[0] === '"' ? unescape(inside) : inside;
        index = last;
      }
    } else value = value.replace(/(^|\s+)#.*$/, "");
    found.push({ line, key, value, problem: problemWith(key, value) });
  }
  return found;
}

function quoted(value: string) {
  if (!/[\s#"'\\$`]/.test(value)) return value;
  const escaped = value.replace(/(["\\$`])/g, "\\$1").replace(/\r/g, "\\r").replace(/\n/g, "\\n");
  return `"${escaped}"`;
}

export const writeDotenv = (rows: readonly { key: string; value: string }[]) =>
  rows.map(({ key, value }) => `${key}=${quoted(value)}`).join("\n");
