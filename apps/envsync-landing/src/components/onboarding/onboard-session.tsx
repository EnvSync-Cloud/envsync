import { type FormEvent, useEffect, useRef, useState } from "react";

import { button } from "@/components/ui/button";
import { CardPage } from "@/components/onboarding/card";
import { Field, FormError, Submit } from "@/components/ui/fields";
import { errorMessage } from "@/lib/api";
import { downloadText } from "@/lib/download";
import {
  bindOnboardBrowser,
  createOnboardOrg,
  submitOnboardEmail,
  verifyOnboardOtp,
} from "@/lib/onboard-api";
import { canSubmitOtp, onboardCompleteUrl, otpDigits } from "@/lib/onboard-flow";

type Step = "email" | "otp" | "org" | "redirect";

const HEADINGS: Record<Step, { title: string; lead?: string }> = {
  email: { title: "Sign in", lead: "We’ll email a 6-digit code." },
  otp: { title: "Sign in", lead: "Enter the code we emailed." },
  org: { title: "Name your organization" },
  redirect: { title: "Opening the dashboard…" },
};

/** The browser half of `envsync onboard`. The terminal started the session and waits for it. */
export function OnboardSession({ sessionId, emailHint }: { sessionId: string; emailHint: string }) {
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState(emailHint);
  const [otp, setOtp] = useState("");
  const [orgName, setOrgName] = useState("");
  const [fullName, setFullName] = useState("");
  const [bound, setBound] = useState({ nonce: "", userCode: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Only the first bind returns the nonce, so a second effect run has to share it.
  const binding = useRef<ReturnType<typeof bindOnboardBrowser>>(undefined);

  useEffect(() => {
    if (!sessionId) return;
    let gone = false;
    binding.current ??= bindOnboardBrowser(sessionId);
    binding.current.then(
      ({ browser_nonce: nonce = "", user_code: userCode }) => {
        if (!gone) setBound({ nonce, userCode });
      },
      (reason: unknown) => {
        if (gone) return;
        setError(errorMessage(reason));
      },
    );
    return () => {
      gone = true;
    };
  }, [sessionId]);

  if (!sessionId) {
    return (
      <CardPage
        title="Sign in"
        lead={
          <>
            This page needs a session from <code className="text-ink">envsync onboard</code>.
          </>
        }
      />
    );
  }

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const openDashboard = (completeUrl: string) => {
    window.location.assign(onboardCompleteUrl(completeUrl, bound.nonce));
    setStep("redirect");
  };

  const requestCode = () =>
    attempt(async () => {
      await submitOnboardEmail(sessionId, bound.nonce, email.trim());
      setStep("otp");
    });

  const checkCode = () =>
    attempt(async () => {
      const result = await verifyOnboardOtp(sessionId, bound.nonce, otpDigits(otp));
      if (result.account === "existing" && result.complete_url) openDashboard(result.complete_url);
      else setStep("org");
    });

  const createOrg = () =>
    attempt(async () => {
      const result = await createOnboardOrg(sessionId, bound.nonce, {
        name: orgName.trim(),
        full_name: fullName.trim(),
      });
      const certificate = result.generated_certificate_bundle?.member_cert_pem;
      if (certificate) {
        downloadText("envsync-member-cert.pem", certificate, "application/x-pem-file");
      }
      openDashboard(result.complete_url);
    });

  const onSubmit = (send: () => Promise<void>) => (event: FormEvent) => {
    event.preventDefault();
    if (bound.nonce && !busy) void send();
  };

  return (
    <CardPage {...HEADINGS[step]}>
      {bound.userCode && (
        <p className="flex flex-wrap items-center gap-2 text-[15px] text-muted">
          Matches your terminal
          <span
            data-testid="onboard-pairing-code"
            className="rounded-mark bg-ground px-2 py-0.5 font-mono text-ink inset-ring inset-ring-line"
          >
            {bound.userCode}
          </span>
        </p>
      )}
      <FormError>{error}</FormError>

      {step === "email" && (
        <form onSubmit={onSubmit(requestCode)} className="grid gap-5">
          <Field
            id="email"
            label="Email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={setEmail}
          />
          <Submit busy={busy} busyWords="Sending…" disabled={!email.trim() || !bound.nonce}>
            Send code
          </Submit>
        </form>
      )}

      {step === "otp" && (
        <form onSubmit={onSubmit(checkCode)} className="grid gap-5">
          <Field
            id="otp"
            label="6-digit code"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            className="font-mono tracking-[0.3em]"
            value={otp}
            onChange={(value) => setOtp(otpDigits(value))}
          />
          <Submit busy={busy} busyWords="Checking…" disabled={!canSubmitOtp(otp)}>
            Continue
          </Submit>
          <button
            type="button"
            disabled={busy}
            className={button("key", "lg", "w-full")}
            onClick={() => void requestCode()}
          >
            Send again
          </button>
        </form>
      )}

      {step === "org" && (
        <form onSubmit={onSubmit(createOrg)} className="grid gap-5">
          <Field
            id="org-name"
            label="Organization name"
            autoComplete="organization"
            autoFocus
            value={orgName}
            onChange={setOrgName}
          />
          <Field
            id="full-name"
            label="Full name"
            autoComplete="name"
            value={fullName}
            onChange={setFullName}
          />
          <Submit busy={busy} busyWords="Creating…" disabled={!orgName.trim() || !fullName.trim()}>
            Continue
          </Submit>
        </form>
      )}
    </CardPage>
  );
}
