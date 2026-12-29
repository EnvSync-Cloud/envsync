import { type ReactNode, useEffect, useRef, useState } from "react";

import { button } from "@/components/ui/button";
import { CardPage } from "@/components/onboarding/card";
import { SiteLink } from "@/components/ui/site-link";
import { mailto } from "@/content/links";
import { announce } from "@/lib/announce";
import { downloadText } from "@/lib/download";
import { runtimeConfig } from "@/lib/runtime-config";

type Lookup<Invite> = "loading" | "invalid" | "used" | "unreachable" | Invite;

/** Reads the invite once. A refusal from the API means a bad code; anything else is our side. */
export function useInvite<Invite extends { is_accepted: boolean }>(
  code: string,
  load: (code: string) => Promise<{ invite: Invite }>,
): Lookup<Invite> {
  const [lookup, setLookup] = useState<Lookup<Invite>>("loading");
  const latestLoad = useRef(load);
  useEffect(() => {
    let gone = false;
    latestLoad
      .current(code)
      .then(({ invite }) => {
        if (!gone) setLookup(invite.is_accepted ? "used" : invite);
      })
      .catch((error: unknown) => {
        const status = (error as { status?: number } | null)?.status ?? 0;
        if (!gone) setLookup(status >= 400 && status < 500 ? "invalid" : "unreachable");
      });
    return () => {
      gone = true;
    };
  }, [code]);
  return lookup;
}

const PROBLEMS = {
  invalid: {
    title: "This invite doesn’t work",
    lead: "The code is wrong or has expired. Ask whoever invited you to send a new one.",
  },
  used: {
    title: "This invite was already used",
    lead: "If that was you, sign in with the account you made.",
  },
  unreachable: {
    title: "We couldn’t check your invite",
    lead: "The connection failed. Try again in a moment.",
  },
};

export function InviteProblem({ problem }: { problem: keyof typeof PROBLEMS | "loading" }) {
  if (problem === "loading") return <CardPage title="Checking your invite…" />;
  return (
    <CardPage {...PROBLEMS[problem]}>
      {problem === "used" && (
        <a href={dashboardLogin()} className={button("main", "lg")}>
          Sign in
        </a>
      )}
      {problem === "unreachable" && (
        <button type="button" className={button("main", "lg")} onClick={() => location.reload()}>
          Try again
        </button>
      )}
      {problem === "invalid" && (
        <SiteLink href={mailto("My invite doesn’t work")} className={button("key", "lg")}>
          Ask the EnvSync team
        </SiteLink>
      )}
    </CardPage>
  );
}

const dashboardLogin = () => `${runtimeConfig.appBaseUrl.replace(/\/$/, "")}/login`;

export interface CertificateBundle {
  root_ca_pem: string;
  member_cert_pem: string;
}

function Certificate({ name, file, text }: { name: string; file: string; text: string }) {
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => announce("Copied"),
      () => announce("Couldn’t copy. Download it instead."),
    );
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-sans text-[16px]">{name}</h2>
        <div className="flex gap-2">
          <button type="button" className={button("key", "sm")} onClick={copy}>
            Copy
          </button>
          <button
            type="button"
            className={button("key", "sm")}
            onClick={() => downloadText(file, text)}
          >
            Download
          </button>
        </div>
      </div>
      <textarea
        readOnly
        aria-label={name}
        value={text}
        rows={5}
        className="block w-full resize-none rounded-control bg-ground p-3 font-mono text-[13px] leading-[1.55] text-ink inset-ring inset-ring-line"
      />
    </div>
  );
}

/** After an invite is accepted. The account exists, but nobody is signed in yet. */
export function InviteAccepted({
  title,
  lead,
  certificates,
}: {
  title: string;
  lead: ReactNode;
  certificates?: CertificateBundle | null;
}) {
  return (
    <CardPage title={title} lead={lead}>
      {certificates && (
        <>
          <p className="text-[15px] text-muted">
            These are system-generated EnvSync certificates. You can find them again in the
            dashboard, under Account settings, My certificates.
          </p>
          <Certificate name="Root CA" file="envsync-root-ca.pem" text={certificates.root_ca_pem} />
          <Certificate
            name="Your certificate"
            file="envsync-member-cert.pem"
            text={certificates.member_cert_pem}
          />
        </>
      )}
      <button
        type="button"
        className={button("main", "lg", "w-full")}
        onClick={() => location.assign(dashboardLogin())}
      >
        Sign in to get started
      </button>
    </CardPage>
  );
}
