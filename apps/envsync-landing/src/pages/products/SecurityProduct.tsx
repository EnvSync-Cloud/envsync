import { useState } from "react";
import { Flow, ProductPage, Stage } from "@/pages/products/ProductPage";

export function SecurityProduct() {
  const [tab, setTab] = useState<"diff" | "history">("diff");
  const [decision, setDecision] = useState<"waiting" | "applied" | "rejected">("waiting");
  const audit =
    decision === "applied"
      ? "audit · cr_9f2a applied to production"
      : decision === "rejected"
        ? "audit · cr_9f2a rejected"
        : "audit · cr_9f2a waiting";
  return (
    <ProductPage
      path="/product/security"
      chip="Security & operations"
      title="The diff is the request."
      lead="Production does not move because someone pushed. It moves when the request is applied, and the audit line records which."
      points={[
        { title: "Protect the environment", body: "A push to protected production opens a change request. It does not write production." },
        { title: "Apply or reject", body: "The reviewer sees the host change and the added key. One of those two actions closes it." },
        { title: "Roll back a push", body: "DATABASE_URL keeps the previous value. Rollback returns to that push." },
      ]}
      diagram={<Flow steps={[
        { label: "Staging", detail: "current values" },
        { label: "cr_9f2a", detail: "the diff", hold: true },
        { label: "Production", detail: decision === "applied" ? "applied" : "unchanged" },
      ]} />}
      stage={
        <Stage
          tabs={[
            { id: "diff", label: "cr_9f2a" },
            { id: "history", label: "history" },
          ]}
          active={tab}
          onSelect={(id) => setTab(id as "diff" | "history")}
          file={tab === "diff" ? "change request cr_9f2a" : "DATABASE_URL"}
          railTitle={tab === "diff" ? "Apply or reject" : "Previous push"}
          railBody={tab === "diff" ? "Choosing one writes the audit line. Production changes only on apply." : "Rollback points DATABASE_URL at yesterday’s host."}
        >
          {tab === "diff" ? (
            <div>
              <ul className="divide-y divide-border border-y border-border">
                <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 py-2 font-mono text-[13px]">
                  <span>DATABASE_URL</span><span className="text-accent-ink">staging host → production host</span>
                </li>
                <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 py-2 font-mono text-[13px]">
                  <span>STRIPE_SECRET_KEY</span><span className="text-accent-ink">added</span>
                </li>
              </ul>
              <div className="mt-4 flex gap-2">
                <button type="button" className="rounded-md bg-primary px-3 py-2 text-[13px] text-primary-foreground" onClick={() => setDecision("applied")}>Apply</button>
                <button type="button" className="rounded-md border border-border px-3 py-2 text-[13px]" onClick={() => setDecision("rejected")}>Reject</button>
              </div>
              <p className="mt-3 font-mono text-[12px] text-muted-foreground">{audit}</p>
            </div>
          ) : (
            <ul className="divide-y divide-border border-y border-border font-mono text-[13px]">
              <li className="flex justify-between py-2"><span>now</span><span>production host</span></li>
              <li className="flex justify-between py-2 text-accent-ink"><span>yesterday</span><span>staging host</span></li>
            </ul>
          )}
        </Stage>
      }
      jobs={[
        { title: "A protected production", body: "Use envsync request. The values wait on cr_9f2a." },
        { title: "A reviewer", body: "Apply writes production. Reject leaves it." },
        { title: "A bad push", body: "Roll DATABASE_URL back to the previous push." },
        { title: "An audit handoff", body: "The line under the diff is the record of the decision." },
      ]}
    />
  );
}
