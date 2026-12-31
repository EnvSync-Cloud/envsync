import { beforeEach, describe, expect, test } from "bun:test";

import { assertApiKeyActive } from "@/helpers/access";
import {
	claimUsageWrite,
	flushUsageWritesForTests,
	resetUsageWritesForTests,
	scheduleUsageWrite,
	USAGE_TOUCH_INTERVAL_MS,
	usageWriteFailureCount,
} from "@/helpers/usage-touch";
import { ServiceTokenService } from "@/services/service_token.service";
import { planSessionDeviceTouch } from "@/services/session-device.service";

beforeEach(() => {
	resetUsageWritesForTests();
});

describe("last_used_at debounce", () => {
	test("claims one write per id per minute and isolates ids", () => {
		expect(claimUsageWrite("api_key", "key-a", 1_000)).toBe(true);
		expect(claimUsageWrite("api_key", "key-a", 1_000 + USAGE_TOUCH_INTERVAL_MS - 1)).toBe(false);
		expect(claimUsageWrite("api_key", "key-b", 1_000)).toBe(true);
		expect(claimUsageWrite("service_token", "key-a", 1_000)).toBe(true);
		expect(claimUsageWrite("session_device", "directory-user:jkt-a", 1_000)).toBe(true);
		expect(claimUsageWrite("session_device", "directory-user:jkt-b", 1_000)).toBe(true);
		expect(claimUsageWrite("api_key", "key-a", 1_000 + USAGE_TOUCH_INTERVAL_MS)).toBe(true);
	});

	test("schedules the underlying write once for a burst", async () => {
		let writes = 0;
		const write = async () => {
			writes += 1;
		};
		const first = Array.from({ length: 12 }, () => scheduleUsageWrite("api_key", "key-1", write, 5_000));
		expect(first.filter(Boolean)).toHaveLength(1);
		expect(writes).toBe(1);
		expect(scheduleUsageWrite("api_key", "key-1", write, 5_000 + USAGE_TOUCH_INTERVAL_MS)).toBe(true);
		expect(writes).toBe(2);
	});

	test("records a failed usage write and retries on the next claim", async () => {
		let attempts = 0;
		expect(
			scheduleUsageWrite("api_key", "key-err", async () => {
				attempts += 1;
				throw new Error(`db down org ${"6b3f0c2a-1c2d-4e5f-8a9b-0c1d2e3f4a5b"} hash ${"ab".repeat(32)}`);
			}, 8_000),
		).toBe(true);
		await flushUsageWritesForTests();
		expect(attempts).toBe(1);
		expect(usageWriteFailureCount("api_key")).toBe(1);
		expect(usageWriteFailureCount("service_token")).toBe(0);

		expect(
			scheduleUsageWrite("api_key", "key-err", async () => {
				attempts += 1;
			}, 8_000),
		).toBe(true);
		await flushUsageWritesForTests();
		expect(attempts).toBe(2);
		expect(usageWriteFailureCount("api_key")).toBe(1);
	});

	test("still rejects a deactivated key, an expired token, and a revoked device", () => {
		claimUsageWrite("api_key", "revoked-key", 10);
		claimUsageWrite("service_token", "expired-token", 10);
		claimUsageWrite("session_device", "directory-user:revoked-jkt", 10);

		expect(() => assertApiKeyActive({ id: "revoked-key", is_active: false })).toThrow(
			"API key is deactivated",
		);
		expect(() => assertApiKeyActive(null)).toThrow("Invalid API key");
		expect(
			ServiceTokenService.isCurrentlyValid({
				expires_at: new Date(Date.now() - 1_000),
			}),
		).toBe(false);
		expect(
			planSessionDeviceTouch({
				active: null,
				revoked: true,
				createIfMissing: false,
				usageDue: true,
			}),
		).toEqual({ kind: "revoked" });
		expect(
			planSessionDeviceTouch({
				active: { id: "device-1", approval_status: "pending" },
				revoked: false,
				createIfMissing: false,
				usageDue: false,
			}),
		).toEqual({
			kind: "refresh",
			id: "device-1",
			status: "pending",
			writeUsage: false,
		});
	});
});
