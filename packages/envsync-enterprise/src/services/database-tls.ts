/**
 * TLS options for a dynamic-secret or rotation database dial.
 *
 * Plaintext only when `ssl` is explicitly false. Otherwise the server
 * certificate is verified (`rejectUnauthorized: true`) and a supplied CA PEM
 * is the trust root. This never downgrades to an unverified connection.
 */
export type DatabaseTlsOptions = { rejectUnauthorized: true; ca?: string };

export function databaseTlsOptions(config: {
	ssl?: unknown;
	ca_pem?: unknown;
}): DatabaseTlsOptions | false {
	if (config.ssl === false) return false;
	const ca = typeof config.ca_pem === "string" && config.ca_pem.trim().length > 0 ? config.ca_pem : undefined;
	return ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: true };
}
