import infoLogs, { LogTypes } from "@/libs/logger";
import { OnboardService } from "@/services/onboard.service";
import { SignupOtpService } from "@/services/signup-otp.service";

let workerTimer: ReturnType<typeof setInterval> | null = null;
let isWorkerPassRunning = false;

const WORKER_INTERVAL_MS = 5 * 60 * 1000;

export function startOnboardJanitor() {
	if (workerTimer) {
		return;
	}
	workerTimer = setInterval(() => {
		void runOnboardJanitorPass();
	}, WORKER_INTERVAL_MS);
	void runOnboardJanitorPass();
}

async function runOnboardJanitorPass() {
	if (isWorkerPassRunning) {
		return;
	}
	isWorkerPassRunning = true;
	try {
		await OnboardService.expireStale();
		await SignupOtpService.purgeExpired();
	} catch (error) {
		infoLogs(
			`Onboard janitor failed: ${error instanceof Error ? error.message : String(error)}`,
			LogTypes.ERROR,
			"OnboardJanitor",
		);
	} finally {
		isWorkerPassRunning = false;
	}
}
