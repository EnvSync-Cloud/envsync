const ID_SEGMENT = /\b(org|user|team|app|role|envtype|webhook|gpgkey|idp):[^:*?\s]+/g;
const HASH_SEGMENT = /\b(hash|miss):[^:*?\s]+/g;

/** Keep the key shape. Drop tenant ids and credential digests before a log line. */
export function redactCacheKeyForLog(key: string): string {
	return key.replace(ID_SEGMENT, "$1:[id]").replace(HASH_SEGMENT, "$1:[hash]");
}
