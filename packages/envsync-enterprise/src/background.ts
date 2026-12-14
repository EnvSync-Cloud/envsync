/**
 * Enterprise background workers.
 * Owned by envsync-enterprise — no relative monorepo paths into envsync-api/src.
 */
export async function startEnterpriseSyncWorker() {
	const { EnterpriseSyncService } = await import("./services/enterprise-sync.service.ts");
	EnterpriseSyncService.startWorker();
}

/**
 * License heartbeat implementation lives in core (lock middleware); start via
 * public package export only (peer dependency path `envsync-api/license`).
 */
export async function startLicenseHeartbeat() {
	const { startLicenseHeartbeat: start } = await import("envsync-api/license");
	await start();
}

export async function startCmkRewrapWorker() {
	const { registerCmkTenantWrappingProvider } = await import("./services/cmk.service.ts");
	const { CmkRewrapWorker } = await import("./services/cmk-rewrap.worker.ts");
	registerCmkTenantWrappingProvider();
	CmkRewrapWorker.start();
}

/**
 * Auto-revokes dynamic secret leases whose TTL has passed. The database
 * credential is dropped by the worker with no human cleanup call.
 */
export async function startDynamicLeaseExpiryWorker() {
	const { DynamicLeaseExpiryWorker } = await import("./services/dynamic-lease-expiry.worker.ts");
	DynamicLeaseExpiryWorker.start();
}

/**
 * Runs due rotation policies and revokes credentials whose dual window ended.
 */
export async function startRotationSchedulerWorker() {
	const { RotationSchedulerWorker } = await import("./services/rotation-scheduler.worker.ts");
	RotationSchedulerWorker.start();
}
