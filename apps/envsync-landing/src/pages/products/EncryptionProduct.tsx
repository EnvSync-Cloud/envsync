import { ProductPage, Stage } from "@/pages/products/ProductPage";

const rows = [
  ["At rest", "envelope"],
  ["Member key", "wrapped"],
  ["On the wire", "TLS"],
];

export function EncryptionProduct() {
  return (
    <ProductPage
      path="/oss/encryption"
      chip="Encryption"
      title="One secret. Three states."
      lead="DATABASE_URL is an envelope at rest, the member key that opens org material is wrapped, and the API speaks TLS."
      points={[
        { title: "Envelope", body: "The API asks miniKMS before the value is written." },
        { title: "Wrapped member key", body: "The managed member private key is not stored raw." },
        { title: "TLS", body: "The API and miniKMS are reached over TLS." },
      ]}
      diagram={
        <ol className="grid gap-3 md:grid-cols-3">
          {rows.map(([where, detail], index) => (
            <li key={where} className="rounded-lg border border-border px-4 py-5">
              <p className="font-mono text-[12px] text-muted-foreground">0{index + 1} · DATABASE_URL</p>
              <p className="mt-3 text-[15px] font-medium text-foreground">{where}</p>
              <p className="mt-1 font-mono text-[13px] text-accent-ink">{detail}</p>
            </li>
          ))}
        </ol>
      }
      stage={
        <Stage
          tabs={[{ id: "states", label: "DATABASE_URL" }]}
          active="states"
          onSelect={() => undefined}
          file="billing · DATABASE_URL"
          railTitle="The value is not shown"
          railBody="The panel names the state. It does not print the secret."
        >
          <ul className="divide-y divide-border border-y border-border font-mono text-[13px]">
            {rows.map(([where, detail]) => (
              <li key={where} className="flex justify-between gap-4 py-2">
                <span>{where}</span>
                <span className="text-accent-ink">{detail}</span>
              </li>
            ))}
          </ul>
        </Stage>
      }
      jobs={[
        { title: "A write", body: "The value is sealed before Postgres stores it." },
        { title: "A member key", body: "Opening managed key material requires the wrap, not a raw blob." },
        { title: "A pull", body: "The decrypted value travels over TLS to the CLI." },
        { title: "A certificate key", body: "A CSR path never sends the private key in." },
      ]}
    />
  );
}
