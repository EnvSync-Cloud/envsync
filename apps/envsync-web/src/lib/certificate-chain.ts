import { X509Certificate } from "node:crypto";

const PEM = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

export const splitCertificates = (text: string) => text.match(PEM) ?? [];

/** A certificate, then the one that signed it, and so on up to the root. */
export function chainOf(pem: string, authorities: string) {
  const known = splitCertificates(authorities).map((one) => new X509Certificate(one));
  const chain = splitCertificates(pem).slice(0, 1);
  let last = chain[0] ? new X509Certificate(chain[0]) : undefined;
  while (last && last.subject !== last.issuer) {
    const next = known.find((one) => last!.checkIssued(one));
    if (!next) break;
    chain.push(next.toString().trim());
    last = next;
  }
  return chain.join("\n");
}
