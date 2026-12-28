import { useState } from "react";
import { Flow, ProductPage, Stage } from "@/pages/products/ProductPage";

export function MinikmsProduct() {
  const [tab, setTab] = useState<"encrypt" | "decrypt">("encrypt");
  const encrypting = tab === "encrypt";
  return (
    <ProductPage
      path="/oss/minikms"
      chip="miniKMS"
      title="A name goes in. An envelope comes out."
      lead="The API talks to miniKMS. You do not. Reading the value back requires the org session."
      points={[
        { title: "Envelope", body: "DATABASE_URL is sealed for the billing org before it is stored." },
        { title: "Session", body: "Decrypt fails closed when the org session is missing or expired." },
        { title: "Same engine for certs", body: "The org CA that signs leaves is this service." },
      ]}
      diagram={<Flow steps={[
        { label: "DATABASE_URL", detail: "the name" },
        { label: "Envelope", detail: "sealed for billing", hold: true },
        { label: "Session", detail: "required to read" },
      ]} />}
      stage={
        <Stage
          tabs={[{ id: "encrypt", label: "encrypt" }, { id: "decrypt", label: "decrypt" }]}
          active={tab}
          onSelect={(id) => setTab(id as "encrypt" | "decrypt")}
          file={encrypting ? "KMSService/Encrypt" : "KMSService/Decrypt"}
          railTitle={encrypting ? "Sealed for billing" : "No session, no value"}
          railBody={encrypting ? "The name goes in. The stored form is an envelope. The value is not on this page." : "Without the org session the call is unauthenticated. The value stays sealed."}
        >
          <ul className="divide-y divide-border border-y border-border font-mono text-[13px]">
            <li className="flex justify-between py-2"><span>name</span><span>DATABASE_URL</span></li>
            <li className="flex justify-between py-2"><span>result</span><span className="text-accent-ink">{encrypting ? "sealed for billing" : "UNAUTHENTICATED"}</span></li>
          </ul>
        </Stage>
      }
      jobs={[
        { title: "A secret write", body: "The API encrypts, then Postgres stores the envelope." },
        { title: "A secret read", body: "The API decrypts with the org session, then the role check still applies." },
        { title: "A dead session", body: "Decrypt does not run anonymously." },
        { title: "A certificate", body: "The same service signs the org CA leaf." },
      ]}
    />
  );
}
