import { managementToken } from "@/helpers/atrium-management";
import infoLogs, { LogTypes } from "@/libs/logger";
import { config } from "@/utils/env";

const DEVICE_APPROVE_PATH = "/api/devices/approve";

function internalBase() {
	return config.ATRIUM_INTERNAL_URL.replace(/\/$/, "");
}

/** Best-effort Atrium management approve of an RFC 8628 device code. */
export async function approveDeviceGrant(userCode: string, directoryUserId: string): Promise<boolean> {
	if (!userCode || !directoryUserId) return false;
	const url = `${internalBase()}${DEVICE_APPROVE_PATH}`;
	try {
		const token = await managementToken();
		const res = await fetch(url, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ user_code: userCode, user_id: directoryUserId }),
			signal: AbortSignal.timeout(10_000),
		});
		if (res.ok) return true;
		infoLogs(
			`Atrium device approve failed: POST ${DEVICE_APPROVE_PATH} status=${res.status}`,
			LogTypes.ERROR,
			"Identity",
		);
		return false;
	} catch (error) {
		infoLogs(
			`Atrium device approve failed: POST ${DEVICE_APPROVE_PATH} ${error instanceof Error ? error.message : "unknown"}`,
			LogTypes.ERROR,
			"Identity",
		);
		return false;
	}
}
