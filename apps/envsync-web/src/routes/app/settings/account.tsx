import { createFileRoute } from "@tanstack/react-router";
import { Suspense, use } from "react";

import { Devices } from "@/components/settings/devices";
import { LeaveOrganization } from "@/components/settings/leave-organization";
import { Passkeys } from "@/components/settings/passkeys";
import { Profile } from "@/components/settings/profile";
import { Line, SigningIn } from "@/components/settings/signing-in";
import { Badge } from "@/components/ui/marks";
import { Page } from "@/components/ui/page";
import { Segments } from "@/components/ui/pick";
import { Column, Section } from "@/components/ui/states";
import { loadAccount, loadSignIn, type SignIn } from "@/data/account.functions";
import { accessOf } from "@/lib/access";
import { usePreferences } from "@/lib/use-preferences";

export const Route = createFileRoute("/_app/settings/account")({
  staticData: { title: "Account" },
  loader: async ({ parentMatchPromise }) => {
    const shell = (await parentMatchPromise).loaderData!;
    const { id, email } = shell.me;
    const keys = shell.permissions.can_manage_api_keys;
    // The sign-in service is a slow neighbor, so the page doesn't wait for it.
    const signIn = loadSignIn();
    return {
      signIn,
      ...(await loadAccount({ data: { id, email, view: accessOf(shell).view, keys } })),
    };
  },
  component: Account,
});

type SignInPartsProps = { signIn: Promise<SignIn | null>; apiKeys: number | null };

function SignInParts({ signIn, apiKeys }: SignInPartsProps) {
  const answer = use(signIn);
  return (
    <>
      <SigningIn signIn={answer} apiKeys={apiKeys} />
      {answer && <Passkeys passkeys={answer.passkeys} />}
    </>
  );
}

function Account() {
  const { signIn, apiKeys, devices, approval, certificates, isLastAdmin } = Route.useLoaderData();
  const [{ theme }, change] = usePreferences();
  return (
    <Page title="Account">
      <Column>
        <Profile />
        <Suspense fallback={<SigningIn signIn={undefined} apiKeys={apiKeys} />}>
          <SignInParts signIn={signIn} apiKeys={apiKeys} />
        </Suspense>
        <Devices devices={devices} approval={approval} />
        {certificates.length > 0 && (
          <Section title="My certificates">
            <div className="lines">
              {certificates.map(({ id, subject, serial, active }) => (
                <Line key={id} icon="Certificate" name={subject} about={<code>{serial}</code>}>
                  <Badge tone={active ? "good" : "bad"}>{active ? "Active" : "Revoked"}</Badge>
                </Line>
              ))}
            </div>
          </Section>
        )}
        <Section title="Appearance">
          <div className="card">
            <Segments
              label="Appearance"
              value={theme}
              onPick={(next) => change({ theme: next })}
              options={[
                { value: "system", label: "Match my device", icon: "Device" },
                { value: "light", label: "Light", icon: "Sun" },
                { value: "dark", label: "Dark", icon: "Moon" },
              ]}
            />
          </div>
        </Section>
        <LeaveOrganization isLastAdmin={isLastAdmin} />
      </Column>
    </Page>
  );
}
