const BLOCK =
  /^-----BEGIN PGP SIGNED MESSAGE-----\r?\n(?:[^\r\n]+\r?\n)*\r?\n([\s\S]*?)\r?\n-----BEGIN PGP SIGNATURE-----/;

/** Clear signing doesn't cover line endings, or spaces at the end of a line. */
const lines = (text: string) => text.split(/\r?\n/).map((line) => line.trimEnd());

/** The text inside a clear-signed message, or null for a signature that stands on its own. */
export function clearSignedText(signature: string) {
  const [, text] = BLOCK.exec(signature.trim()) ?? [];
  // A line that starts with a dash is written as "- -".
  return text === undefined ? null : text.replace(/^- /gm, "");
}

export const sameText = (a: string, b: string) => lines(a).join("\n") === lines(b).join("\n");
