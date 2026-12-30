import { createHash } from "node:crypto";

/** Genesis hash for the first entry in an org audit chain. */
export const AUDIT_GENESIS_HASH = "0000000000000000000000000000000000000000000000000000000000000000";

/**
 * hash = SHA256(previous_hash + timestamp + action + org_id + user_id + details)
 * Timestamp is the ISO string stored on the audit row, so a reader can recompute the link.
 */
export function computeAuditEntryHash(
	previousHash: string,
	timestamp: string,
	action: string,
	orgId: string,
	userId: string,
	details: string,
): string {
	const data = previousHash + timestamp + action + orgId + userId + details;
	return createHash("sha256").update(data).digest("hex");
}

export type AuditChainInput = {
	timestamp: string;
	action: string;
	orgId: string;
	userId: string;
	details: string;
};

export function nextAuditLink(previousHash: string, event: AuditChainInput) {
	const entryHash = computeAuditEntryHash(
		previousHash,
		event.timestamp,
		event.action,
		event.orgId,
		event.userId,
		event.details,
	);
	return { previousHash, entryHash };
}

export type AuditChainEvent = AuditChainInput & {
	id: string;
	createdAtMs: number;
};

export type LinkedAuditEvent = AuditChainEvent & {
	previousHash: string;
	entryHash: string;
};

/** Single-writer linkage: each org is ordered by enqueue time, then id. Chains never cross orgs. */
export function linkAuditChain(events: readonly AuditChainEvent[]): Map<string, LinkedAuditEvent[]> {
	const byOrg = new Map<string, AuditChainEvent[]>();
	for (const event of events) {
		const list = byOrg.get(event.orgId) ?? [];
		list.push(event);
		byOrg.set(event.orgId, list);
	}
	const linked = new Map<string, LinkedAuditEvent[]>();
	for (const [orgId, list] of byOrg) {
		list.sort((left, right) => left.createdAtMs - right.createdAtMs || left.id.localeCompare(right.id));
		let previous = AUDIT_GENESIS_HASH;
		const rows: LinkedAuditEvent[] = [];
		for (const event of list) {
			const link = nextAuditLink(previous, event);
			rows.push({ ...event, previousHash: link.previousHash, entryHash: link.entryHash });
			previous = link.entryHash;
		}
		linked.set(orgId, rows);
	}
	return linked;
}

/** In-process gate so one org has one drain flight. Other orgs are not blocked. */
export function createOrgSerialQueue() {
	const tails = new Map<string, Promise<void>>();
	return function runExclusive<T>(orgId: string, task: () => Promise<T>): Promise<T> {
		const previous = tails.get(orgId) ?? Promise.resolve();
		const run = previous.then(task, task);
		const settled = run.then(() => undefined, () => undefined);
		tails.set(orgId, settled);
		void settled.then(() => {
			if (tails.get(orgId) === settled) tails.delete(orgId);
		});
		return run;
	};
}
