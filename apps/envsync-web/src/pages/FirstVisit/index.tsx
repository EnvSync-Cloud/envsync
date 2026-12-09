import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { runtimeConfig } from "@/utils/runtime-config";

export default function FirstVisitPage() {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const response = await fetch(`${runtimeConfig.apiBaseUrl.replace(/\/$/, "")}/api/setup/first-visit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          org_name: String(data.get("org_name") ?? ""),
          org_slug: String(data.get("org_slug") ?? "") || undefined,
          admin_email: String(data.get("admin_email") ?? ""),
          admin_full_name: String(data.get("admin_full_name") ?? "") || undefined,
          admin_password: String(data.get("admin_password") ?? ""),
        }),
      });
      const body = await response.json().catch(() => null) as { error?: string; code?: string } | null;
      if (response.status === 409 && body?.code === "FIRST_VISIT_COMPLETE") {
        setDone(true);
        return;
      }
      if (!response.ok) {
        setError(body?.error || "This install could not be set up.");
        return;
      }
      setDone(true);
    } catch {
      setError("This install could not be set up.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md" data-testid="first-visit-card">
        <CardHeader>
          <CardTitle>Set up EnvSync</CardTitle>
          <CardDescription>
            Create the first organization for this install. Later organizations stay on the deploy CLI.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {done ? (
            <div className="space-y-4" data-testid="first-visit-done">
              <p className="text-sm text-muted-foreground">The organization is ready. Sign in with the admin email you entered.</p>
              <Button type="button" className="w-full" onClick={() => navigate("/login")}>
                Continue to sign in
              </Button>
            </div>
          ) : (
            <form className="space-y-4" onSubmit={(event) => void submit(event)}>
              <div className="space-y-2">
                <Label htmlFor="org_name">Organization</Label>
                <Input id="org_name" name="org_name" required data-testid="first-visit-org-name" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="admin_full_name">Your name</Label>
                <Input id="admin_full_name" name="admin_full_name" data-testid="first-visit-name" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="admin_email">Email</Label>
                <Input id="admin_email" name="admin_email" type="email" required autoComplete="email" data-testid="first-visit-email" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="admin_password">Password</Label>
                <Input id="admin_password" name="admin_password" type="password" required autoComplete="new-password" data-testid="first-visit-password" />
              </div>
              {error ? <p className="text-sm text-destructive" data-testid="first-visit-error">{error}</p> : null}
              <Button type="submit" className="w-full" disabled={pending} data-testid="first-visit-submit">
                {pending ? "Creating…" : "Create organization"}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
