import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Loader2 } from "lucide-react";

import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  bindOnboardBrowser,
  createOnboardOrg,
  submitOnboardEmail,
  verifyOnboardOtp,
} from "@/helpers/onboard-api";
import { canSubmitOtp, onboardCompleteUrl, otpDigits } from "@/helpers/onboard-flow";

type Step = "email" | "otp" | "org" | "redirect";

const Onboard = () => {
  const [params] = useSearchParams();
  const sessionId = params.get("sid")?.trim() || "";
  const emailHint = params.get("email")?.trim() || "";

  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState(emailHint);
  const [otp, setOtp] = useState("");
  const [orgName, setOrgName] = useState("");
  const [fullName, setFullName] = useState("");
  const [nonce, setNonce] = useState("");
  const [userCode, setUserCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const missingSession = !sessionId;

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    setBusy(true);
    void bindOnboardBrowser(sessionId)
      .then((bound) => {
        if (cancelled) return;
        if (bound.browser_nonce) setNonce(bound.browser_nonce);
        setUserCode(bound.user_code);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Could not open this onboarding link.");
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const title = missingSession
    ? "Sign in"
    : step === "org"
      ? "Name your organization"
      : step === "redirect"
        ? "Opening the dashboard"
        : "Sign in";
  const blurb =
    missingSession || step === "org" || step === "redirect"
      ? ""
      : step === "otp"
        ? "Enter the code we emailed."
        : "We'll email a 6-digit code.";

  async function requestCode() {
    if (!sessionId || !nonce || !email) return;
    setBusy(true);
    setError("");
    try {
      await submitOnboardEmail(sessionId, nonce, email);
      setStep("otp");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send a code.");
    } finally {
      setBusy(false);
    }
  }

  async function sendOtp(event: React.FormEvent) {
    event.preventDefault();
    const code = otpDigits(otp);
    if (!sessionId || !nonce || !canSubmitOtp(code)) return;
    setBusy(true);
    setError("");
    try {
      const result = await verifyOnboardOtp(sessionId, nonce, code);
      if (result.account === "existing" && result.complete_url) {
        window.location.assign(onboardCompleteUrl(result.complete_url, nonce));
        setStep("redirect");
        return;
      }
      setStep("org");
    } catch (err) {
      setError(err instanceof Error ? err.message : "That code is incorrect.");
    } finally {
      setBusy(false);
    }
  }

  async function sendOrg(event: React.FormEvent) {
    event.preventDefault();
    if (!sessionId || !nonce || !orgName.trim() || !fullName.trim()) return;
    setBusy(true);
    setError("");
    try {
      const result = await createOnboardOrg(sessionId, nonce, {
        name: orgName.trim(),
        full_name: fullName.trim(),
      });
      if (result.generated_certificate_bundle) {
        const bundle = [
          result.generated_certificate_bundle.member_cert_pem,
          result.generated_certificate_bundle.member_key_pem,
        ]
          .filter(Boolean)
          .join("\n");
        const blob = new Blob([bundle], { type: "application/x-pem-file" });
        const href = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = href;
        link.download = "envsync-member.pem";
        link.click();
        URL.revokeObjectURL(href);
      }
      window.location.assign(onboardCompleteUrl(result.complete_url, nonce));
      setStep("redirect");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the organization.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="pt-16">
        <section className="container mx-auto border-x border-border p-0">
          <div className="border border-border bg-card p-6 md:p-10">
            <h1 className="mb-3 text-4xl font-bold text-foreground">{title}</h1>
            {blurb ? <p className="max-w-2xl text-muted-foreground">{blurb}</p> : null}
          </div>
        </section>

        <section className="container mx-auto border-x border-t border-border p-0">
          <div className="max-w-xl border border-border bg-muted p-6 md:p-8">
            {missingSession ? (
              <p className="text-sm text-muted-foreground">
                This page needs a session from <code>envsync onboard</code>.
              </p>
            ) : (
              <>
                {userCode ? (
                  <p className="mb-6 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    Matches your terminal
                    <span
                      data-testid="onboard-pairing-code"
                      className="inline-flex items-center rounded-sm border border-border bg-background px-2 py-0.5 font-mono text-foreground"
                    >
                      {userCode}
                    </span>
                  </p>
                ) : null}

                {error ? (
                  <p className="mb-4 border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300">{error}</p>
                ) : null}

                {step === "email" ? (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void requestCode();
                    }}
                    className="space-y-4"
                  >
                    <div>
                      <Label htmlFor="email">Email</Label>
                      <Input
                        id="email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        required
                        className="mt-2 h-10 rounded-none"
                      />
                    </div>
                    <Button type="submit" disabled={busy || !email || !nonce}>
                      {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                      Send code
                    </Button>
                  </form>
                ) : null}

                {step === "otp" ? (
                  <form onSubmit={sendOtp} className="space-y-4">
                    <div>
                      <Label htmlFor="otp">6-digit code</Label>
                      <Input
                        id="otp"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        value={otp}
                        onChange={(event) => setOtp(otpDigits(event.target.value))}
                        required
                        className="mt-2 h-10 rounded-none font-mono tracking-[0.3em]"
                      />
                    </div>
                    <div className="flex items-center gap-3">
                      <Button type="submit" disabled={busy || !canSubmitOtp(otp)}>
                        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                        Continue
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={busy || !nonce}
                        onClick={() => void requestCode()}
                      >
                        Send again
                      </Button>
                    </div>
                  </form>
                ) : null}

                {step === "org" ? (
                  <form onSubmit={sendOrg} className="space-y-4">
                    <div>
                      <Label htmlFor="org-name">Organization name</Label>
                      <Input
                        id="org-name"
                        value={orgName}
                        onChange={(event) => setOrgName(event.target.value)}
                        required
                        className="mt-2 h-10 rounded-none"
                      />
                    </div>
                    <div>
                      <Label htmlFor="full-name">Full name</Label>
                      <Input
                        id="full-name"
                        value={fullName}
                        onChange={(event) => setFullName(event.target.value)}
                        required
                        className="mt-2 h-10 rounded-none"
                      />
                    </div>
                    <Button type="submit" disabled={busy || !orgName.trim() || !fullName.trim()}>
                      {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                      Continue
                    </Button>
                  </form>
                ) : null}

                {step === "redirect" ? (
                  <p className="text-sm text-muted-foreground">Opening the dashboard…</p>
                ) : null}
              </>
            )}
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
};

export default Onboard;
