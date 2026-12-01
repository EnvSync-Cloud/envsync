import { useState } from "react";
import { Flow, ProductPage, Stage } from "@/pages/products/ProductPage";

export function CertificatesProduct() {
  const [tab, setTab] = useState<"issue" | "csr">("issue");
  const issued = tab === "issue";
  return (
    <ProductPage
      path="/product/certificates"
      chip="Certificates"
      title="A leaf, or a key that never arrives."
      lead="The org CA can issue the leaf, or it can sign a CSR. The second path never receives the private key."
      points={[
        { title: "One org CA", body: "Member certs and service leaves come from the same intermediate." },
        { title: "Or a CSR", body: "The box generates the key. EnvSync returns a certificate." },
        { title: "Expiry is a column", body: "The list shows the date. A webhook fires before it passes." },
      ]}
      diagram={<Flow steps={[
        { label: "Org CA", detail: "signs" },
        { label: issued ? "Leaf" : "CSR", detail: issued ? "key issued once" : "key stays on the box", hold: !issued },
        { label: "Workload", detail: "presents the cert" },
      ]} />}
      stage={
        <Stage
          tabs={[{ id: "issue", label: "issue" }, { id: "csr", label: "csr" }]}
          active={tab}
          onSelect={(id) => setTab(id as "issue" | "csr")}
          file={issued ? "$ envsync cert issue --cn billing-api" : "$ envsync cert issue --csr payments-worker.csr --cn payments-worker"}
          railTitle={issued ? "Issued by the org CA" : "Private key stayed on the box"}
          railBody={issued ? "billing-api expires 12 Aug 2027. The leaf is in the inventory." : "payments-worker expires 02 Mar 2027. EnvSync stored the certificate, not the key."}
        >
          <ul className="divide-y divide-border border-y border-border font-mono text-[13px]">
            <li className="flex justify-between py-2"><span>name</span><span>{issued ? "billing-api" : "payments-worker"}</span></li>
            <li className="flex justify-between py-2"><span>kind</span><span className="text-accent-ink">{issued ? "Leaf" : "CSR"}</span></li>
            <li className="flex justify-between py-2"><span>expires</span><span className="text-muted-foreground">{issued ? "12 Aug 2027" : "02 Mar 2027"}</span></li>
          </ul>
        </Stage>
      }
      jobs={[
        { title: "A service leaf", body: "Issue billing-api from the org CA. The expiry shows in the list." },
        { title: "A key that stays put", body: "Sign the CSR for payments-worker. The private key is not in EnvSync." },
        { title: "A member", body: "The same CA issues the member certificate." },
        { title: "Expiry", body: "The date is a column. The webhook fires from that date." },
      ]}
    />
  );
}
