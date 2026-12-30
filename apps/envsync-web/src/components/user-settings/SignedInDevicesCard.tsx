import { useEffect, useRef, useState } from "react";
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
  beginDeviceAction,
  endDeviceAction,
  type DeviceAction,
  type SessionDeviceListBody,
  type SessionDeviceView,
} from "./device-approval";
import { SignedInDeviceRow } from "./device-row";

export function SignedInDevicesCard() {
  const { user } = useAuthContext();
  const [devices, setDevices] = useState<SessionDeviceView[] | null>(null);
  const [deviceApproval, setDeviceApproval] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Record<string, DeviceAction>>({});
  const inFlight = useRef(new Set<string>());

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

  const runDeviceAction = async (
    device: SessionDeviceView,
    action: DeviceAction,
    work: () => Promise<void>,
    fallback: string,
  ) => {
    if (inFlight.current.has(device.id)) return;
    inFlight.current.add(device.id);
    setPending((current) => beginDeviceAction(current, device.id, action) ?? current);
    setError(null);
    try {
      await work();
    } catch (cause) {
      if (isReloginError(cause)) {
        await redirectToLogin(cause);
        return;
      }
      setError(cause instanceof Error ? cause.message : fallback);
    } finally {
      inFlight.current.delete(device.id);
      setPending((current) => endDeviceAction(current, device.id));
    }
  };

  const approve = (device: SessionDeviceView) =>
    runDeviceAction(
      device,
      "approve",
      async () => {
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
      },
      "Could not approve that device.",
    );

  const revoke = (device: SessionDeviceView) =>
    runDeviceAction(
      device,
      "revoke",
      async () => {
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
      },
      "Could not sign out that device.",
    );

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
            pendingAction={pending[device.id] ?? null}
            onApprove={() => void approve(device)}
            onRevoke={() => void revoke(device)}
          />
        ))}
        {error && <p className="text-sm text-destructive-text">{error}</p>}
      </CardContent>
    </Card>
  );
}
