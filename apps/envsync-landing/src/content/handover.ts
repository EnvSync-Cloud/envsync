interface HandoverStep {
  agent: string;
  note: string;
  ours: string;
  secret?: string;
  you?: boolean;
}

interface Handover {
  label: string;
  says: string;
  steps: HandoverStep[];
}

export type HandoverId = "call" | "command" | "account";

export const HANDOVERS: Record<HandoverId, Handover> = {
  call: {
    label: "In a call",
    says: "Refund this order, please.",
    steps: [
      {
        agent: "POST api.stripe.com/v1/refunds",
        note: "It sends the call with no key.",
        ours: "Catches the call on your machine, before it leaves.",
      },
      {
        agent: "Waiting…",
        note: "It has nothing to do here.",
        ours: "Checks your role, a live session, then the host and path.",
      },
      {
        agent: "Waiting…",
        note: "It never sees this step.",
        ours: "Adds the key to the call:",
        secret: "Authorization: Bearer sk_live_51Nq…",
      },
      {
        agent: "200 OK. Refund created.",
        note: "It gets the answer.",
        ours: "Passes the answer back and logs the use.",
      },
    ],
  },
  command: {
    label: "In a command",
    says: "Run the database migration.",
    steps: [
      {
        agent: "I need DATABASE_URL for Production",
        note: "It asks by name.",
        ours: "Makes a reference. Production is protected, so it waits for a person.",
      },
      {
        agent: "Reference 7f3a, value ********",
        note: "It holds an id, not a secret.",
        ours: "You say yes in the dashboard.",
        you: true,
      },
      {
        agent: "Run “migrate” with 7f3a",
        note: "It passes the reference on.",
        ours: "Puts the value into that one command:",
        secret: "DATABASE_URL=postgres://shop:mango…",
      },
      {
        agent: "Connected to ********. 3 migrations done.",
        note: "It gets the output, cleaned.",
        ours: "Hides the value wherever the command printed it.",
      },
    ],
  },
  account: {
    label: "As your account",
    says: "Open a pull request for me.",
    steps: [
      {
        agent: "POST api.github.com/repos/kettle/shop/pulls",
        note: "It has no GitHub account.",
        ours: "Finds a rule for GitHub, but no sign-in of yours yet.",
      },
      {
        agent: "Waiting for a sign-in",
        note: "It can’t do this for you.",
        ours: "You sign in at GitHub yourself, in the browser.",
        you: true,
      },
      {
        agent: "Waiting…",
        note: "It never sees your token.",
        ours: "Keeps the token locked, and adds it to the call:",
        secret: "Authorization: Bearer gho_8Kx1…",
      },
      {
        agent: "201 Created. Pull request 482.",
        note: "It gets the answer.",
        ours: "Logs that your account was used, and by which agent.",
      },
    ],
  },
};
