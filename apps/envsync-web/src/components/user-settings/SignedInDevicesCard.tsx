import { useEffect, useState } from "react";
import { MonitorSmartphone } from "lucide-react";

import { apiRequest, isReloginError, redirectToLogin } from "@/api";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useAuthContext } from "@/contexts/auth";
import { deleteDeviceKey } from "@/lib/dpop-session";

import {
  type SessionDeviceListBody,
  type SessionDeviceView,
} from "./device-approval";
import { SignedInDeviceRow } from "./device-row";

export function SignedInDevicesCard() {
  const { user } = useAuthContext();
  const [devices, setDevices] = useState<SessionDeviceView[] | null>(null);
  const [deviceApproval, setDeviceApproval] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{
    id: string;
    action: "approve" | "revoke";
  } | null>(null);

  useEffect(() => {
    if (user && user.auth_type !== "jwt") return;
    let cancelled = false;
    void apiRequest<SessionDeviceListBody>("/api/auth/sessions")
      .then((body) => {
        if (cancelled) return;
        setDevices(body.devices);
        setDeviceApproval(body.device_approval === true);
      })
      .catch(async (cause: unknown) => {
        if (cancelled) return;
        if (isReloginError(cause)) {
          await redirectToLogin(cause);
          return;
        }
        setError(
          cause instanceof Error
            ? cause.message
            : "Could not load signed-in devices.",
        );
        setDevices([]);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const approve = async (device: SessionDeviceView) => {
    setPending({ id: device.id, action: "approve" });
    setError(null);
    try {
      await apiRequest<{ id: string; approval_status: "active" }>(
        `/api/auth/sessions/${device.id}/approve`,
        { method: "POST" },
      );
      setDevices(
        (current) =>
          current?.map((item) =>
            item.id === device.id ? { ...item, approval_status: "active" } : item,
          ) ?? [],
      );
    } catch (cause) {
      if (isReloginError(cause)) {
        await redirectToLogin(cause);
        return;
      }
      setError(
        cause instanceof Error ? cause.message : "Could not approve that device.",
      );
    } finally {
      setPending(null);
    }
  };

  const revoke = async (device: SessionDeviceView) => {
    setPending({ id: device.id, action: "revoke" });
    setError(null);
    try {
      const result = await apiRequest<{ id: string; current: boolean }>(
        `/api/auth/sessions/${device.id}`,
        {
          method: "DELETE",
        },
      );
      if (result.current || device.current) {
        await deleteDeviceKey();
        window.location.assign("/login");
        return;
      }
      setDevices(
        (current) => current?.filter((item) => item.id !== device.id) ?? [],
      );
    } catch (cause) {
      if (isReloginError(cause)) {
        await redirectToLogin(cause);
        return;
      }
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not sign out that device.",
      );
    } finally {
      setPending(null);
    }
  };

  if (user && user.auth_type !== "jwt") return null;

  return (
    <Card
      className="border-border bg-card text-card-foreground rounded-xl"
      data-testid="signed-in-devices"
    >
      <CardHeader>
        <div className="flex items-center space-x-2">
          <MonitorSmartphone className="size-4 shrink-0 text-muted-foreground" />
          <div>
            <CardTitle className="text-foreground">Signed-in devices</CardTitle>
            <CardDescription>
              Each browser and CLI session has its own key. Signing out rejects
              that key.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {devices === null && (
          <p className="text-sm text-muted-foreground">Loading devices…</p>
        )}
        {devices?.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No signed-in devices yet.
          </p>
        )}
        {devices?.map((device) => (
          <SignedInDeviceRow
            key={device.id}
            device={device}
            deviceApproval={deviceApproval}
            pendingAction={pending?.id === device.id ? pending.action : null}
            onApprove={() => void approve(device)}
            onRevoke={() => void revoke(device)}
          />
        ))}
        {error && <p className="text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}
