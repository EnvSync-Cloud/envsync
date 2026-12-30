import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { goToLogin } from "@/api";
import { orgAgentAccessPath } from "@/lib/app-routes";
import { exchangeStepUp, exchangeWebLogin } from "@/lib/dpop-session";
import { readLoginMethod, ssoErrorFromSearch } from "@/lib/login-auth";
import { isStepUpCallbackState } from "@/pages/AgentVault/step-up";
import { trackAction } from "@/telemetry";

function trackLoginFailed(reason: string) {
  trackAction("login_failed", {
    "envsync.event_name": "login_failed",
    "envsync.event_category": "auth",
    "envsync.surface": "web",
    "envsync.success": false,
    method: readLoginMethod(),
    reason,
  });
}

const Callback = () => {
  const initialParams = new URLSearchParams(window.location.search);
  const callbackState = initialParams.get("state");
  const ssoFailureMessage = ssoErrorFromSearch(initialParams.get("sso"));
  const [message, setMessage] = useState(
    ssoFailureMessage
      ? ssoFailureMessage
      : isStepUpCallbackState(callbackState)
        ? "Finishing step-up..."
        : "Finishing sign-in...",
  );
  const [failed, setFailed] = useState(Boolean(ssoFailureMessage));
  const [stepUpFlow, setStepUpFlow] = useState(isStepUpCallbackState(callbackState));

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // Self-host SAML failure lands here (`/auth/callback?sso=failed`). There is
    // no OIDC `code`/`state` to exchange — render the failure sentence and stop,
    // otherwise the "missing_callback" branch below would overwrite it.
    if (ssoFailureMessage) {
      trackLoginFailed("sso_start_failed");
      window.history.replaceState({}, "", "/auth/callback");
      return;
    }
    const code = params.get("code");
    const state = params.get("state");
    const providerError = params.get("error");
    const stepUp = isStepUpCallbackState(state);
    window.history.replaceState({}, "", "/auth/callback");

    if (providerError || !code || !state) {
      if (stepUp) {
        setStepUpFlow(true);
        setFailed(true);
        setMessage("Step-up did not complete. Return to Agent Access and try again.");
        return;
      }
      trackLoginFailed(providerError ? "provider_rejected" : "missing_callback");
      setFailed(true);
      setMessage("Sign-in did not complete. Start again from the sign-in page.");
      return;
    }

    let cancelled = false;
    if (stepUp) {
      setStepUpFlow(true);
      setMessage("Finishing step-up...");
      void exchangeStepUp(code, state)
        .then((returnPath) => {
          if (cancelled) return;
          window.location.assign(returnPath);
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          setFailed(true);
          setMessage(error instanceof Error ? error.message : "Step-up could not be completed.");
        });
      return () => {
        cancelled = true;
      };
    }

    void exchangeWebLogin(code, state)
      .then(() => {
        if (cancelled) return;
        trackAction("login_completed", {
          "envsync.event_name": "login_completed",
          "envsync.event_category": "auth",
          "envsync.surface": "web",
          "envsync.success": true,
          method: readLoginMethod(),
        });
        window.location.assign("/");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        trackLoginFailed("exchange_failed");
        setFailed(true);
        setMessage(
          error instanceof Error
            ? error.message
            : "Sign-in could not be completed.",
        );
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="flex items-center justify-center h-screen bg-[#0a0f1a]">
      <div className="text-center space-y-4">
        <img
          src="/EnvSync.svg"
          alt="EnvSync"
          className="w-14 h-14 mx-auto animate-pulse"
        />
        <p className="text-sm text-muted-foreground">{message}</p>
        {failed &&
          (stepUpFlow ? (
            <Link
              to={orgAgentAccessPath()}
              className="text-sm text-accent-ink underline-offset-4 hover:underline"
            >
              Back to Agent Access
            </Link>
          ) : (
            <button
              type="button"
              className="text-sm text-accent-ink underline-offset-4 hover:underline"
              onClick={() => void goToLogin()}
            >
              Back to sign in
            </button>
          ))}
      </div>
    </div>
  );
};

export default Callback;
