import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { Loader2 } from "lucide-react";

import { goToLogin } from "@/api/base";
import { getSDK } from "@/api/base";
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

type AcceptState = "loading" | "ready" | "accepting" | "done" | "error";

interface InviteSummary {
  organization_name?: string | null;
  email?: string | null;
  account_exists?: boolean | null;
}

function readErrorMessage(error: unknown): string {
  if (typeof error === "object" && error && "body" in error) {
    const body = (error as { body?: { error?: string; message?: string } }).body;
    if (body?.error) return body.error;
    if (body?.message) return body.message;
  }
  if (error instanceof Error) return error.message;
  return "Something went wrong. Please try again.";
}

/**
 * Self-host user-invite accept page. Hosted invites land on the landing auth
 * card instead; this page exists so a self-host dashboard — which has no
 * landing site deployed — still has a surface for teammates who click the
 * emailed invite link.
 */
const AcceptInvite = () => {
  const { invite_code } = useParams();
  const sdk = useMemo(() => getSDK(), []);
  const [state, setState] = useState<AcceptState>("loading");
  const [invite, setInvite] = useState<InviteSummary | null>(null);
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>("");

  useEffect(() => {
    if (!invite_code) {
      setState("error");
      setError("This invite link is missing a code.");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const response = (await sdk.onboarding.getUserInviteByCode(invite_code)) as {
          invite?: InviteSummary;
        };
        if (cancelled) return;
        if (!response?.invite) {
          setState("error");
          setError("Invite not found or already used.");
          return;
        }
        setInvite(response.invite);
        setState("ready");
      } catch (err) {
        if (cancelled) return;
        setState("error");
        setError(readErrorMessage(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [invite_code, sdk]);

  async function accept() {
    if (!invite_code) return;
    setError("");
    setState("accepting");
    try {
      await sdk.onboarding.acceptUserInvite(
        invite_code,
        invite?.account_exists
          ? {}
          : { full_name: fullName, password },
      );
      setState("done");
    } catch (err) {
      setError(readErrorMessage(err));
      setState("ready");
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Join {invite?.organization_name ?? "organization"}</CardTitle>
          <CardDescription>
            {invite?.email
              ? `This invite was sent to ${invite.email}.`
              : "Accept this invite to join."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {state === "loading" ? (
            <div className="flex justify-center py-8">
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
            </div>
          ) : null}

          {state === "ready" && invite && !invite.account_exists ? (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                void accept();
              }}
            >
              <div className="space-y-1">
                <Label htmlFor="accept-invite-name">Full name</Label>
                <Input
                  id="accept-invite-name"
                  value={fullName}
                  onChange={(event) => setFullName(event.target.value)}
                  required
                  autoComplete="name"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="accept-invite-password">Password</Label>
                <Input
                  id="accept-invite-password"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  minLength={8}
                  autoComplete="new-password"
                />
              </div>
              {error ? (
                <p className="text-sm text-destructive" role="alert">
                  {error}
                </p>
              ) : null}
              <Button type="submit" className="w-full">
                Accept invite
              </Button>
            </form>
          ) : null}

          {state === "ready" && invite?.account_exists ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                You already have an EnvSync account. Join this organization, then
                sign in the way you always do.
              </p>
              {error ? (
                <p className="text-sm text-destructive" role="alert">
                  {error}
                </p>
              ) : null}
              <Button className="w-full" onClick={() => void accept()}>
                Join organization
              </Button>
            </div>
          ) : null}

          {state === "accepting" ? (
            <div className="flex justify-center py-6">
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
            </div>
          ) : null}

          {state === "done" ? (
            <div className="space-y-3 text-center">
              <p className="text-sm text-muted-foreground">
                You are in. Sign in to continue.
              </p>
              <Button className="w-full" onClick={() => void goToLogin()}>
                Sign in
              </Button>
            </div>
          ) : null}

          {state === "error" ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
};

export default AcceptInvite;
