import { useState } from "react";
import { Flow, ProductPage, Stage } from "@/pages/products/ProductPage";

const members = [
  ["Ava", "Admin", "billing, including production"],
  ["Noah", "Developer", "billing, staging only"],
  ["ci-staging", "API key", "pull staging"],
];

export function AccessProduct() {
  const [tab, setTab] = useState<"members" | "oidc">("members");
  return (
    <ProductPage
      path="/product/access"
      chip="Access & SSO"
      title="The role decides the row."
      lead="Noah can pull staging. Production is not on his list. SSO maps the identity provider onto the same roles."
      points={[
        { title: "OpenFGA on every route", body: "View, edit, and admin are checks, not labels." },
        { title: "Machines get keys", body: "ci-staging can pull staging. It is not a person." },
        { title: "SSO when you need it", body: "OIDC maps groups to those roles. Enterprise adds SAML." },
      ]}
      diagram={<Flow steps={[
        { label: "Noah", detail: "developer" },
        { label: "OpenFGA", detail: "the check", hold: true },
        { label: "Production", detail: "no row" },
      ]} />}
      stage={
        <Stage
          tabs={[{ id: "members", label: "members" }, { id: "oidc", label: "oidc" }]}
          active={tab}
          onSelect={(id) => setTab(id as "members" | "oidc")}
          file={tab === "members" ? "org · billing" : "OIDC group → role"}
          railTitle={tab === "members" ? "Noah cannot see production" : "The group becomes the role"}
          railBody={tab === "members" ? "His row stops at staging. The production values are not rendered for him." : "billing-developers maps to Developer. The OpenFGA check is unchanged."}
        >
          {tab === "members" ? (
            <ul className="divide-y divide-border border-y border-border font-mono text-[13px]">
              {members.map(([who, role, scope]) => (
                <li key={who} className="grid grid-cols-3 gap-3 py-2">
                  <span>{who}</span><span className="text-accent-ink">{role}</span><span className="text-muted-foreground">{scope}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="font-mono text-[13px] text-foreground">billing-developers → Developer</p>
          )}
        </Stage>
      }
      jobs={[
        { title: "Invite a person", body: "Ava is admin. Noah is a developer. The role applies immediately." },
        { title: "A key for CI", body: "ci-staging pulls staging and nothing else." },
        { title: "Hide production", body: "Noah’s list has no production row." },
        { title: "Turn on SSO", body: "Map the identity provider group to the same Developer role." },
      ]}
    />
  );
}
