import infoLogs, { LogTypes } from "@/libs/logger";
import { atriumOrgSyncPaused, retryAtriumOrgLinks } from "@/services/atrium-org-link.service";

let workerTimer: ReturnType<typeof setInterval> | null = null;
let passRunning = false;

const WORKER_INTERVAL_MS = 30_000;

/**
 * Retries pending and failed EnvSync → Atrium org and membership links.
 * Also retries `delete_pending` rows and member rows left `unsupported`
 * because an older process had no removal route. Member rows run before
 * organization deletes in the same pass.
 */
export function startAtriumOrgLinkWorker() {
	if (workerTimer) return;
	workerTimer = setInterval(() => {
		void runAtriumOrgLinkPass();
	}, WORKER_INTERVAL_MS);
	void runAtriumOrgLinkPass();
}

export function stopAtriumOrgLinkWorkerForTests() {
	if (workerTimer) clearInterval(workerTimer);
	workerTimer = null;
}

async function runAtriumOrgLinkPass() {
	if (passRunning || atriumOrgSyncPaused()) return;
	passRunning = true;
	try {
		const result = await retryAtriumOrgLinks();
		if (result.orgs || result.members) {
			infoLogs(
				`Atrium org link retry: orgs=${result.orgs} members=${result.members}`,
				LogTypes.LOGS,
				"AtriumOrgLinkWorker",
			);
		}
	} catch (error) {
		infoLogs(
			`Atrium org link retry failed: ${error instanceof Error ? error.name : "Error"}`,
			LogTypes.ERROR,
			"AtriumOrgLinkWorker",
		);
	} finally {
		passRunning = false;
	}
}
