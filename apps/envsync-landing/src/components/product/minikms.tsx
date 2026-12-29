import { Choices, Duo, type Fact, type Step, Steps } from "@/components/article-parts";
import { Haze } from "@/components/drawings/haze";
import { KeyRings } from "@/components/nearby-parts";
import { H2, Section } from "@/components/page";
import { Algorithms } from "@/components/product/algorithms";
import { LocksDemo } from "@/components/product/locks-demo";
import { SharesDemo } from "@/components/product/shares-demo";
import { TwinDemo } from "@/components/product/twin-demo";
import { LINKS } from "@/content/links";

const SAVING: Step[] = [
  {
    title: "Locked for its project",
    icon: "Project",
    text: "EnvSync locks the value with the project’s own RSA-3072 key. Keep the private half yourself, and nobody else can undo this step.",
  },
  {
    title: "Locked for your organization",
    icon: "Team",
    text: "miniKMS seals the result to your organization’s X-Wing key. A fresh one-time key goes into every seal, so the same secret never looks the same twice.",
  },
  {
    title: "Locked for its place",
    icon: "Environment",
    text: "AES-256-GCM goes around the outside, with a random key made for that project. It’s tied to the organization, project, environment and name.",
  },
  {
    title: "Checked on the way out",
    icon: "Policy",
    text: "Move a locked value to another name or another project, and it won’t open. Change a single bit, and it won’t open either.",
  },
  {
    title: "Opened only in memory",
    icon: "Time-boxed",
    text: "The keys come out for one request, inside a session with the right scope, and are wiped from memory afterwards.",
  },
  {
    title: "Written down",
    icon: "Receipt",
    text: "miniKMS keeps a log of its own, apart from the dashboard’s. Each line is linked to the last with SHA-256, so an edited one shows.",
  },
];

const KEYS: Fact[] = [
  {
    title: "The root key is never in the database",
    text: "It’s loaded when miniKMS starts, and stays in memory.",
  },
  {
    title: "Every organization has its own",
    text: "It’s worked out from the root key with HKDF-SHA256, so there’s no copy of it to steal.",
  },
  {
    title: "Keys don’t get worn out",
    text: "Each project key counts its uses. It’s flagged at 90% of its limit and replaced at 1,073,741,824.",
  },
];

const SHARING = [
  "If the root key is ever lost, everything it protects is lost with it. So you can split it into parts with Shamir’s method and give each part to a different person.",
  "The usual setup is five people, any three of whom can rebuild it. Two parts tell you nothing about the key, not even a little. Every split and every recovery is written to the log.",
];

const CARE: Fact[] = [
  {
    title: "It won’t start unprotected",
    text: "Without mutual TLS, miniKMS refuses to listen. You’d have to tell it, by name, that you want it insecure.",
  },
  {
    title: "It checks who’s calling",
    text: "Both sides show a certificate, and each request carries a session with a scope. Nothing crosses from one organization to another.",
  },
  {
    title: "It says no when in doubt",
    text: "If it can’t check a limit or doesn’t know a format, it refuses. It never falls back to something weaker.",
  },
  {
    title: "The root key can be replaced",
    text: "One tool re-seals every key under a new root. It tries the whole job first, without changing anything.",
  },
  {
    title: "Older secrets can move up",
    text: "Another tool brings what you’ve already stored to the post-quantum lock, and counts what’s left.",
  },
  {
    title: "It’s small enough to read",
    text: (
      <>
        miniKMS is one Go service under the MIT license, and{" "}
        <a href={LINKS.minikms}>all of it is on GitHub</a>.
      </>
    ),
  },
];

export function MiniKms() {
  return (
    <>
      <Section
        panel
        aria-label="Three locks around a secret"
        className="case-stage p-8 relative overflow-hidden bg-haze-ground! max-md:p-3 mt-[clamp(40px,5.6vh,64px)]"
      >
        <Haze look="stage" />
        <LocksDemo />
      </Section>
      <Section className="gap-y-8 gap-x-16 grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-start grid max-md:grid-cols-1 max-md:px-2">
        <figure>
          <blockquote className="m-0 text-pretty text-[20px] leading-[1.45] max-w-115">
            <b className="mb-4 font-display font-medium text-[clamp(64px,9vw,124px)]/[0.92] tracking-[-0.05em] whitespace-nowrap block max-w-none max-md:text-[min(96px,19vw)]">
              2035
            </b>{" "}
            is when NIST’s standards stop allowing the public-key encryption most software uses now.
            After 2030, it’s already discouraged.
          </blockquote>
          <figcaption className="mt-3 text-muted text-[15px] max-w-115">
            NIST, Transition to Post-Quantum Cryptography Standards, October 2026
          </figcaption>
        </figure>
        <div className="pt-3">
          <H2>Copied today, opened later</H2>
          <p className="mt-4 text-muted text-[18px]">
            Someone who steals an encrypted database doesn’t have to break it now. They can keep it,
            and wait for a computer that can.
          </p>
          <p className="mt-4 text-muted text-[18px]">
            Secrets are worth waiting for. A signing key or a database password can stay in use for
            years, so the encryption has to outlast the wait.
          </p>
        </div>
      </Section>
      <Section className="max-md:px-2">
        <H2>Two keys, and either one is enough</H2>
        <p className="max-w-180 mt-3 text-muted text-pretty text-[18px]">
          The middle lock is called X-Wing. It makes one key out of two, an old kind and a new kind.
          The new one is there for quantum computers. The old one is there in case someone finds a
          flaw in the new one.
        </p>
        <TwinDemo />
      </Section>
      <Steps title="What happens when you save a secret" steps={SAVING} />
      <Section
        panel
        className="gap-12 p-10 grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)] grid max-xl:gap-8 max-xl:py-8 max-xl:px-6 max-md:px-5 max-md:pt-8 max-md:pb-5 max-md:gap-8 max-md:grid-cols-1"
      >
        {/* `nearby()` adds a box around its part. This stretches that box to the panel's height. */}
        <div className="grid *:grid">
          <KeyRings />
        </div>
        <div className="self-center">
          <H2>Four keys, one inside the next</H2>
          <dl className="mt-5">
            {KEYS.map(({ title, text }) => (
              <div key={title} className="py-3 px-0 border-t border-t-line text-[15px]">
                <dt className="font-medium text-[16px]!">{title}</dt>
                <dd className="mx-0 mt-0.5 mb-0 text-pretty text-[16px]!">{text}</dd>
              </div>
            ))}
          </dl>
        </div>
      </Section>
      <Duo title="No single person can bring it back" text={SHARING}>
        <SharesDemo />
      </Duo>
      <Algorithms />
      <Choices title="How it’s looked after" items={CARE} />
    </>
  );
}
