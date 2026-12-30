import {
  Choices,
  DashboardStage,
  Duo,
  type Fact,
  type Step,
  Steps,
} from "@/components/article-parts";
import { IntegrationWall } from "@/components/nearby-parts";
import { H2, Section } from "@/components/page";
import { INTEGRATION_DETAIL, INTEGRATION_HEADING } from "@/content/integrations";
import { GapsDemo } from "@/components/product/gaps-demo";

const ASKS: Step[] = [
  {
    title: "Who’s asking?",
    text: "A person signs in with their company account. A build proves which repository it runs for. An agent has an identity of its own. Shared logins, where nobody can tell who did what, go away.",
  },
  {
    title: "What do they need?",
    text: "Roles and teams decide who sees which project. Tokens and agents can be held to one environment, or one folder. Whatever hasn’t been allowed is refused.",
  },
  {
    title: "For how long?",
    text: "Agents get minutes. Service tokens end after 90 days unless you choose another date. A temporary database password is gone within the hour.",
  },
];

const GAPS = [
  "Every project keeps its environments side by side. EnvSync shows which keys are the same everywhere, which have a value of their own, and which are missing.",
  "Fill a gap in staging and it’s done. In production, the same press opens a request, and someone has to approve it first.",
];

const LIFE: Step[] = [
  {
    title: "Bring it in",
    icon: "CLI",
    text: "Push the .env file you already have, or add a secret in the dashboard. Everything is encrypted before it’s stored, and the file can go.",
  },
  {
    title: "Use it",
    icon: "Inject",
    text: "Start your app with its variables in place, and nothing written to disk. Your code reads them the way it always has. There are SDKs for TypeScript and Go.",
  },
  {
    title: "Send it on",
    icon: "Sync",
    text: "Keep Vercel, GitHub, AWS and others in step from one place, instead of pasting the same key into each of them.",
  },
  {
    title: "Change it",
    icon: "Request access",
    text: "In a protected environment a change is a request, with before and after next to each other. Whoever asked can’t approve it, unless they’re an admin.",
  },
  {
    title: "Rotate it",
    icon: "Rotate key",
    text: "Database passwords and AWS keys can change on a schedule. The old value works a little longer, so nothing stops in between.",
  },
  {
    title: "Take it back",
    icon: "Rollback",
    text: "Every version is kept. Return one key, or a whole environment, to any earlier moment, even after someone deleted it.",
  },
];

const REST: Fact[] = [
  {
    title: "Teams and roles",
    text: "Start from the roles that are there, or write your own, down to who may see the log.",
  },
  {
    title: "Single sign-on",
    text: "People come in through your company’s accounts, over OIDC or SAML.",
  },
  {
    title: "Keyless builds",
    text: "GitHub Actions, GitLab CI and Kubernetes sign in as themselves. There’s no key to keep in your CI settings.",
  },
  {
    title: "Temporary passwords",
    text: "A PostgreSQL or MySQL login made for one job, and removed when its time is up.",
  },
  {
    title: "An activity log you can check",
    text: "Each line carries a fingerprint of the one before. Change one, and every line after it stops matching.",
  },
  {
    title: "Alerts where you work",
    text: "Webhooks send what happened to Slack, Discord or an address of your own.",
  },
  {
    title: "Certificates and GPG keys",
    text: "Run a certificate authority of your own, and keep your signing keys in the vault.",
  },
  {
    title: "A key only you hold",
    text: "Keep a project’s private key yourself, and EnvSync stores what it can’t open.",
  },
];

export function SecretManagement() {
  return (
    <>
      <DashboardStage start="storefront-secrets" className="mt-[clamp(40px,5.6vh,64px)]" />
      <Steps
        title="What zero trust means here"
        lead="Nobody gets a secret because they’re on the right network, or because they had it yesterday. Each time, EnvSync asks the same three things."
        steps={ASKS}
      />
      <Duo flip title="Find the gap before your deploy does" text={GAPS}>
        <GapsDemo />
      </Duo>
      <Steps
        title="One secret, from first day to last"
        steps={LIFE}
        code={'envsync run -c "npm start"'}
      />
      <Section panel className="p-10 max-md:px-3 max-md:pt-8 max-md:pb-4">
        <IntegrationWall>
          <H2>{INTEGRATION_HEADING}</H2>
          <p className="mt-3 text-[15px] leading-[1.45] text-pretty text-muted">{INTEGRATION_DETAIL}</p>
        </IntegrationWall>
      </Section>
      <Choices title="And the rest of the job" items={REST} />
    </>
  );
}
