/**
 * Unit tests for the real KMSClient.vaultBatchRead — chunking, per-key error
 * mapping, and the UNIMPLEMENTED → per-key Read fallback used when the
 * miniKMS sidecar is older than the Vault.BatchRead rollout.
 */
import { afterEach, describe, expect, test } from "bun:test";
import * as grpc from "@grpc/grpc-js";

import {
	KMSClient,
	VAULT_BATCH_READ_MAX_KEYS,
} from "@/libs/kms/kms-client";
import {
	createRealKmsClientWithTransport,
	grpcStatusError,
	type RecordedUnaryCall,
} from "../helpers/real-kms-transport";

type CleanupHandle = { close: () => void };
let activeClient: CleanupHandle | null = null;

afterEach(() => {
	activeClient?.close();
	activeClient = null;
});

function emptyVaultReadResponse(key: string, orgId: string, scopeId: string, entryType: string) {
	return {
		id: `vault-${key}`,
		org_id: orgId,
		scope_id: scopeId,
		entry_type: entryType,
		key,
		env_type_id: "env-1",
		encrypted_value: Buffer.from(`cipher-${key}`),
		key_version_id: `kv-${key}`,
		version: 1,
		created_at: { seconds: "100" },
		created_by: "tester",
		ecies_ephemeral_pub: Buffer.alloc(0),
		member_wrap_ephemeral_pub: Buffer.alloc(0),
		member_wrapped_orgca_key: Buffer.alloc(0),
	};
}

describe("KMSClient.vaultBatchRead", () => {
	test("returns per-key results in request order", async () => {
		const handle = createRealKmsClientWithTransport(call => {
			if (call.method === "BatchRead") {
				const req = call.request as { keys: string[]; org_id: string; scope_id: string; entry_type: string };
				return {
					items: req.keys.map(key => ({
						key,
						entry: emptyVaultReadResponse(key, req.org_id, req.scope_id, req.entry_type),
						error_code: "",
						error_message: "",
					})),
				};
			}
			return grpcStatusError(grpc.status.UNKNOWN, `unexpected method ${call.method}`);
		});
		activeClient = handle;

		const results = await handle.client.vaultBatchRead(
			{
				orgId: "org-1",
				scopeId: "app-1",
				entryType: "env",
				envTypeId: "env-1",
				keys: ["BETA", "ALPHA", "GAMMA"],
			},
			"session-token",
		);
		expect(results.map(item => item.key)).toEqual(["BETA", "ALPHA", "GAMMA"]);
		expect(results.every(item => item.result)).toBe(true);
		expect(handle.calls.filter(c => c.method === "BatchRead").length).toBe(1);
	});

	test("chunks requests exceeding the 200-key cap into sequential BatchRead calls", async () => {
		const receivedKeyCounts: number[] = [];
		const handle = createRealKmsClientWithTransport(call => {
			if (call.method !== "BatchRead") {
				return grpcStatusError(grpc.status.UNKNOWN, `unexpected method ${call.method}`);
			}
			const req = call.request as { keys: string[]; org_id: string; scope_id: string; entry_type: string };
			receivedKeyCounts.push(req.keys.length);
			return {
				items: req.keys.map(key => ({
					key,
					entry: emptyVaultReadResponse(key, req.org_id, req.scope_id, req.entry_type),
					error_code: "",
					error_message: "",
				})),
			};
		});
		activeClient = handle;

		const totalKeys = VAULT_BATCH_READ_MAX_KEYS * 2 + 37;
		const keys = Array.from({ length: totalKeys }, (_, idx) => `K${String(idx).padStart(4, "0")}`);

		const results = await handle.client.vaultBatchRead(
			{ orgId: "org-1", scopeId: "app-1", entryType: "env", envTypeId: "env-1", keys },
			"session-token",
		);

		expect(results).toHaveLength(totalKeys);
		expect(results.map(r => r.key)).toEqual(keys);
		expect(receivedKeyCounts).toEqual([
			VAULT_BATCH_READ_MAX_KEYS,
			VAULT_BATCH_READ_MAX_KEYS,
			37,
		]);
		expect(receivedKeyCounts.every(count => count <= VAULT_BATCH_READ_MAX_KEYS)).toBe(true);
	});

	test("surfaces per-key error_code without failing the batch", async () => {
		const handle = createRealKmsClientWithTransport(call => {
			if (call.method !== "BatchRead") {
				return grpcStatusError(grpc.status.UNKNOWN, `unexpected method ${call.method}`);
			}
			const req = call.request as { keys: string[]; org_id: string; scope_id: string; entry_type: string };
			return {
				items: req.keys.map(key => {
					if (key === "MISSING") {
						return { key, error_code: "not_found", error_message: "" };
					}
					if (key === "BROKEN") {
						return { key, error_code: "internal", error_message: "db read failed" };
					}
					return {
						key,
						entry: emptyVaultReadResponse(key, req.org_id, req.scope_id, req.entry_type),
						error_code: "",
						error_message: "",
					};
				}),
			};
		});
		activeClient = handle;

		const results = await handle.client.vaultBatchRead(
			{
				orgId: "org-1",
				scopeId: "app-1",
				entryType: "env",
				envTypeId: "env-1",
				keys: ["OK", "MISSING", "BROKEN", "ALSO_OK"],
			},
			"session-token",
		);

		expect(results.map(r => r.key)).toEqual(["OK", "MISSING", "BROKEN", "ALSO_OK"]);
		expect(results[0]?.result).toBeDefined();
		expect(results[1]?.errorCode).toBe("not_found");
		expect(results[1]?.result).toBeUndefined();
		expect(results[2]?.errorCode).toBe("internal");
		expect(results[2]?.errorMessage).toBe("db read failed");
		expect(results[3]?.result).toBeDefined();
	});

	test("falls back to per-key Read on UNIMPLEMENTED and remembers the capability", async () => {
		let batchReadCalls = 0;
		const readCalls: string[] = [];
		const handle = createRealKmsClientWithTransport(call => {
			if (call.method === "BatchRead") {
				batchReadCalls += 1;
				return grpcStatusError(grpc.status.UNIMPLEMENTED, "BatchRead not supported");
			}
			if (call.method === "Read") {
				const req = call.request as { key: string; org_id: string; scope_id: string; entry_type: string };
				readCalls.push(req.key);
				if (req.key === "DOOMED") {
					// Validate that gRPC NOT_FOUND still maps to error_code "not_found"
					// through the fallback path.
					return grpcStatusError(grpc.status.NOT_FOUND, "vault entry not found");
				}
				return emptyVaultReadResponse(req.key, req.org_id, req.scope_id, req.entry_type);
			}
			return grpcStatusError(grpc.status.UNKNOWN, `unexpected method ${call.method}`);
		});
		activeClient = handle;

		const first = await handle.client.vaultBatchRead(
			{ orgId: "org-1", scopeId: "app-1", entryType: "env", envTypeId: "env-1", keys: ["A", "DOOMED", "B"] },
			"session-token",
		);
		expect(first.map(r => r.key)).toEqual(["A", "DOOMED", "B"]);
		expect(first[0]?.result).toBeDefined();
		expect(first[1]?.errorCode).toBe("not_found");
		expect(first[2]?.result).toBeDefined();
		expect(batchReadCalls).toBe(1);
		expect(readCalls.sort()).toEqual(["A", "B", "DOOMED"]);

		// Second call must skip the BatchRead probe entirely and go straight
		// to per-key Read on the same client instance.
		readCalls.length = 0;
		const second = await handle.client.vaultBatchRead(
			{ orgId: "org-1", scopeId: "app-1", entryType: "env", envTypeId: "env-1", keys: ["X"] },
			"session-token",
		);
		expect(second).toHaveLength(1);
		expect(second[0]?.key).toBe("X");
		expect(batchReadCalls).toBe(1);
		expect(readCalls).toEqual(["X"]);
	});

	test("preserves earlier chunks when a later chunk fails with a non-UNIMPLEMENTED error", async () => {
		// First chunk succeeds normally (200 keys), second chunk (37 keys) is
		// rejected with UNAVAILABLE. Under the old behaviour the whole call
		// threw and the caller treated every key as `internal`; the fix falls
		// back to per-key Read for the unresolved tail and keeps chunk 1.
		let batchReadCalls = 0;
		let batchReadUnavailableArmed = true;
		const readCallsForTail: string[] = [];
		const handle = createRealKmsClientWithTransport(call => {
			if (call.method === "BatchRead") {
				batchReadCalls += 1;
				if (batchReadUnavailableArmed && batchReadCalls === 2) {
					return grpcStatusError(grpc.status.UNAVAILABLE, "upstream backend transient");
				}
				const req = call.request as { keys: string[]; org_id: string; scope_id: string; entry_type: string };
				return {
					items: req.keys.map(key => ({
						key,
						entry: emptyVaultReadResponse(key, req.org_id, req.scope_id, req.entry_type),
						error_code: "",
						error_message: "",
					})),
				};
			}
			if (call.method === "Read") {
				const req = call.request as { key: string; org_id: string; scope_id: string; entry_type: string };
				readCallsForTail.push(req.key);
				return emptyVaultReadResponse(req.key, req.org_id, req.scope_id, req.entry_type);
			}
			return grpcStatusError(grpc.status.UNKNOWN, `unexpected method ${call.method}`);
		});
		activeClient = handle;

		const totalKeys = VAULT_BATCH_READ_MAX_KEYS + 37;
		const keys = Array.from({ length: totalKeys }, (_, idx) => `K${String(idx).padStart(4, "0")}`);
		const results = await handle.client.vaultBatchRead(
			{ orgId: "org-1", scopeId: "app-1", entryType: "env", envTypeId: "env-1", keys },
			"session-token",
		);

		// Every key must come back with a result preserved — the first 200
		// via the successful BatchRead, the last 37 via the per-key Read
		// fallback — and UNAVAILABLE must not have latched the capability.
		expect(results).toHaveLength(totalKeys);
		expect(results.map(r => r.key)).toEqual(keys);
		expect(results.every(r => r.result)).toBe(true);
		expect(readCallsForTail.sort()).toEqual(keys.slice(VAULT_BATCH_READ_MAX_KEYS).sort());

		// A subsequent call on this same client must still try BatchRead —
		// only UNIMPLEMENTED should set the fallback-only latch, not transient
		// transport errors.
		batchReadUnavailableArmed = false;
		readCallsForTail.length = 0;
		const second = await handle.client.vaultBatchRead(
			{ orgId: "org-1", scopeId: "app-1", entryType: "env", envTypeId: "env-1", keys: ["X"] },
			"session-token",
		);
		expect(second).toHaveLength(1);
		expect(second[0]?.result).toBeDefined();
		expect(readCallsForTail).toEqual([]);
	});

	test("Read fallback surfaces non-NOT_FOUND errors as per-key errorCode instead of failing the batch", async () => {
		// UNIMPLEMENTED forces the fallback, then per-key Read errors must
		// not be promoted to a whole-batch failure — otherwise one bad key
		// blanks every key in the list, including ones that already read.
		const handle = createRealKmsClientWithTransport(call => {
			if (call.method === "BatchRead") {
				return grpcStatusError(grpc.status.UNIMPLEMENTED, "BatchRead not supported");
			}
			if (call.method === "Read") {
				const req = call.request as { key: string; org_id: string; scope_id: string; entry_type: string };
				if (req.key === "FORBIDDEN") {
					return grpcStatusError(grpc.status.PERMISSION_DENIED, "no access");
				}
				if (req.key === "BROKEN") {
					return grpcStatusError(grpc.status.INTERNAL, "upstream crash");
				}
				if (req.key === "MISSING") {
					return grpcStatusError(grpc.status.NOT_FOUND, "vault entry not found");
				}
				return emptyVaultReadResponse(req.key, req.org_id, req.scope_id, req.entry_type);
			}
			return grpcStatusError(grpc.status.UNKNOWN, `unexpected method ${call.method}`);
		});
		activeClient = handle;

		const results = await handle.client.vaultBatchRead(
			{
				orgId: "org-1",
				scopeId: "app-1",
				entryType: "env",
				envTypeId: "env-1",
				keys: ["OK_A", "FORBIDDEN", "MISSING", "BROKEN", "OK_B"],
			},
			"session-token",
		);

		expect(results.map(r => r.key)).toEqual(["OK_A", "FORBIDDEN", "MISSING", "BROKEN", "OK_B"]);
		// Succeeded reads must survive, including both the keys before AND
		// after the failures — this was the regression that would have
		// blanked everything.
		expect(results[0]?.result).toBeDefined();
		expect(results[1]?.errorCode).toBe("permission_denied");
		expect(results[1]?.result).toBeUndefined();
		expect(results[2]?.errorCode).toBe("not_found");
		expect(results[3]?.errorCode).toBe("internal");
		expect(results[4]?.result).toBeDefined();
	});

	test("empty keys array short-circuits without calling miniKMS", async () => {
		const handle = createRealKmsClientWithTransport(call => {
			return grpcStatusError(grpc.status.UNKNOWN, `unexpected method ${call.method}`);
		});
		activeClient = handle;

		const results = await handle.client.vaultBatchRead(
			{ orgId: "org-1", scopeId: "app-1", entryType: "env", envTypeId: "env-1", keys: [] },
			"session-token",
		);
		expect(results).toEqual([]);
		expect(handle.calls).toHaveLength(0);
	});
});
