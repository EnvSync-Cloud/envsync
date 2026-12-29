import type { IconName } from "@/components/ui/icon-paths";
import type { Titled } from "@/content/use-cases";

export interface Product {
  name: string;
  icon: IconName;
  short: string;
  title: string;
  lead: string;
  know: Titled[];
}

export const PRODUCT_IDS = ["agent-access", "secret-management", "minikms"] as const;

export type ProductId = (typeof PRODUCT_IDS)[number];

export const isProductId = (id: string): id is ProductId =>
  (PRODUCT_IDS as readonly string[]).includes(id);

export const PRODUCTS: Record<ProductId, Product> = {
  "agent-access": {
    name: "Agent Access",
    icon: "Agent",
    short: "Agents use a secret and never see it",
    title: "Let an agent use a secret it never sees.",
    lead: "Your agent says what it needs. EnvSync checks the rules, puts the secret where it has to go, and hands back only the result.",
    know: [
      {
        title: "It’s on request",
        text: "Agent Access is switched on per organization for now, and so are references.",
      },
      {
        title: "The proxy matters",
        text: "Start the broker with --proxy. Without it, the values go into the agent’s environment, where it can read them.",
      },
      {
        title: "The result is the agent’s",
        text: "EnvSync hides the secret itself. Whatever else a call returns, the agent can read, so keep the rules narrow.",
      },
    ],
  },
  "secret-management": {
    name: "Zero Trust Secret Management",
    icon: "Secret",
    short: "Every key in one place, each use checked",
    title: "Every secret in one place, and every use of it checked.",
    lead: "Keep the keys of every project and environment together. People, builds and agents each get only what they need, and you can undo any change.",
    know: [
      {
        title: "Who can open a secret",
        text: "By default EnvSync looks after a project’s key, so it can show a secret to people you allow. Hold the key yourself and EnvSync can’t open them.",
      },
      {
        title: "What needs a plan",
        text: "Change requests, history, single sign-on, rotation and integrations start on Plus+. Temporary passwords are on Enterprise.",
      },
      {
        title: "Before you push",
        text: "envsync push makes the project match your file, so a key that’s missing from the file is removed there too.",
      },
    ],
  },
  minikms: {
    name: "miniKMS",
    icon: "Self-host",
    short: "Three layers of encryption, one post-quantum",
    title: "Encryption for the attackers of today, and the computers of tomorrow.",
    lead: "miniKMS is the small service that locks your secrets. It puts three layers around each one, and the middle layer is built to hold against a quantum computer.",
    know: [
      {
        title: "Post-quantum mode",
        text: "EnvSync Cloud’s setup turns it on. When you host it yourself it’s off until you set MINIKMS_HYBRID_KEM_MODE to on.",
      },
      {
        title: "What it doesn’t cover yet",
        text: "Certificates, sessions and the connection to miniKMS still use today’s elliptic curves. It also doesn’t work together with a key only you hold.",
      },
      {
        title: "No outside audit yet",
        text: "The code is open for anyone to read. An independent security test is still to come.",
      },
    ],
  },
};
