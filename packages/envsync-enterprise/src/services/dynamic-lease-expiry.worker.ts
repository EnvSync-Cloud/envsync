import infoLogs, { LogTypes } from "envsync-api/ports/logger";
import { AuditLogService } from "envsync-api/ports/services";

import { DynamicSecretService } from "./dynamic_secret.service";

let workerTimer: ReturnType<typeof setInterval> | null = null;
let isWorkerPassRunning = false;

const WORKER_INTERVAL_MS = 15_000;

/**
 * Drops the database credential of every dynamic secret lease past its expiry
 * and marks the lease revoked. Runs on its own: no cleanup call is needed.
 */
export class DynamicLeaseExpiryWorker {
	public static start() {
		if (workerTimer) {
			return;
		}
		workerTimer = setInterval(() => {
			void this.runOnce().catch(error => {
				infoLogs(
					`Dynamic lease expiry worker pass failed: ${error instanceof Error ? error.message : String(error)}`,
					LogTypes.ERROR,
					"DynamicLeaseExpiryWorker",
				);
			});
		}, WORKER_INTERVAL_MS);
		void this.runOnce().catch(error => {
			infoLogs(
				`Initial dynamic lease expiry worker pass failed: ${error instanceof Error ? error.message : String(error)}`,
				LogTypes.ERROR,
				"DynamicLeaseExpiryWorker",
			);
		});
	}

	public static stop() {
		if (workerTimer) {
			clearInterval(workerTimer);
			workerTimer = null;
		}
	}

	/** One worker pass. Returns the leases that were expired and revoked. */
	public static async runOnce() {
		if (isWorkerPassRunning) {
			return { cleaned: 0, expired: [] as Awaited<ReturnType<typeof DynamicSecretService.expireLeases>>["expired"] };
		}
		isWorkerPassRunning = true;
		try {
			const { expired, cleaned } = await DynamicSecretService.expireLeases();
			for (const lease of expired) {
				// audit_log.user_id references users(id); rows without a known
				// creator are logged only.
				if (!lease.created_by) continue;
				await AuditLogService.notifyAuditSystem({
					action: "dynamic_secret_lease_expired",
					org_id: lease.org_id,
					user_id: lease.created_by,
					details: {
						lease_id: lease.id,
						engine_id: lease.engine_id,
						app_id: lease.app_id,
						env_type_id: lease.env_type_id,
						variable_key: lease.variable_key,
						decision: "allow",
						reason: "expired",
					},
					message: "Dynamic secret lease expired and its credential was dropped.",
				});
			}
			if (cleaned > 0) {
				infoLogs(`Expired ${cleaned} dynamic secret lease(s)`, LogTypes.LOGS, "DynamicLeaseExpiryWorker");
			}
			return { cleaned, expired };
		} finally {
			isWorkerPassRunning = false;
		}
	}
}
