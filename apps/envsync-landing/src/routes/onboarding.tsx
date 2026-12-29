import { createFileRoute } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";

import { button } from "@/components/ui/button";
import { Haze } from "@/components/drawings/haze";
import { OnboardPrompt } from "@/components/home/onboard-prompt";
import { Field, FormError, Submit } from "@/components/ui/fields";
import { H2, Main, PageHead, Section } from "@/components/page";
import { api } from "@/lib/api";
import { seo } from "@/lib/seo";
import { useRequest } from "@/lib/use-request";

export const Route = createFileRoute("/onboarding")({
  head: () => seo("/onboarding"),
  component: Onboarding,
});

const NEXT = [
  { title: "Open the email", text: "It holds a link that is only for you." },
  { title: "Name your organization", text: "You create your account on the same page." },
  { title: "Push your first secrets", text: "Use the CLI, or paste them into the dashboard." },
];

function Onboarding() {
  const [email, setEmail] = useState("");
  const invite = useRequest((address: string) =>
    api.onboarding.createOrgInvite({ email: address }),
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void invite.run(email.trim());
  };

  return (
    <Main>
      <PageHead
        title="Start your EnvSync journey"
        lead="Free for three people, and there’s no card to enter. Or let your coding agent set it up for you."
      >
        <div className="mt-6 flex max-md:grid">
          <OnboardPrompt />
        </div>
      </PageHead>
      <Section
        panel
        className="relative mt-[clamp(40px,5.6vh,64px)] grid grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] gap-x-12 gap-y-8 overflow-hidden bg-haze-ground! p-8 max-lg:grid-cols-1 max-md:p-3"
      >
        <Haze look="stage" />
        <div
          id="onboarding-form"
          className="relative rounded-card bg-frame p-8 inset-ring inset-ring-line max-md:p-5"
        >
          {invite.data ? (
            <div role="status">
              <H2>Welcome to EnvSync!</H2>
              <p className="mt-3 text-[17px] text-muted wrap-anywhere">
                We sent your next step to <span className="text-ink">{email}</span>.
              </p>
              <button
                type="button"
                className={button("key", "lg", "mt-6")}
                onClick={() => {
                  setEmail("");
                  invite.reset();
                }}
              >
                Use another email
              </button>
            </div>
          ) : (
            <form onSubmit={submit} className="grid gap-5">
              <H2>Create your organization</H2>
              <Field
                id="email"
                label="Email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                disabled={invite.busy}
                onChange={setEmail}
              />
              <FormError>{invite.error}</FormError>
              <Submit busy={invite.busy} busyWords="Sending your invite…" disabled={!email.trim()}>
                Get started
              </Submit>
            </form>
          )}
        </div>
        <div className="relative self-center max-md:p-3">
          <h2 className="text-[22px] tracking-[-0.02em]">What happens next</h2>
          <ol className="m-0 mt-5 grid list-none gap-5 p-0">
            {NEXT.map(({ title, text }, at) => (
              <li key={title} className="grid grid-cols-[32px_minmax(0,1fr)] gap-x-4">
                <span
                  aria-hidden="true"
                  className="grid size-8 place-items-center rounded-full bg-surface text-[15px] text-accent-ink"
                >
                  {at + 1}
                </span>
                <div>
                  <h3 className="text-[18px] leading-8">{title}</h3>
                  <p className="text-[16px] text-muted">{text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </Section>
    </Main>
  );
}
