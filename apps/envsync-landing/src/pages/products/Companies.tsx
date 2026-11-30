import { CommandStage, SolutionPage } from "@/pages/products/SolutionPage";

const secrets = { name: "Environments & secrets", line: "Pull staging onto the laptop.", href: "/product/secrets" };
const security = { name: "Security & operations", line: "Production waits on a diff.", href: "/product/security" };
const access = { name: "Access & SSO", line: "Roles and a key for CI.", href: "/product/access" };
const certs = { name: "Certificates", line: "A leaf, or a CSR.", href: "/product/certificates" };

export function StartupsPage() {
  return (
    <SolutionPage
      chip="Startups"
      title="Stop pasting .env in Slack."
      lead="One organization, the CLI, and staging. Production can wait until you are ready to review it."
      action={{ label: "Start free", href: "/onboarding" }}
      path={[
        { label: "Laptop", detail: "envsync pull" },
        { label: "Staging", detail: "the shared env" },
        { label: "CI", detail: "the same pull" },
        { label: "Production", detail: "not yet" },
      ]}
      levers={[secrets, access]}
      stage={<CommandStage command="envsync pull --env staging" railTitle="Staging, not production" railBody="The laptop and CI read the same staging values. Production is a later step." />}
    />
  );
}

export function MsmePage() {
  return (
    <SolutionPage
      chip="MSME"
      title="A review before the production push."
      lead="The team is big enough that a bad push hurts. Production is protected. The diff is the request."
      action={{ label: "Request Plus+", href: "mailto:hello@envsync.cloud?subject=Upgrade%20to%20Plus%2B" }}
      path={[
        { label: "Laptop", detail: "edit" },
        { label: "Staging", detail: "pull and try" },
        { label: "cr_9f2a", detail: "the diff" },
        { label: "Production", detail: "after apply" },
      ]}
      levers={[secrets, security, access]}
      stage={<CommandStage command="envsync push --env production --strict" railTitle="Nothing is applied yet" railBody="The command opens cr_9f2a. Production changes when that request is applied." />}
    />
  );
}

export function EnterprisePage() {
  return (
    <SolutionPage
      chip="Enterprise"
      title="SSO, a review, and a key that stays on the box."
      lead="The identity provider maps onto roles. Production still waits on a change request. Service certs can be signed without EnvSync holding the key."
      action={{ label: "Talk to EnvSync", href: "mailto:hello@envsync.cloud?subject=Enterprise%20plan" }}
      path={[
        { label: "SSO", detail: "group to role" },
        { label: "Review", detail: "cr_9f2a" },
        { label: "Certificate", detail: "CSR" },
        { label: "Production", detail: "after apply" },
      ]}
      levers={[security, access, certs, secrets]}
      stage={<CommandStage command="envsync request approve --id cr_9f2a" railTitle="The review is the release" railBody="Approve applies the diff. The certificate path is separate: sign a CSR, or issue a leaf." />}
    />
  );
}
