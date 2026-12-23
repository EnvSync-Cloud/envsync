import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { completeOnboardWebSession } from "@/lib/dpop-session";
import {
  ONBOARD_SIGNIN_FAILED_MESSAGE,
  parseOnboardCompleteParams,
} from "@/lib/onboard-complete";

const OnboardComplete = () => {
  const [params] = useSearchParams();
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

    let cancelled = false;
    void completeOnboardWebSession(sessionId, nonce)
      .then(() => {
        if (cancelled) return;
        window.location.assign("/");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setFailed(true);
        setMessage(
          error instanceof Error ? error.message : ONBOARD_SIGNIN_FAILED_MESSAGE,
        );
      });

    return () => {
      cancelled = true;
    };
  }, [params]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="max-w-md text-center">
        <p className="text-sm text-muted-foreground">{message}</p>
        {failed ? (
          <p className="mt-4">
            <Link className="text-primary underline" to="/login">
              Sign in
            </Link>
          </p>
        ) : null}
      </div>
    </div>
  );
};

export default OnboardComplete;
