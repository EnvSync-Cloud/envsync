import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { Gate } from "@/components/gate/gate";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/fields";
import { toast } from "@/components/ui/toast";
import { acceptInvitation, type Invitation, type JoinedWith, loadInvitation } from "@/data/entry.functions";
import { PASSWORD_HINT, passwordProblem } from "@/lib/account";
import { messageOf } from "@/lib/app-error";
import { saveFile } from "@/lib/copy";
import { useBusy } from "@/lib/use-busy";

export const Route = createFileRoute("/onboarding/accept-user-invite/$code")({
  staticData: { title: "Your invitation" },
  loader: ({ params }) => loadInvitation({ data: params.code }),
  component: Invite,
});

const SignIn = () => (
  <a className="btn" data-look="main" href="/login">
    Go to sign in
  </a>
);

function Invite() {
  const invitation = Route.useLoaderData();
  const [joined, setJoined] = useState<{ with: JoinedWith } | null>(null);
  if (!invitation) {
    return (
      <Gate
        title="This invitation doesn't work"
        note="It may have been withdrawn, or the link is incomplete. Ask whoever invited you for a new one."
      >
        <SignIn />
      </Gate>
    );
  }
  if (joined) return <Joined invitation={invitation} files={joined.with} />;
  if (invitation.used) {
    return (
      <Gate title="You already joined" note="This invitation has been used. Sign in to carry on.">
        <SignIn />
      </Gate>
    );
  }
  return <Join invitation={invitation} onJoined={(files) => setJoined({ with: files })} />;
}

type JoinProps = { invitation: Invitation; onJoined: (files: JoinedWith) => void };

function Join({ invitation: { email, hasAccount }, onJoined }: JoinProps) {
  const { code } = Route.useParams();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, run] = useBusy();
  const weak = passwordProblem(password);

  const submit = () => {
    setTried(true);
    if (!hasAccount && (!name.trim() || weak)) return;
    void run(async () => {
      try {
        const details = hasAccount ? {} : { name: name.trim(), password };
        onJoined(await acceptInvitation({ data: { code, ...details } }));
      } catch (error) {
        toast.error("You haven't joined yet", { description: messageOf(error) });
      }
    });
  };

  return (
    <Gate
      title="Join your team on EnvSync"
      note="You were invited to an organization. You can work in the projects you are given."
      foot="Not you? Close this page, and nothing happens."
      onSubmit={submit}
    >
      <TextField
        label="Email"
        autoComplete="username"
        value={email}
        disabled
        onChange={() => {}}
        hint={hasAccount && "You already have an EnvSync account, so there is nothing to fill in."}
      />
      {!hasAccount && (
        <>
          <TextField
            label="Your name"
            autoFocus
            autoComplete="name"
            name="name"
            value={name}
            onChange={setName}
            error={tried && !name.trim() && "Type your name."}
          />
          <TextField
            label="Password"
            type="password"
            autoComplete="new-password"
            name="password"
            value={password}
            hint={PASSWORD_HINT}
            onChange={setPassword}
            error={tried && weak}
          />
        </>
      )}
      <Button type="submit" look="main" busy={busy && "Joining…"}>
        Join
      </Button>
    </Gate>
  );
}

function Joined({ invitation, files }: { invitation: Invitation; files: JoinedWith }) {
  return (
    <Gate
      title="You're in"
      note={
        invitation.hasAccount
          ? "Sign in with the password you already use."
          : "Sign in with your new password to start."
      }
      foot={
        files && (
          <>
            You also got a certificate. Save{" "}
            <button type="button" onClick={() => saveFile("envsync-member-cert.pem", files.certificate)}>
              yours
            </button>{" "}
            and{" "}
            <button type="button" onClick={() => saveFile("envsync-root-ca.pem", files.rootCa)}>
              the organization's
            </button>{" "}
            now, or find them later under Certificates.
          </>
        )
      }
    >
      <SignIn />
    </Gate>
  );
}
