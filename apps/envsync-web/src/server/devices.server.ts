import "@tanstack/react-start/server-only";
import { api } from "./api.server";

const COMMAND_LINE = process.env.ATRIUM_CLI_CLIENT_ID || "envsync-cli";

/** Where this person is signed in, newest first. The API shows nobody else's. */
export async function readDevices() {
  const { devices, device_approval: approval = false } = await api.authentication.listSessionDevices();
  return {
    approval,
    devices: devices.map((device) => ({
      id: device.id,
      name: device.label,
      commandLine: device.client_id === COMMAND_LINE,
      current: device.current,
      waiting: device.approval_status === "pending",
      firstSeen: device.created_at,
      lastSeen: device.last_used_at,
    })),
  };
}
export type Device = Awaited<ReturnType<typeof readDevices>>["devices"][number];
