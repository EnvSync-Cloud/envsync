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

/** Approve is shown only while device approval is on for this org and the row is pending. */
export function showDeviceApprove(
  device: { approval_status?: string | null },
  deviceApproval: boolean | undefined,
) {
  return deviceApproval === true && device.approval_status === "pending";
}
