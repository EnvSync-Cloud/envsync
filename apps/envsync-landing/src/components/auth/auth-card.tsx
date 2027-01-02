import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";

import { button } from "@/components/ui/button";
import { CardPage } from "@/components/onboarding/card";
import { Field, FormError, Labelled, Submit } from "@/components/ui/fields";
import { Select } from "@/components/ui/select";
import {
  AuthApiError,
  bindSocialPageShow,
  consumeSocialReturnContext,
  continueSocialSignIn,
  createWebLogin,
  decideDeviceAuthorization,
  EMPTY_SOCIAL_CONTEXT,
  lookupDeviceAuthorization,
  onboardSocialOrganization,
  rememberSocialReturnContext,
  requestPasswordReset,
  requestSsoRedirectUrl,
  selectSocialTenant,
  socialContinueError,
  socialLoginUrl,
  socialReturnTo,
  stripFailedAuthParams,
  submitPasswordReset,
  submitPasswordSignIn,
  SSO_START_ERROR,
  type DeviceLookupResult,
  type SocialMembership,
  type SocialProviderId,
  type SocialReturnContext,
} from "@/lib/auth-api";
import { DeviceCodeNote, DeviceCodeStep, DeviceDone, DeviceReview } from "@/components/auth/device-flow";
import {
  clearDeviceState,
  deviceErrorMessage,
  deviceNeedsBrowserSignIn,
  normalizeDeviceUserCode,
  readDeviceCsrfCookie,
  readDeviceUserCode,
  rememberDeviceUserCode,
} from "@/lib/device-auth";
import { authorizeArmUrl, fragmentCallbackUrl, rememberCodeVerifier, rememberOAuthState } from "@/lib/auth-handoff";
import { clearPasswordResetToken, PASSWORD_RESET_SENT, signInHrefAfterReset } from "@/lib/auth-reset";
import { codeChallengeS256, createCodeVerifier } from "@/lib/pkce";
import { runtimeConfig } from "@/lib/runtime-config";
import { api, errorMessage, failureReason } from "@/lib/api";
import { downloadText } from "@/lib/download";
import {
  bindOnboardBrowser,
  createOnboardOrg,
  createOnboardSession,
  submitOnboardEmail,
  verifyOnboardOtp,
} from "@/lib/onboard-api";
import { canSubmitOtp, onboardCompleteUrl, otpDigits } from "@/lib/onboard-flow";
import { ssoErrorFromFlag } from "@/lib/sso-return";
import { trackOnboarding } from "@/lib/track";

const SLUG_STORAGE_KEY = "envsync_sso_slug";

const COMPANY_SIZES = [
  "1-10 employees",
  "11-50 employees",
  "51-200 employees",
  "201-500 employees",
  "501-1000 employees",
  "1000+ employees",
] as const;

type Step =
  | "home"
  | "sso"
  | "email"
  | "otp"
  | "org"
  | "redirect"
  | "invite_loading"
  | "invite_org"
  | "invite_user"
  | "invite_done"
  | "invite_problem"
  | "social_loading"
  | "social_org"
  | "social_choose"
  | "forgot"
  | "forgot_sent"
  | "reset"
  | "reset_done"
  | "device_code"
  | "device_signin"
  | "device_review"
  | "device_done";

interface OrgInviteState {
  kind: "org";
  email: string;
  signup_org_id?: string;
}

interface UserInviteState {
  kind: "user";
  email: string;
  account_exists: boolean;
  org_name?: string;
}

type InviteState = OrgInviteState | UserInviteState;

interface CertificateBundle {
  root_ca_pem: string;
  member_cert_pem: string;
}

interface AcceptedInvite {
  generated_certificate_bundle?: CertificateBundle | null;
  complete_url?: string | null;
  browser_nonce?: string | null;
}

const SSO_UNAVAILABLE = "We couldn't start SSO for that organization.";

function readStoredSlug() {
  try {
    return localStorage.getItem(SLUG_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function persistSlug(slug: string) {
  try {
    localStorage.setItem(SLUG_STORAGE_KEY, slug);
  } catch {
    // Ignore quota / private-mode failures.
  }
}

/**
 * Unified auth card shown on `/` and on `/auth`. States morph inside the same card:
 *   home → email → otp → (org) → redirect (handoff to dashboard)
 *   home → SSO (external IdP redirect) or returning sign-in (backend login URL)
 *   `?invite_code=…` → invite_loading → invite_org | invite_user → one-time dashboard handoff
 *   `?sid=…` reuses an `envsync onboard` session created by the CLI.
 */
export function AuthCard({
  initialSid,
  initialEmail,
  inviteCode,
  initialTicket,
  initialSsoResult,
  initialError,
  initialResetToken = null,
  deviceMode = false,
  initialUserCode = "",
  deviceExchange = null,
}: {
  initialSid: string;
  initialEmail: string;
  inviteCode: string;
  initialTicket?: string;
  initialSsoResult?: string;
  initialError?: string;
  /** `null` stays on sign-in. A string, including empty, is the reset view. */
  initialResetToken?: string | null;
  deviceMode?: boolean;
  initialUserCode?: string;
  deviceExchange?: { code: string; verifier: string; redirectUri: string } | null;
}) {
  // Social login returns to origin/auth with no invite, sid, or email query.
  // The bag was saved in sessionStorage before the provider redirect. A ticket
  // still wins: success must not be pulled back into an invite or pairing step.
  const returned = useState(loadReturnedSocialContext)[0];
  const [resumedInvite, setResumedInvite] = useState(!initialTicket ? returned.invite : "");
  const activeInviteCode = inviteCode || resumedInvite;
  const hasInvite = Boolean(activeInviteCode);
  const hasTicket = Boolean(initialTicket);
  const restoredSid = !initialTicket ? returned.sid : "";
  const hasSid = Boolean(initialSid || restoredSid);
  const openedDeviceCode = normalizeDeviceUserCode(initialUserCode);
  // CLI pairing: `envsync onboard` opens /auth?sid=…&email=… expecting the
  // card to start on the email step so the pairing code and the email form
  // are visible. Falling through to `home` (as before the fix) hid the code
  // and left the user on a generic sign-in card. Invite and ticket still win.
  const [step, setStep] = useState<Step>(
    initialResetToken !== null
      ? "reset"
      : hasInvite
        ? "invite_loading"
        : hasTicket
          ? "social_loading"
          : deviceMode
            ? openedDeviceCode
              ? "device_signin"
              : "device_code"
            : hasSid
              ? "email"
              : "home",
  );
  const [deviceDismissed, setDeviceDismissed] = useState(false);
  const [deviceUserCode, setDeviceUserCode] = useState(openedDeviceCode);
  const [deviceDraft, setDeviceDraft] = useState(openedDeviceCode);
  const [deviceView, setDeviceView] = useState<DeviceLookupResult | null>(null);
  const [deviceScopes, setDeviceScopes] = useState<string[]>([]);
  const [deviceResult, setDeviceResult] = useState<"approved" | "denied" | null>(null);
  const [sessionId, setSessionId] = useState(initialSid || restoredSid);
  const [bound, setBound] = useState({ nonce: "", userCode: "" });
  const [email, setEmail] = useState(initialEmail || returned.email);
  const [otp, setOtp] = useState("");
  const [orgName, setOrgName] = useState("");
  const [orgSize, setOrgSize] = useState("");
  const [orgWebsite, setOrgWebsite] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [passwordShown, setPasswordShown] = useState(false);
  const [confirmShown, setConfirmShown] = useState(false);
  const [resetToken, setResetToken] = useState(initialResetToken ?? "");
  const [slug, setSlug] = useState(readStoredSlug);
  // Pre-paint SSO failure: hosted SAML redirects back to /auth?sso=failed,
  // and self-host does the same (via the dashboard root). Render the sentence
  // on the home card immediately — before the first user interaction — so the
  // person who just bounced off an IdP sees *why* they're back at sign-in.
  const [ssoError, setSsoError] = useState<string | null>(() =>
    ssoErrorFromFlag(initialSsoResult ?? ""),
  );
  const [error, setError] = useState<string | null>(
    initialResetToken === ""
      ? "That reset link is invalid or has expired."
      : initialError || null,
  );
  const [busy, setBusy] = useState(false);
  const [bundle, setBundle] = useState<CertificateBundle | null>(null);
  const [invite, setInvite] = useState<InviteState | null>(null);
  const [inviteProblem, setInviteProblem] = useState<"not_found" | "consumed" | "unreachable" | null>(null);
  const [socialContinueToken, setSocialContinueToken] = useState<string>("");
  const [socialMemberships, setSocialMemberships] = useState<SocialMembership[]>([]);
  // Bind returns the nonce once; a second effect run has to share it.
  const binding = useRef<ReturnType<typeof bindOnboardBrowser>>(undefined);

  const showDevice = deviceMode && !deviceDismissed;
  const signInStep = (): Step => {
    if (!showDevice) return "home";
    return deviceUserCode ? "device_signin" : "device_code";
  };

  useEffect(() => {
    if (!initialError) return;
    setError(initialError);
    if (deviceMode) {
      setStep(openedDeviceCode ? "device_signin" : "device_code");
      return;
    }
    // Invite and pairing already show this sentence on their own forms.
    // A ticket exchange still owns social_loading until it finishes.
    setStep((current) => {
      if (hasTicket && current === "social_loading") return current;
      if (current === "invite_loading" || current === "invite_org" || current === "invite_user" || current === "email") {
        return current;
      }
      return "home";
    });
  }, [deviceMode, hasTicket, initialError, openedDeviceCode]);

  useEffect(() => {
    if (!showDevice || !deviceUserCode) return;
    rememberDeviceUserCode(deviceUserCode);
  }, [deviceUserCode, showDevice]);

  useEffect(() => {
    if (!showDevice || deviceExchange || !deviceUserCode) return;
    const csrf = readDeviceCsrfCookie();
    if (!csrf) return;
    let gone = false;
    void lookupDeviceAuthorization({ userCode: deviceUserCode, csrfToken: csrf })
      .then((view) => {
        if (gone) return;
        setDeviceView(view);
        setDeviceScopes([]);
        setStep("device_review");
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [deviceExchange, deviceUserCode, showDevice]);

  const exchanged = useRef(false);
  useEffect(() => {
    if (!deviceExchange || !showDevice || exchanged.current) return;
    const userCode = deviceUserCode || readDeviceUserCode();
    if (!userCode) return;
    exchanged.current = true;
    let gone = false;
    void (async () => {
      try {
        const view = await lookupDeviceAuthorization({
          userCode,
          code: deviceExchange.code,
          codeVerifier: deviceExchange.verifier,
          redirectUri: deviceExchange.redirectUri,
        });
        if (gone) return;
        setDeviceUserCode(view.user_code);
        setDeviceView(view);
        setDeviceScopes([]);
        setStep("device_review");
      } catch (reason) {
        if (gone) return;
        setError(deviceErrorMessage(reason));
        setStep("device_signin");
      }
    })();
    return () => {
      gone = true;
    };
  }, [deviceExchange, deviceUserCode, showDevice]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const next = stripFailedAuthParams(window.location.href);
    const here = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (next !== here) window.history.replaceState({}, "", next);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    return bindSocialPageShow(window, () => {
      setBusy(false);
      setStep((current) => (current === "social_loading" ? "home" : current));
    });
  }, []);

  // Headless social return. When Atrium redirects back with `?ticket=`, we
  // post it to EnvSync which (a) server-side exchanges the ticket with Atrium
  // and (b) resolves tenants for the verified directory subject. The server
  // tells us which of four screens to render; we never gate the flow on
  // whether createWebLogin() throws, because that endpoint does not probe
  // membership — it just builds an /oauth/authorize URL.
  useEffect(() => {
    if (!hasTicket || !initialTicket) return;
    let gone = false;
    (async () => {
      try {
        const payload = await continueSocialSignIn(initialTicket);
        if (gone) return;
        if (payload.email) setEmail(payload.email);

        if (payload.status === "error") {
          // Owner rule: never silently merge a new social subject into an
          // existing membership. email_in_use stays on the sign-in card.
          // Cancel and provider rejection use their own sentences, not the
          // generic social failure.
          setError(socialContinueError(payload.error_code));
          if (readDeviceUserCode()) {
            setStep("device_signin");
          } else {
            restoreSocialContext(
              returned,
              payload.error_code,
              Boolean(inviteCode),
              setEmail,
              setSessionId,
              setResumedInvite,
              setStep,
            );
          }
          return;
        }

        if (payload.status === "login") {
          // Atrium's headless callback set a session for us before redirecting.
          // The authorize URL carries this tab's PKCE challenge. Atrium completes
          // it from that session and sends the code back here, still without its login page.
          try {
            const verifier = createCodeVerifier();
            const challenge = await codeChallengeS256(verifier);
            rememberCodeVerifier(verifier);
            const loginUrl = await createWebLogin(undefined, {
              codeChallenge: challenge,
              redirectUri: `${window.location.origin}/auth`,
            });
            if (gone) return;
            rememberOAuthState(new URL(loginUrl).searchParams.get("state") ?? "");
            window.location.assign(authorizeArmUrl(runtimeConfig.appBaseUrl, loginUrl));
          } catch (reason) {
            setError(errorMessage(reason));
            setStep(readDeviceUserCode() ? "device_signin" : "home");
          }
          return;
        }

        if (payload.status === "onboard") {
          if (!payload.continue_token) {
            setError("Social sign-in didn't carry an onboarding token. Try again.");
            setStep(readDeviceUserCode() ? "device_signin" : "home");
            return;
          }
          setSocialContinueToken(payload.continue_token);
          setFullName(
            [payload.given_name, payload.family_name].filter(Boolean).join(" ").trim(),
          );
          setStep("social_org");
          return;
        }

        if (payload.status === "choose") {
          if (!payload.continue_token || !payload.memberships?.length) {
            setError("Social sign-in couldn't load your organizations. Try again.");
            setStep(readDeviceUserCode() ? "device_signin" : "home");
            return;
          }
          setSocialContinueToken(payload.continue_token);
          setSocialMemberships(payload.memberships);
          setStep("social_choose");
          return;
        }
      } catch (reason) {
        if (gone) return;
        setError(errorMessage(reason));
        if (readDeviceUserCode()) {
          setStep("device_signin");
        } else {
          restoreSocialContext(
            returned,
            undefined,
            Boolean(inviteCode),
            setEmail,
            setSessionId,
            setResumedInvite,
            setStep,
          );
        }
      }
    })();
    return () => {
      gone = true;
    };
  }, [hasTicket, initialTicket, returned, inviteCode]);

  // Load invite details when the card opens with an invite_code.
  useEffect(() => {
    if (!hasInvite) return;
    let gone = false;
    (async () => {
      try {
        const { invite: orgInvite } = (await api.onboarding.getOrgInviteByCode(activeInviteCode)) as {
          invite: { email: string; is_accepted: boolean; signup_org_id?: string };
        };
        if (gone) return;
        if (orgInvite.is_accepted) {
          setInviteProblem("consumed");
          setStep("invite_problem");
          return;
        }
        setInvite({ kind: "org", email: orgInvite.email, signup_org_id: orgInvite.signup_org_id });
        setStep("invite_org");
      } catch {
        try {
          const { invite: userInvite } = (await api.onboarding.getUserInviteByCode(activeInviteCode)) as {
            invite: { email: string; is_accepted: boolean; account_exists?: boolean; org_name?: string };
          };
          if (gone) return;
          if (userInvite.is_accepted) {
            setInviteProblem("consumed");
            setStep("invite_problem");
            return;
          }
          setInvite({
            kind: "user",
            email: userInvite.email,
            account_exists: Boolean(userInvite.account_exists),
            org_name: userInvite.org_name,
          });
          setStep("invite_user");
        } catch (error) {
          if (gone) return;
          const status = (error as { status?: number }).status ?? 0;
          setInviteProblem(status >= 400 && status < 500 ? "not_found" : "unreachable");
          setStep("invite_problem");
        }
      }
    })();
    return () => {
      gone = true;
    };
  }, [hasInvite, activeInviteCode]);

  // Bind the browser nonce for any onboard session the card is driving.
  useEffect(() => {
    if (!sessionId || hasInvite) return;
    let gone = false;
    binding.current ??= bindOnboardBrowser(sessionId);
    binding.current.then(
      ({ browser_nonce: nonce = "", user_code: userCode = "" }) => {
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
  }, [sessionId, hasInvite]);

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const openDashboard = (completeUrl: string, nonce: string) => {
    window.location.assign(onboardCompleteUrl(completeUrl, nonce));
    setStep("redirect");
  };

  const handoffCode = (code: string, verifier: string, redirectUri: string) => {
    const target = fragmentCallbackUrl(runtimeConfig.appBaseUrl, {
      code,
      codeVerifier: verifier,
      redirectUri,
    });
    window.location.assign(target);
    setStep("redirect");
  };

  const pkceRedirectUri = () => `${window.location.origin}/auth`;

  const beginPkceAuthorize = async (socialPin?: string) => {
    const verifier = createCodeVerifier();
    const challenge = await codeChallengeS256(verifier);
    rememberCodeVerifier(verifier);
    const loginUrl = await createWebLogin(socialPin, {
      codeChallenge: challenge,
      redirectUri: pkceRedirectUri(),
    });
    rememberOAuthState(new URL(loginUrl).searchParams.get("state") ?? "");
    window.location.assign(authorizeArmUrl(runtimeConfig.appBaseUrl, loginUrl));
  };

  const cancelDevice = () => {
    clearDeviceState();
    setDeviceDismissed(true);
    setDeviceView(null);
    setDeviceResult(null);
    setError(null);
    setStep("home");
    if (typeof window !== "undefined") window.history.replaceState({}, "", "/auth");
  };

  const finishDevice = (status: "approved" | "denied") => {
    clearDeviceState();
    setDeviceResult(status);
    setDeviceView(null);
    setStep("device_done");
    if (typeof window !== "undefined") window.history.replaceState({}, "", "/auth");
  };

  const openDeviceReview = async (input: { code: string; verifier: string; redirectUri: string }) => {
    const userCode = deviceUserCode || readDeviceUserCode();
    rememberDeviceUserCode(userCode);
    const view = await lookupDeviceAuthorization({
      userCode,
      code: input.code,
      codeVerifier: input.verifier,
      redirectUri: input.redirectUri,
    });
    setDeviceView(view);
    setDeviceScopes([]);
    setStep("device_review");
  };

  const signInWithPassword = (event: FormEvent) => {
    event.preventDefault();
    if (busy || !email.trim() || !password) return;
    void attempt(async () => {
      trackOnboarding("login_started", true, { method: "password" });
      const verifier = createCodeVerifier();
      const challenge = await codeChallengeS256(verifier);
      try {
        const minted = await submitPasswordSignIn({
          email: email.trim(),
          password,
          codeChallenge: challenge,
        });
        if (showDevice) {
          await openDeviceReview({
            code: minted.code,
            verifier,
            redirectUri: minted.redirect_uri || `${window.location.origin}/auth`,
          });
          return;
        }
        handoffCode(minted.code, verifier, minted.redirect_uri || runtimeConfig.appBaseUrl);
      } catch (reason) {
        if (showDevice && deviceNeedsBrowserSignIn(reason)) {
          rememberDeviceUserCode(deviceUserCode);
          await beginPkceAuthorize();
          return;
        }
        throw reason;
      }
    });
  };

  const submitDeviceCode = (event: FormEvent) => {
    event.preventDefault();
    const normalized = normalizeDeviceUserCode(deviceDraft);
    if (!normalized) {
      setError("Enter the code shown in your terminal.");
      return;
    }
    setDeviceUserCode(normalized);
    setDeviceDraft(normalized);
    setError(null);
    rememberDeviceUserCode(normalized);
    setStep("device_signin");
  };

  const decideDevice = (decision: "approve" | "deny") => {
    if (!deviceView || busy) return;
    void attempt(async () => {
      try {
        const result = await decideDeviceAuthorization({
          userCode: deviceView.user_code,
          decision,
          csrfToken: deviceView.csrf_token,
          optionalScopes: decision === "approve" ? deviceScopes : [],
        });
        finishDevice(result.status);
      } catch (reason) {
        if (reason instanceof AuthApiError && (reason.code === "DEVICE_CONFLICT" || reason.status === 409)) {
          clearDeviceState();
          setDeviceView(null);
        }
        throw reason;
      }
    });
  };

  const sendResetEmail = (event: FormEvent) => {
    event.preventDefault();
    if (busy || !email.trim()) return;
    void attempt(async () => {
      await requestPasswordReset(email.trim());
      setStep("forgot_sent");
    });
  };

  const forgetResetLink = () => {
    clearPasswordResetToken(tokenStore());
    if (typeof window === "undefined") return;
    window.history.replaceState({}, "", signInHrefAfterReset(window.location.href));
  };

  const returnToSignIn = () => {
    forgetResetLink();
    setResetToken("");
    setPassword("");
    setPasswordConfirm("");
    setError(null);
    setStep(signInStep());
  };

  const saveNewPassword = (event: FormEvent) => {
    event.preventDefault();
    if (busy || !resetToken || password.length < 8 || password !== passwordConfirm) return;
    void attempt(async () => {
      await submitPasswordReset({ token: resetToken, password });
      forgetResetLink();
      setResetToken("");
      setPassword("");
      setPasswordConfirm("");
      setStep("reset_done");
    });
  };

  // Returning user: SSO by org slug
  const startSso = (event: FormEvent) => {
    event.preventDefault();
    const orgSlug = slug.trim();
    if (!orgSlug || busy) return;
    persistSlug(orgSlug);
    setSsoError(null);
    void attempt(async () => {
      try {
        trackOnboarding("login_started", true, { method: "sso" });
        const redirectUrl = await requestSsoRedirectUrl(orgSlug);
        window.location.assign(redirectUrl);
      } catch {
        trackOnboarding("login_failed", false, { method: "sso", reason: "sso_start_failed" });
        setSsoError(SSO_START_ERROR);
      }
    });
  };

  // Register: Get started → ensure a session exists, then ask for email
  const beginRegister = () =>
    attempt(async () => {
      trackOnboarding("register_started", true, {});
      if (!sessionId) {
        const session = await createOnboardSession({ email: email.trim() || undefined });
        setSessionId(session.session_id);
      }
      setStep("email");
    });

  const requestCode = () =>
    attempt(async () => {
      await submitOnboardEmail(sessionId, bound.nonce, email.trim());
      trackOnboarding("register_email_sent", true, {});
      setStep("otp");
    });

  const checkCode = () =>
    attempt(async () => {
      const result = await verifyOnboardOtp(sessionId, bound.nonce, otpDigits(otp));
      trackOnboarding("register_otp_verified", true, { account: result.account });
      if (result.account === "existing" && result.complete_url) {
        openDashboard(result.complete_url, bound.nonce);
      } else {
        setStep("org");
      }
    });

  const createOrg = () =>
    attempt(async () => {
      const result = await createOnboardOrg(sessionId, bound.nonce, {
        name: orgName.trim(),
        full_name: fullName.trim(),
      });
      trackOnboarding("register_org_created", true, {});
      const cert = result.generated_certificate_bundle?.member_cert_pem;
      if (cert) downloadText("envsync-member-cert.pem", cert, "application/x-pem-file");
      openDashboard(result.complete_url, bound.nonce);
    });

  // Social onboarding: 0-membership subject names an organization. The server
  // provisions the org tied to the existing Atrium directory subject (no new
  // directory user is minted), then the browser hands off to createWebLogin()
  // which the just-established Atrium session completes without prompting.
  const createSocialOrg = () =>
    attempt(async () => {
      await onboardSocialOrganization(socialContinueToken, orgName.trim(), fullName.trim());
      trackOnboarding("register_org_created", true, { method: "social" });
      await beginPkceAuthorize();
    });

  // Social chooser: many-membership subject picks a tenant. The pin id stays
  // in this tab and is sent on this tab's createWebLogin. The server binds it
  // to that request's OAuth state. Another tab has its own pin, so it cannot
  // replace this organization.
  const chooseSocialMembership = (membershipUserId: string) =>
    attempt(async () => {
      const pin = await selectSocialTenant(socialContinueToken, membershipUserId);
      trackOnboarding("login_started", true, { method: "social_tenant_chooser" });
      await beginPkceAuthorize(pin);
    });

  // Accept stored a one-time bootstrap secret and returned its complete_url.
  // The dashboard's onboard/complete page password-grants that secret. A
  // returning-user authorize URL cannot finish for someone who has never
  // signed in at the identity host. Without a handoff (an existing account
  // that did not just set a password), stay on the invite screen.
  const continueAfterInvite = (completeUrl: string | null | undefined, nonce: string | null | undefined) => {
    if (!completeUrl || !nonce) {
      setStep("invite_done");
      return;
    }
    try {
      openDashboard(completeUrl, nonce);
    } catch (reason) {
      setError(errorMessage(reason));
      setStep("invite_done");
    }
  };

  // Invite: accept an organization invite, then hand off to the dashboard.
  const acceptOrgInvite = () =>
    attempt(async () => {
      if (invite?.kind !== "org") return;
      trackOnboarding("org_invite_accept_started", true, {});
      try {
        const website = orgWebsite.trim() || undefined;
        const result = (await api.onboarding.acceptOrgInvite(activeInviteCode, {
          org_data: { name: orgName.trim(), size: orgSize, website },
          user_data: { full_name: fullName.trim(), password },
        })) as AcceptedInvite;
        trackOnboarding("org_invite_accept_completed", true, { org_name: orgName.trim() });
        setBundle(result.generated_certificate_bundle ?? null);
        continueAfterInvite(result.complete_url, result.browser_nonce);
      } catch (reason) {
        trackOnboarding("org_invite_accept_failed", false, { reason: failureReason(reason) });
        throw reason;
      }
    });

  // Invite: accept a user invite, then hand off to the dashboard.
  const acceptUserInvite = () =>
    attempt(async () => {
      if (invite?.kind !== "user") return;
      trackOnboarding("user_invite_accept_started", true, {});
      try {
        const result = (await api.onboarding.acceptUserInvite(
          activeInviteCode,
          invite.account_exists ? {} : { full_name: fullName.trim(), password },
        )) as AcceptedInvite;
        trackOnboarding("user_invite_accept_completed", true, {});
        setBundle(result.generated_certificate_bundle ?? null);
        continueAfterInvite(result.complete_url, result.browser_nonce);
      } catch (reason) {
        trackOnboarding("user_invite_accept_failed", false, { reason: failureReason(reason) });
        throw reason;
      }
    });

  const onFormSubmit = (send: () => Promise<void>) => (event: FormEvent) => {
    event.preventDefault();
    if (!busy) void send();
  };

  if (step === "invite_loading") return <CardPage title="Checking your invite…" />;
  if (step === "invite_problem") {
    const copy = {
      not_found: {
        title: "This invite doesn’t work",
        lead: "The code is wrong or has expired. Ask whoever invited you to send a new one.",
      },
      consumed: {
        title: "This invite was already used",
        lead: "If that was you, sign in with the account you made.",
      },
      unreachable: {
        title: "We couldn’t check your invite",
        lead: "The connection failed. Try again in a moment.",
      },
    }[inviteProblem ?? "not_found"];
    return (
      <CardPage title={copy.title} lead={copy.lead}>
        {inviteProblem === "consumed" && (
          <button
            type="button"
            className={button("main", "lg", "w-full")}
            onClick={() => {
              setInviteProblem(null);
              setStep("home");
              window.history.replaceState({}, "", "/auth");
            }}
          >
            Sign in
          </button>
        )}
        {inviteProblem === "unreachable" && (
          <button
            type="button"
            className={button("main", "lg", "w-full")}
            onClick={() => window.location.reload()}
          >
            Try again
          </button>
        )}
      </CardPage>
    );
  }

  if (step === "invite_done") {
    return (
      <CardPage
        title="You’re in"
        lead="Your account is ready. Sign in to open the dashboard."
      >
        {bundle && (
          <>
            <p className="text-[15px] text-muted">
              System-generated certificates. You can find them again in the dashboard, under Account
              settings.
            </p>
            {([
              ["Root CA", "envsync-root-ca.pem", bundle.root_ca_pem],
              ["Your certificate", "envsync-member-cert.pem", bundle.member_cert_pem],
            ] as const).map(([name, file, text]) => (
              <div key={name}>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-sans text-[16px]">{name}</h2>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className={button("key", "sm")}
                      onClick={() => void navigator.clipboard.writeText(text)}
                    >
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
            ))}
          </>
        )}
        <FormError>{error ?? undefined}</FormError>
        <button
          type="button"
          className={button("main", "lg", "w-full")}
          disabled={busy}
          onClick={() => void attempt(() => beginPkceAuthorize())}
        >
          {busy ? "Opening dashboard…" : error ? "Try sign-in again" : "Sign in to get started"}
        </button>
      </CardPage>
    );
  }

  if (step === "invite_org") {
    return (
      <CardPage
        title="Complete organization setup"
        lead={`Accepting as ${invite?.email ?? ""}. Name your organization and create your account.`}
      >
        <form onSubmit={onFormSubmit(acceptOrgInvite)} className="grid gap-5">
          <Field
            id="orgName"
            label="Organization name"
            autoComplete="organization"
            autoFocus
            value={orgName}
            disabled={busy}
            onChange={setOrgName}
          />
          <Labelled id="companySize" label="Company size">
            <Select
              id="companySize"
              placeholder="Choose a size"
              options={COMPANY_SIZES}
              value={orgSize}
              disabled={busy}
              onChange={setOrgSize}
            />
          </Labelled>
          <Field
            id="website"
            label="Website"
            type="url"
            required={false}
            placeholder="https://example.com"
            value={orgWebsite}
            disabled={busy}
            onChange={setOrgWebsite}
          />
          <Field
            id="fullName"
            label="Full name"
            autoComplete="name"
            value={fullName}
            disabled={busy}
            onChange={setFullName}
          />
          <PasswordRow
            value={password}
            disabled={busy}
            shown={passwordShown}
            onToggle={() => setPasswordShown(!passwordShown)}
            onChange={setPassword}
          />
          <FormError>{error ?? undefined}</FormError>
          <Submit
            busy={busy}
            busyWords="Setting up…"
            disabled={!orgName.trim() || !orgSize || !fullName.trim() || !password}
          >
            Complete setup
          </Submit>
        </form>
      </CardPage>
    );
  }

  if (step === "invite_user") {
    const existing = invite?.kind === "user" && invite.account_exists;
    return (
      <CardPage
        title="Join the team"
        lead={
          existing
            ? "You already have an EnvSync account. Join, then sign in the way you always do."
            : `Create your account to join ${invite?.kind === "user" ? (invite.org_name ?? "the organization") : "the organization"} that invited you.`
        }
      >
        <form onSubmit={onFormSubmit(acceptUserInvite)} className="grid gap-5">
          {!existing && (
            <>
              <Field
                id="fullName"
                label="Full name"
                autoComplete="name"
                value={fullName}
                disabled={busy}
                onChange={setFullName}
              />
              <PasswordRow
                value={password}
                disabled={busy}
                shown={passwordShown}
                onToggle={() => setPasswordShown(!passwordShown)}
                onChange={setPassword}
              />
            </>
          )}
          <FormError>{error ?? undefined}</FormError>
          <Submit
            busy={busy}
            busyWords="Joining…"
            disabled={!existing && (!fullName.trim() || !password)}
          >
            Join organization
          </Submit>
        </form>
      </CardPage>
    );
  }

  if (step === "redirect") {
    return <CardPage title="Opening the dashboard…" />;
  }

  if (step === "social_loading") {
    return <CardPage title="Finishing social sign-in…" />;
  }

  if (step === "social_org") {
    return (
      <CardPage
        title="Name your organization"
        lead={`Signed in as ${email}. Create the organization you'll administer.`}
      >
        <form onSubmit={onFormSubmit(createSocialOrg)} className="grid gap-5">
          <Field
            id="orgName"
            label="Organization name"
            autoComplete="organization"
            autoFocus
            value={orgName}
            disabled={busy}
            onChange={setOrgName}
          />
          <Field
            id="fullName"
            label="Full name"
            autoComplete="name"
            value={fullName}
            disabled={busy}
            onChange={setFullName}
          />
          <FormError>{error ?? undefined}</FormError>
          <Submit
            busy={busy}
            busyWords="Creating…"
            disabled={!orgName.trim() || !fullName.trim()}
          >
            Continue
          </Submit>
        </form>
      </CardPage>
    );
  }

  if (step === "social_choose") {
    return (
      <CardPage
        title="Choose an organization"
        lead={`Signed in as ${email}. You belong to more than one — pick where to go.`}
      >
        <div className="grid gap-3">
          {socialMemberships.map((m) => (
            <button
              key={m.user_id}
              type="button"
              data-testid={`auth-social-choose-${m.org_slug}`}
              disabled={busy}
              className={button("key", "lg", "w-full")}
              onClick={() => void chooseSocialMembership(m.user_id)}
            >
              <span className="flex flex-col items-start">
                <span className="text-ink">{m.org_name}</span>
                <span className="text-[13px] text-muted">{m.role_name}</span>
              </span>
            </button>
          ))}
        </div>
        <FormError>{error ?? undefined}</FormError>
      </CardPage>
    );
  }

  if (step === "email") {
    return (
      <CardPage title="Create your account" lead="We’ll email a 6-digit code.">
        {(initialSid || returned.sid) && bound.userCode && <PairingHint userCode={bound.userCode} />}
        <form onSubmit={onFormSubmit(requestCode)} className="grid gap-5">
          <Field
            id="email"
            label="Email"
            type="email"
            autoComplete="email"
            autoFocus
            value={email}
            disabled={busy}
            onChange={setEmail}
          />
          <FormError>{error ?? undefined}</FormError>
          <Submit busy={busy} busyWords="Sending…" disabled={!email.trim() || !bound.nonce}>
            Send code
          </Submit>
          <button
            type="button"
            disabled={busy}
            className={button("key", "lg", "w-full")}
            onClick={() => setStep("home")}
          >
            Back
          </button>
        </form>
      </CardPage>
    );
  }

  if (step === "otp") {
    return (
      <CardPage
        title="Enter the code"
        lead={
          <>
            Sent to <span className="text-ink">{email}</span>. The code expires in 10 minutes.
          </>
        }
      >
        {(initialSid || returned.sid) && bound.userCode && <PairingHint userCode={bound.userCode} />}
        <form onSubmit={onFormSubmit(checkCode)} className="grid gap-5">
          <Field
            id="otp"
            label="6-digit code"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            className="font-mono tracking-[0.3em]"
            value={otp}
            disabled={busy}
            onChange={(value) => setOtp(otpDigits(value))}
          />
          <FormError>{error ?? undefined}</FormError>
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
          <button
            type="button"
            data-testid="auth-otp-back"
            disabled={busy}
            className={button("key", "lg", "w-full")}
            onClick={() => {
              setError(null);
              setOtp("");
              setStep("home");
            }}
          >
            Back to sign in
          </button>
        </form>
      </CardPage>
    );
  }

  if (step === "org") {
    return (
      <CardPage title="Name your organization">
        {(initialSid || returned.sid) && bound.userCode && <PairingHint userCode={bound.userCode} />}
        <form onSubmit={onFormSubmit(createOrg)} className="grid gap-5">
          <Field
            id="orgName"
            label="Organization name"
            autoComplete="organization"
            autoFocus
            value={orgName}
            disabled={busy}
            onChange={setOrgName}
          />
          <Field
            id="fullName"
            label="Full name"
            autoComplete="name"
            value={fullName}
            disabled={busy}
            onChange={setFullName}
          />
          <FormError>{error ?? undefined}</FormError>
          <Submit
            busy={busy}
            busyWords="Creating…"
            disabled={!orgName.trim() || !fullName.trim()}
          >
            Continue
          </Submit>
        </form>
      </CardPage>
    );
  }

  if (step === "forgot") {
    return (
      <CardPage title="Reset your password" lead="We'll email a link if an account uses this address.">
        <form onSubmit={sendResetEmail} className="grid gap-5">
          <Field
            id="email"
            label="Email"
            type="email"
            autoComplete="email"
            autoFocus
            value={email}
            disabled={busy}
            onChange={setEmail}
          />
          <FormError>{error ?? undefined}</FormError>
          <Submit busy={busy} busyWords="Sending…" disabled={!email.trim()}>
            Email me a link
          </Submit>
          <button
            type="button"
            data-testid="auth-forgot-back"
            disabled={busy}
            className={button("key", "lg", "w-full")}
            onClick={() => {
              setError(null);
              setStep("home");
            }}
          >
            Back to sign in
          </button>
        </form>
      </CardPage>
    );
  }

  if (step === "forgot_sent") {
    return (
      <CardPage title="Check your email" lead={PASSWORD_RESET_SENT}>
        <button
          type="button"
          data-testid="auth-forgot-done"
          className={button("main", "lg", "w-full")}
          onClick={() => setStep("home")}
        >
          Back to sign in
        </button>
      </CardPage>
    );
  }

  if (step === "reset" && !resetToken) {
    return (
      <CardPage title="This link doesn't work" lead="That reset link is invalid or has expired.">
        <button
          type="button"
          className={button("main", "lg", "w-full")}
          onClick={returnToSignIn}
        >
          Back to sign in
        </button>
      </CardPage>
    );
  }

  if (step === "reset") {
    const mismatch = passwordConfirm.length > 0 && password !== passwordConfirm;
    return (
      <CardPage title="Choose a new password" lead="Use at least 8 characters.">
        <form onSubmit={saveNewPassword} className="grid gap-5">
          <PasswordRow
            id="password"
            label="New password"
            value={password}
            shown={passwordShown}
            disabled={busy}
            autoComplete="new-password"
            onToggle={() => setPasswordShown((value) => !value)}
            onChange={setPassword}
          />
          <PasswordRow
            id="password-confirm"
            label="Confirm password"
            value={passwordConfirm}
            shown={confirmShown}
            disabled={busy}
            autoComplete="new-password"
            onToggle={() => setConfirmShown((value) => !value)}
            onChange={setPasswordConfirm}
          />
          {mismatch && <FormError>Those passwords do not match.</FormError>}
          {error && <FormError>{error}</FormError>}
          <Submit
            busy={busy}
            busyWords="Updating…"
            disabled={!resetToken || password.length < 8 || password !== passwordConfirm}
          >
            Update password
          </Submit>
          <button
            type="button"
            disabled={busy}
            className={button("key", "lg", "w-full")}
            onClick={returnToSignIn}
          >
            Back to sign in
          </button>
        </form>
      </CardPage>
    );
  }

  if (showDevice && step === "device_code") {
    return (
      <DeviceCodeStep
        code={deviceDraft}
        error={error}
        busy={busy}
        onChange={setDeviceDraft}
        onSubmit={submitDeviceCode}
        onCancel={cancelDevice}
      />
    );
  }

  if (showDevice && step === "device_review" && deviceView) {
    return (
      <DeviceReview
        clientName={deviceView.client_name}
        email={deviceView.account.email}
        userCode={deviceView.user_code}
        scopes={deviceView.scopes}
        selected={deviceScopes}
        error={error}
        busy={busy}
        onToggle={(name, checked) => {
          setDeviceScopes((current) =>
            checked ? [...current, name] : current.filter((item) => item !== name),
          );
        }}
        onApprove={() => decideDevice("approve")}
        onDeny={() => decideDevice("deny")}
        onCancel={cancelDevice}
      />
    );
  }

  if (step === "device_done" && deviceResult) {
    return <DeviceDone status={deviceResult} />;
  }

  if (step === "reset_done") {
    return (
      <CardPage title="Password updated" lead="You can sign in with the new password.">
        <button
          type="button"
          data-testid="auth-reset-done"
          className={button("main", "lg", "w-full")}
          onClick={returnToSignIn}
        >
          Back to sign in
        </button>
      </CardPage>
    );
  }

  if (step === "sso") {
    return (
      <CardPage title="Continue with SSO" lead="Use your organization's sign-in.">
        <form onSubmit={startSso} className="grid gap-4">
          <Field
            id="org-slug"
            label="Organization slug"
            autoComplete="organization"
            placeholder="acme-corp"
            autoFocus
            value={slug}
            disabled={busy}
            onChange={setSlug}
          />
          {ssoError && <FormError>{ssoError}</FormError>}
          <button
            type="submit"
            disabled={busy || !slug.trim()}
            data-testid="auth-sso-submit"
            className={button("main", "lg", "w-full")}
          >
            Continue
          </button>
          <button
            type="button"
            data-testid="auth-sso-back"
            disabled={busy}
            className={button("key", "lg", "w-full")}
            onClick={() => {
              setSsoError(null);
              setStep(signInStep());
            }}
          >
            Back
          </button>
        </form>
      </CardPage>
    );
  }

  const deviceSignIn = showDevice && step === "device_signin";
  return (
    <CardPage
      title={deviceSignIn ? "Sign in to approve" : "Sign in to EnvSync"}
      lead={
        deviceSignIn
          ? "Use your email and password, or another sign-in. Nothing is approved until you confirm."
          : "Use your email and password, or another sign-in."
      }
    >
      {deviceSignIn && <DeviceCodeNote userCode={deviceUserCode} />}
      <form onSubmit={signInWithPassword} className="grid gap-4">
        <Field
          id="email"
          label="Email"
          type="email"
          autoComplete="username"
          value={email}
          disabled={busy}
          onChange={setEmail}
        />
        <PasswordRow
          value={password}
          shown={passwordShown}
          disabled={busy}
          autoComplete="current-password"
          labelExtra={
            <button
              type="button"
              data-testid="auth-forgot-password"
              className="inline-flex cursor-pointer items-center text-[14px] text-muted hover:text-ink pointer-coarse:min-h-11 pointer-coarse:px-2"
              disabled={busy}
              onClick={() => {
                setError(null);
                setPassword("");
                setStep("forgot");
              }}
            >
              Forgot password?
            </button>
          }
          onToggle={() => setPasswordShown((value) => !value)}
          onChange={setPassword}
        />
        {error && <FormError>{error}</FormError>}
        <Submit busy={busy} busyWords="Signing in…" disabled={!email.trim() || !password}>
          Sign in
        </Submit>
      </form>

      <div className="grid gap-2">
        <SocialButton
          provider="github"
          label="Continue with GitHub"
          beforeLeave={deviceSignIn ? () => rememberDeviceUserCode(deviceUserCode) : undefined}
          context={{ invite: activeInviteCode, sid: sessionId, email }}
        />
        <SocialButton
          provider="google"
          label="Continue with Google"
          beforeLeave={deviceSignIn ? () => rememberDeviceUserCode(deviceUserCode) : undefined}
          context={{ invite: activeInviteCode, sid: sessionId, email }}
        />
        <button
          type="button"
          data-testid="auth-sso"
          className={button("key", "lg", "w-full")}
          disabled={busy}
          onClick={() => {
            setError(null);
            setStep("sso");
          }}
        >
          Continue with SSO
        </button>
      </div>

      {!deviceSignIn && (
        <>
          <div className="flex items-center gap-3 text-[14px] text-muted">
            <span className="h-px flex-1 bg-line" />
            new to EnvSync?
            <span className="h-px flex-1 bg-line" />
          </div>

          <button
            type="button"
            data-testid="auth-get-started"
            className={button("main", "lg", "w-full")}
            disabled={busy}
            onClick={() => void beginRegister()}
          >
            Get started
          </button>
        </>
      )}
      {deviceSignIn && (
        <button type="button" className={button("soft", "lg", "w-full")} disabled={busy} onClick={cancelDevice}>
          Cancel
        </button>
      )}
    </CardPage>
  );
}

function PairingHint({ userCode }: { userCode: string }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-[15px] text-muted">
      Matches your terminal
      <span
        data-testid="auth-pairing-code"
        className="rounded-mark bg-ground px-2 py-0.5 font-mono text-ink inset-ring inset-ring-line"
      >
        {userCode}
      </span>
    </p>
  );
}

function tokenStore() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function loadReturnedSocialContext(): SocialReturnContext {
  if (typeof window === "undefined") return { ...EMPTY_SOCIAL_CONTEXT };
  return consumeSocialReturnContext(tokenStore());
}

const SOCIAL_CONTEXT_ERRORS = new Set(["social_cancelled", "provider_rejected", "invalid_state"]);

/**
 * Put invite, sid, and email back after a social failure. email_in_use and
 * other account outcomes stay on the sign-in card. Cancel, provider rejection,
 * and an expired link resume the screen the person left.
 */
function restoreSocialContext(
  context: SocialReturnContext,
  errorCode: string | undefined,
  urlInvite: boolean,
  setEmail: (value: string | ((current: string) => string)) => void,
  setSessionId: (value: string | ((current: string) => string)) => void,
  setResumedInvite: (value: string) => void,
  setStep: (value: Step) => void,
) {
  if (context.email) setEmail((current) => current || context.email);
  if (context.sid) setSessionId((current) => current || context.sid);
  const resume = errorCode === undefined || SOCIAL_CONTEXT_ERRORS.has(errorCode);
  if (!resume) {
    setStep("home");
    return;
  }
  if (context.invite && !urlInvite) {
    setResumedInvite(context.invite);
    setStep("invite_loading");
    return;
  }
  if (context.sid) {
    setStep("email");
    return;
  }
  setStep("home");
}

function PasswordRow({
  id = "password",
  label = "Password",
  labelExtra,
  value,
  shown,
  disabled,
  autoComplete = "new-password",
  onToggle,
  onChange,
}: {
  id?: string;
  label?: string;
  labelExtra?: ReactNode;
  value: string;
  shown: boolean;
  disabled?: boolean;
  autoComplete?: string;
  onToggle: () => void;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-[15px] font-medium">
          {label}
        </label>
        {labelExtra}
      </div>
      <div className="relative">
        <input
          id={id}
          type={shown ? "text" : "password"}
          autoComplete={autoComplete}
          required
          value={value}
          disabled={disabled}
          className="min-h-12 w-full rounded-control bg-ground pr-18 pl-4 text-[16px] text-ink inset-ring inset-ring-line-strong placeholder:text-muted disabled:opacity-60"
          onChange={(event) => onChange(event.target.value)}
        />
        <button
          type="button"
          aria-pressed={shown}
          aria-label="Show what you typed"
          className="absolute inset-y-0 right-0 min-w-16 cursor-pointer px-4 text-[15px] text-muted hover:text-ink"
          onClick={onToggle}
        >
          {shown ? "Hide" : "Show"}
        </button>
      </div>
    </div>
  );
}

function SocialButton({
  provider,
  label,
  beforeLeave,
  context,
}: {
  provider: SocialProviderId;
  label: string;
  beforeLeave?: () => void;
  context: SocialReturnContext;
}) {
  const start = () => {
    beforeLeave?.();
    // Round-trip back to the same landing /auth page. Atrium checks this URL
    // against `social.return_allowlist` server-side; if the operator hasn't
    // added it, Begin returns 400 and the browser stays here. Invite, sid, and
    // email ride in sessionStorage because this URL must stay exactly origin/auth.
    const returnTo = socialReturnTo(window.location.origin);
    rememberSocialReturnContext(tokenStore(), context);
    trackOnboarding("login_started", true, { method: `social_${provider}` });
    window.location.assign(socialLoginUrl(provider, returnTo));
  };
  return (
    <button
      type="button"
      data-testid={`auth-social-${provider}`}
      className={button("key", "lg", "w-full gap-2")}
      onClick={start}
    >
      <ProviderIcon provider={provider} />
      {label}
    </button>
  );
}

function ProviderIcon({ provider }: { provider: SocialProviderId }) {
  if (provider === "github") {
    return (
      <svg viewBox="0 0 16 16" className="size-4" aria-hidden="true">
        <path
          fill="currentColor"
          d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 48 48" className="size-4" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3.1l5.7-5.7C34.2 6.1 29.4 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.3-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 16 19 12 24 12c3.1 0 5.8 1.2 8 3.1l5.7-5.7C34.2 6.1 29.4 4 24 4 16.3 4 9.6 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 10-2 13.6-5.2l-6.3-5.3C29.3 35.1 26.8 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-1.1 3.2-3.5 5.7-6.6 7.2l.1.1 6.3 5.3C37.4 38.3 44 34 44 24c0-1.2-.1-2.3-.4-3.5z" />
    </svg>
  );
}

// `SSO_UNAVAILABLE` is kept as a public constant for tests reading the exact copy.
export { SSO_UNAVAILABLE };
