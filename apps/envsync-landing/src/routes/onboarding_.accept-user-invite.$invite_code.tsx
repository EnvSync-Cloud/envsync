import { createFileRoute } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";

import { CardPage } from "@/components/onboarding/card";
import { Field, FormError, PasswordField, Submit } from "@/components/ui/fields";
import {
  type CertificateBundle,
  InviteAccepted,
  InviteProblem,
  useInvite,
} from "@/components/onboarding/invite";
import { api } from "@/lib/api";
import { hiddenSeo } from "@/lib/seo";
import { trackOnboarding } from "@/lib/track";
import { useRequest } from "@/lib/use-request";

export const Route = createFileRoute("/onboarding_/accept-user-invite/$invite_code")({
  ssr: false,
  head: () =>
    hiddenSeo({
      title: "Join your team | EnvSync",
      description: "Accept an invite to an organization on EnvSync.",
    }),
  component: AcceptUserInvite,
});

function AcceptUserInvite() {
  const { invite_code: code } = Route.useParams();
  const invite = useInvite(code, (value) => api.onboarding.getUserInviteByCode(value));
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");

  const accept = useRequest(async (hasAccount: boolean, emailDomain?: string) => {
    trackOnboarding("user_invite_accept_started", true, { invite_code_present: true });
    const result = await api.onboarding.acceptUserInvite(
      code,
      hasAccount ? {} : { full_name: fullName, password },
    );
    trackOnboarding("user_invite_accept_completed", true, { invite_email_domain: emailDomain });
    return result as { generated_certificate_bundle?: CertificateBundle | null };
  });

  if (typeof invite === "string") return <InviteProblem problem={invite} />;
  if (accept.data) {
    return (
      <InviteAccepted
        title="Welcome to the team!"
        lead="Your account is ready. You are not signed in yet."
        certificates={accept.data.generated_certificate_bundle}
      />
    );
  }

  const hasAccount = Boolean(invite.account_exists);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void accept.run(hasAccount, invite.email.split("@")[1]);
  };

  return (
    <CardPage
      title="Join the team"
      lead={
        hasAccount
          ? "You already have an EnvSync account. Join, then sign in the way you always do."
          : "Create your account to join the organization that invited you."
      }
    >
      <form onSubmit={submit} className="grid gap-5">
        {!hasAccount && (
          <>
            <Field
              id="fullName"
              label="Full name"
              autoComplete="name"
              value={fullName}
              disabled={accept.busy}
              onChange={setFullName}
            />
            <PasswordField value={password} disabled={accept.busy} onChange={setPassword} />
          </>
        )}
        <FormError>{accept.error}</FormError>
        <Submit
          busy={accept.busy}
          busyWords="Joining…"
          disabled={!hasAccount && (!fullName.trim() || !password)}
        >
          Join organization
        </Submit>
      </form>
    </CardPage>
  );
}
