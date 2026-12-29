import { Card } from "@/components/home/rules/card";
import { Receipts } from "@/components/home/rules/receipts";
import { RulePaths } from "@/components/home/rules/rule-paths";
import { Scramble } from "@/components/home/rules/scramble";
import { SignOff } from "@/components/home/rules/sign-off";
import { TokenDial } from "@/components/home/rules/token-dial";
import { TurnedAway } from "@/components/home/rules/turned-away";
import { Versions } from "@/components/home/rules/versions";

export function RuleCards() {
  return (
    <div
      data-reveal-each
      className="gap-3 grid-cols-4 auto-rows-[392px] grid max-xl:grid-cols-2 max-xl:auto-rows-[372px] max-md:gap-3 max-md:grid-cols-1 max-md:auto-rows-[minmax(352px,auto)]"
    >
      <Card
        wide
        icon="Human sponsor"
        title="People sign off"
        text={
          <>
            An agent can only ask. <b>A person has to say yes.</b>
          </>
        }
      >
        <SignOff />
      </Card>
      <Card
        icon="Secret"
        title="Hidden values"
        text={
          <>
            You read the secret. <b>An agent reads scrambled text.</b>
          </>
        }
      >
        <Scramble />
      </Card>
      <Card
        icon="Time-boxed"
        title="Short access"
        text={
          <>
            A token lasts <b>15 minutes</b> by default, and an hour at most.
          </>
        }
      >
        <TokenDial />
      </Card>
      <Card
        icon="Policy"
        title="Narrow rules"
        text={
          <>
            A key goes out <b>only where a rule allows it</b>.
          </>
        }
      >
        <RulePaths />
      </Card>
      <Card
        icon="Denied"
        title="Nothing in chat"
        text={
          <>
            Paste a key to an agent, and <b>EnvSync turns it away</b>.
          </>
        }
      >
        <TurnedAway />
      </Card>
      <Card
        icon="Receipt"
        title="Linked receipts"
        text={
          <>
            Change one line, and <b>the lines after it stop matching</b>.
          </>
        }
      >
        <Receipts />
      </Card>
      <Card
        icon="Rollback"
        title="A way back"
        text={
          <>
            Return to <b>any earlier moment</b>, for one key or all of them.
          </>
        }
      >
        <Versions />
      </Card>
    </div>
  );
}
