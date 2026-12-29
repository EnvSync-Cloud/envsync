import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { redirectToLogin } from "@/api";
import { useAuthContext } from "@/contexts/auth";
import { completeOnboardWebSession } from "@/lib/dpop-session";
import {
  finishOnboardComplete,
  ONBOARD_SIGNIN_FAILED_MESSAGE,
  parseOnboardCompleteParams,
} from "@/lib/onboard-complete";

const OnboardComplete = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { reloadSession } = useAuthContext();
  const startedRef = useRef(false);
  const [message, setMessage] = useState("Finishing sign-in…");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const { sessionId, nonce } = parseOnboardCompleteParams(`?${params.toString()}`);
    window.history.replaceState({}, "", "/onboard/complete");

    if (!sessionId || !nonce) {
      setFailed(true);
      setMessage("This sign-in link is missing a session. Run envsync onboard again.");
      return;
    }

    if (startedRef.current) return;
    startedRef.current = true;

    void finishOnboardComplete({
      sessionId,
      nonce,
      completeSession: completeOnboardWebSession,
      reloadSession,
      navigateHome: () => navigate("/", { replace: true }),
    }).catch((error: unknown) => {
      setFailed(true);
      setMessage(
        error instanceof Error ? error.message : ONBOARD_SIGNIN_FAILED_MESSAGE,
      );
    });
  }, [params, navigate, reloadSession]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="max-w-md text-center">
        <p className="text-sm text-muted-foreground">{message}</p>
        {failed ? (
          <p className="mt-4">
            <button
              type="button"
              className="text-primary underline"
              onClick={() => void redirectToLogin()}
            >
              Sign in
            </button>
          </p>
        ) : null}
      </div>
    </div>
  );
};

export default OnboardComplete;
