import { createFileRoute } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";

import { CardPage } from "@/components/onboarding/card";
import { Field, FormError, Labelled, PasswordField, Submit } from "@/components/ui/fields";
import {
  type CertificateBundle,
  InviteAccepted,
  InviteProblem,
  useInvite,
} from "@/components/onboarding/invite";
import { Select } from "@/components/ui/select";
import { api, failureReason } from "@/lib/api";
import { hiddenSeo } from "@/lib/seo";
import { trackOnboarding } from "@/lib/track";
import { useRequest } from "@/lib/use-request";

export const Route = createFileRoute("/onboarding_/accept-org-invite/$invite_code")({
  // The address holds a one-time code, so there is nothing to build ahead of time.
  ssr: false,
  head: () =>
    hiddenSeo({
      title: "Set up your organization | EnvSync",
      description: "Name your organization and create your account.",
    }),
  component: AcceptOrgInvite,
});

const SIZES = [
  "1-10 employees",
  "11-50 employees",
  "51-200 employees",
  "201-500 employees",
  "501-1000 employees",
  "1000+ employees",
] as const;

function AcceptOrgInvite() {
  const { invite_code: code } = Route.useParams();
  const invite = useInvite(code, (value) => api.onboarding.getOrgInviteByCode(value));
  const [org, setOrg] = useState({ name: "", size: "", website: "" });
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [nameError, setNameError] = useState<string>();

  const accept = useRequest(async (emailDomain?: string) => {
    const website = org.website.trim() || undefined;
    const facts = { company_size: org.size, has_website: Boolean(website) };
    trackOnboarding("org_signup_started", true, { invite_code_present: true, ...facts });
    try {
      const result = await api.onboarding.acceptOrgInvite(code, {
        org_data: { name: org.name, size: org.size, website },
        user_data: { full_name: fullName, password },
      });
      trackOnboarding("org_signup_completed", true, { org_name: org.name, ...facts });
      trackOnboarding("org_onboarding_completed", true, {
        org_name: org.name,
        user_email_domain: emailDomain,
      });
      return result as { generated_certificate_bundle?: CertificateBundle | null };
    } catch (error) {
      trackOnboarding("org_signup_failed", false, { reason: failureReason(error) });
      throw error;
    }
  });

  if (typeof invite === "string") return <InviteProblem problem={invite} />;
  if (accept.data) {
    return (
      <InviteAccepted
        title="Welcome to EnvSync!"
        lead={`${org.name} is ready. You are not signed in yet.`}
        certificates={accept.data.generated_certificate_bundle}
      />
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (fullName.trim().split(/\s+/).length < 2) {
      setNameError("Enter both your first and last name.");
      return;
    }
    void accept.run(invite.email?.split("@")[1]);
  };

  return (
    <CardPage
      title="Complete organization setup"
      lead="Name your organization and create your account."
    >
      <form onSubmit={submit} className="grid gap-5">
        <Field
          id="orgName"
          label="Organization name"
          autoComplete="organization"
          value={org.name}
          disabled={accept.busy}
          onChange={(name) => setOrg({ ...org, name })}
        />
        <Labelled id="companySize" label="Company size">
          <Select
            id="companySize"
            placeholder="Choose a size"
            options={SIZES}
            value={org.size}
            disabled={accept.busy}
            onChange={(size) => setOrg({ ...org, size })}
          />
        </Labelled>
        <Field
          id="website"
          label="Website"
          type="url"
          required={false}
          placeholder="https://example.com"
          value={org.website}
          disabled={accept.busy}
          onChange={(website) => setOrg({ ...org, website })}
        />
        <Field
          id="fullName"
          label="Full name"
          autoComplete="name"
          value={fullName}
          error={nameError}
          disabled={accept.busy}
          onChange={(name) => {
            setFullName(name);
            setNameError(undefined);
          }}
        />
        <PasswordField value={password} disabled={accept.busy} onChange={setPassword} />
        <FormError>{accept.error}</FormError>
        <Submit
          busy={accept.busy}
          busyWords="Setting up…"
          disabled={!org.name.trim() || !org.size || !fullName.trim() || !password}
        >
          Complete setup
        </Submit>
      </form>
    </CardPage>
  );
}
