import { Button } from "@/components/ui/button";
import { useAsk } from "@/components/ui/dialog";
import { Section } from "@/components/ui/states";
import { leaveOrganization } from "@/data/account.functions";
import { useAct, useShell } from "@/lib/use-shell";

import { leaveForGood } from "./leave-for-good";

export function LeaveOrganization({ isLastAdmin }: { isLastAdmin: boolean }) {
  const { me, org, organizations } = useShell();
  const act = useAct();
  const [ask, question] = useAsk();
  const only = organizations.length <= 1;
  const about = only
    ? "This is your only organization, so your whole account goes with it."
    : "You lose access right away. Your other organizations and your account stay.";
  const go = () =>
    ask({
      title: only ? "Delete your account?" : `Leave ${org.name}?`,
      action: only ? "Delete account" : "Leave",
      typed: only ? me.email : undefined,
      body: only
        ? "Your sign-in, keys and devices go. What you changed stays in the history."
        : "Your teams and project grants go too. What you changed stays in the history.",
      run: async () =>
        (await act(async () => {
          await leaveOrganization();
          await leaveForGood(!only);
        })) !== false,
    });
  return (
    <Section title={only ? "Delete your account" : `Leave ${org.name}`}>
      <div className="card row-card">
        <p>{isLastAdmin ? "You are the only Org Admin. Make someone else an admin first." : about}</p>
        <Button look="danger" disabled={isLastAdmin} onClick={go}>
          {only ? "Delete account" : "Leave organization"}
        </Button>
      </div>
      {question}
    </Section>
  );
}
