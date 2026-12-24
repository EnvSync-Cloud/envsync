import { managementToken } from "@/helpers/atrium-management";
import infoLogs, { LogTypes } from "@/libs/logger";
import { config } from "@/utils/env";

const DEVICE_APPROVE_PATH = "/api/devices/approve";

function internalBase() {
	return config.ATRIUM_INTERNAL_URL.replace(/\/$/, "");
}

function logApproveFailure(category: string, status?: number) {
	const statusPart = status != null ? ` status=${status}` : "";
	infoLogs(
		`Atrium device approve failed: POST ${DEVICE_APPROVE_PATH} category=${category}${statusPart}`,
		LogTypes.ERROR,
		"Identity",
	);
}

function tokenRequestStatus(error: unknown): number | undefined {
	if (!(error instanceof Error)) return undefined;
	const match = /Atrium management token request failed: (\d{3})\b/.exec(error.message);
	if (!match) return undefined;
	const status = Number(match[1]);
	if (status < 100 || status > 599) return undefined;
	return status;
}

/** Best-effort Atrium management approve of an RFC 8628 device code. */
export async function approveDeviceGrant(userCode: string, directoryUserId: string): Promise<boolean> {
	if (!userCode || !directoryUserId) return false;
	const url = `${internalBase()}${DEVICE_APPROVE_PATH}`;
	let token: string;
	try {
		token = await managementToken();
	} catch (error) {
		logApproveFailure("management_token", tokenRequestStatus(error));
		return false;
	}
	let res: Response;
	try {
		res = await fetch(url, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ user_code: userCode, user_id: directoryUserId }),
			signal: AbortSignal.timeout(10_000),
		});
	} catch {
		logApproveFailure("request_failed");
		return false;
	}
	if (res.ok) return true;
	logApproveFailure("approve", res.status);
	return false;
}
