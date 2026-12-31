/** Strict policy. No unsafe-inline, unsafe-eval, or wildcard script/connect sources. */
export function strictContentSecurityPolicy(input: {
  scriptHashes?: string[];
  connectSrc: string[];
}): string {
  const scripts = ["'self'", ...(input.scriptHashes ?? [])].join(" ");
  const connect = ["'self'", ...input.connectSrc].join(" ");
  return [
    "default-src 'self'",
    `script-src ${scripts}`,
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src ${connect}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join("; ");
}

export function scriptHashes(html: string): string[] {
  const hashes: string[] = [];
  const pattern = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
  for (const match of html.matchAll(pattern)) {
    const body = match[1] ?? "";
    if (!body) continue;
    hashes.push(`'sha256-${sha256Base64(body)}'`);
  }
  return hashes;
}

function sha256Base64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  const digest = new Bun.CryptoHasher("sha256").update(bytes).digest("base64");
  return digest;
}
