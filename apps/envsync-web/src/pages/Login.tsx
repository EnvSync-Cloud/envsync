import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { AlertCircle, Loader2 } from "lucide-react";

import { getSDK } from "@/api/base";
import { ensureDeviceKey, rememberLoginState } from "@/lib/dpop-session";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuthContext } from "@/contexts/auth";
import { firstVisitGate } from "@/lib/first-visit-gate";
import {
  rememberLoginMethod,
  requestSsoRedirectUrl,
  SSO_SLUG_KEY,
  SSO_START_ERROR,
  ssoErrorFromSearch,
  withPasskeyLogin,
} from "@/lib/login-auth";
import { trackAction } from "@/telemetry";
import { runtimeConfig } from "@/utils/runtime-config";

function trackLoginFailed(method: "envsync" | "sso", reason: string) {
  trackAction("login_failed", {
    "envsync.event_name": "login_failed",
    "envsync.event_category": "auth",
    "envsync.surface": "web",
    "envsync.success": false,
    method,
    reason,
  });
}

function readStoredSlug() {
  try {
    return localStorage.getItem(SSO_SLUG_KEY) ?? "";
  } catch {
    return "";
  }
}

function persistSlug(slug: string) {
  try {
    localStorage.setItem(SSO_SLUG_KEY, slug);
  } catch {
    // Ignore quota / private-mode failures.
  }
}

const Login = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { isAuthenticated, isLoading } = useAuthContext();
  const showSso = !isLoading && runtimeConfig.edition !== "oss";
  const [slug, setSlug] = useState(readStoredSlug);
  const [ssoError, setSsoError] = useState(
    ssoErrorFromSearch(searchParams.get("sso")),
  );
  const [signInError, setSignInError] = useState<string | null>(null);
  const [signInPending, setSignInPending] = useState(false);
  const [ssoPending, setSsoPending] = useState(false);
  const [showSetupLink, setShowSetupLink] = useState(false);
  const actionsDisabled = isLoading || signInPending || ssoPending;
  const reportedSsoReturn = useRef(false);

  useEffect(() => {
    if (!isLoading && isAuthenticated) {
      navigate("/", { replace: true });
    }
  }, [isAuthenticated, isLoading, navigate]);

  useEffect(() => {
    if (isLoading || isAuthenticated) return;
    if (runtimeConfig.deploymentMode !== "selfhosted") return;
    let cancelled = false;
    const base = runtimeConfig.apiBaseUrl.replace(/\/$/, "");
    fetch(`${base}/api/setup/first-visit`)
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as {
          first_visit?: boolean;
          code?: string;
        } | null;
        return { response, body };
      })
      .then(({ response, body }) => {
        if (cancelled) return;
        const gate = firstVisitGate({
          status: response.status,
          code: body?.code ?? null,
          firstVisit: body?.first_visit,
        });
        if (gate !== "setup") return;
        setShowSetupLink(true);
        navigate("/setup", { replace: true });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, isLoading, navigate]);

  useEffect(() => {
    if (reportedSsoReturn.current || searchParams.get("sso") !== "failed") return;
    reportedSsoReturn.current = true;
    trackLoginFailed("sso", "sso_returned");
  }, [searchParams]);

  const handleSignIn = async (passkey = false) => {
    if (actionsDisabled) return;
    setSignInError(null);
    setSignInPending(true);
    try {
      await ensureDeviceKey();
      const response = await getSDK().access.createWebLogin();
      if (response?.loginUrl) {
        const loginUrl = passkey ? withPasskeyLogin(response.loginUrl) : response.loginUrl;
        rememberLoginState(response.loginUrl);
        rememberLoginMethod("envsync");
        window.location.href = loginUrl;
        return;
      }
      trackLoginFailed("envsync", "missing_login_url");
      setSignInError("We couldn't start sign-in. Please try again.");
    } catch (error) {
      trackLoginFailed("envsync", "start_failed");
      const message = error instanceof Error ? error.message : "";
      const storageBlocked = error instanceof DOMException
        && (error.name === "SecurityError" || error.name === "QuotaExceededError");
      setSignInError(
        storageBlocked
          ? "We couldn't start sign-in. Allow site data for this browser and try again."
          : message || "We couldn't start sign-in. Please try again.",
      );
    } finally {
      setSignInPending(false);
    }
  };

  const handleSsoLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    const orgSlug = slug.trim();
    if (!orgSlug || actionsDisabled) return;

    persistSlug(orgSlug);
    setSsoError(null);
    setSsoPending(true);
    try {
      const redirectUrl = await requestSsoRedirectUrl(
        runtimeConfig.apiBaseUrl,
        orgSlug,
      );
      if (!redirectUrl) {
        trackLoginFailed("sso", "sso_start_failed");
        setSsoError(SSO_START_ERROR);
        return;
      }
      rememberLoginMethod("sso");
      window.location.assign(redirectUrl);
    } catch {
      trackLoginFailed("sso", "sso_start_failed");
      setSsoError(SSO_START_ERROR);
    } finally {
      setSsoPending(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-md">
        <Card className="border-border shadow-lg">
          <CardHeader className="text-center">
            <img
              src="/EnvSync.svg"
              alt="EnvSync"
              className="mx-auto mb-4 size-12"
            />
            <CardTitle className="text-2xl">Sign in to EnvSync</CardTitle>
            <CardDescription>Choose how you want to continue.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <Button
              type="button"
              data-testid="login-continue"
              className="w-full"
              disabled={actionsDisabled}
              onClick={() => void handleSignIn()}
            >
              {isLoading || signInPending ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  {signInPending ? "Redirecting…" : "Loading…"}
                </>
              ) : (
                "Continue with EnvSync"
              )}
            </Button>

            <Button
              type="button"
              variant="outline"
              data-testid="login-passkey"
              className="w-full"
              disabled={actionsDisabled}
              onClick={() => void handleSignIn(true)}
            >
              Sign in with a passkey
            </Button>

            {signInError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive-text"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
                <span>{signInError}</span>
              </div>
            )}

            {showSso && (
              <>
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span className="h-px flex-1 bg-border" />
                  or
                  <span className="h-px flex-1 bg-border" />
                </div>

                <form
                  className="space-y-4"
                  onSubmit={(event) => void handleSsoLogin(event)}
                >
                  <div className="space-y-2">
                    <Label htmlFor="org-slug">Organization slug</Label>
                    <Input
                      id="org-slug"
                      data-testid="login-sso-slug"
                      value={slug}
                      onChange={(event) => setSlug(event.target.value)}
                      autoComplete="organization"
                      placeholder="acme-corp"
                      disabled={actionsDisabled}
                    />
                  </div>

                  {ssoError && (
                    <div
                      role="alert"
                      data-testid="login-sso-error"
                      className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive-text"
                    >
                      <AlertCircle className="mt-0.5 size-4 shrink-0" />
                      <span>{ssoError}</span>
                    </div>
                  )}

                  <Button
                    type="submit"
                    variant="outline"
                    data-testid="login-sso-submit"
                    className="w-full"
                    disabled={actionsDisabled || !slug.trim()}
                  >
                    {ssoPending ? (
                      <>
                        <Loader2 className="mr-2 size-4 animate-spin" />
                        Starting SSO…
                      </>
                    ) : (
                      "Continue with SSO"
                    )}
                  </Button>
                </form>
              </>
            )}
            {runtimeConfig.deploymentMode === "selfhosted" && showSetupLink ? (
              <p className="mt-4 text-center text-sm text-muted-foreground">
                <a className="underline" href="/setup" data-testid="login-first-visit">
                  Set up this install
                </a>
              </p>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default Login;
