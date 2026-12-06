export type SessionDeviceView = {
  id: string;
  label: string;
  client_id: string;
  created_at: string;
  last_used_at: string;
  current: boolean;
  approval_status?: "active" | "pending";
};

export type SessionDeviceListBody = {
  devices: SessionDeviceView[];
  device_approval?: boolean;
};

export type DeviceAction = "approve" | "revoke";

/** Start one device action without clearing another device's in-flight action. */
export function beginDeviceAction(
  pending: Readonly<Record<string, DeviceAction>>,
  deviceId: string,
  action: DeviceAction,
): Record<string, DeviceAction> | null {
  if (Object.prototype.hasOwnProperty.call(pending, deviceId)) return null;
  return { ...pending, [deviceId]: action };
}

/** Finish one device action and leave every other device's action in place. */
export function endDeviceAction(
  pending: Readonly<Record<string, DeviceAction>>,
  deviceId: string,
): Record<string, DeviceAction> {
  if (!Object.prototype.hasOwnProperty.call(pending, deviceId)) return { ...pending };
  const next = { ...pending };
  delete next[deviceId];
  return next;
}

/** Approve is shown only while device approval is on for this org and the row is pending. */
export function showDeviceApprove(
  device: { approval_status?: string | null },
  deviceApproval: boolean | undefined,
) {
  return deviceApproval === true && device.approval_status === "pending";
}
