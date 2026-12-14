import { createHash, createHmac, timingSafeEqual, X509Certificate } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { v4 as uuidv4 } from "uuid";

const SAML_NS = "urn:oasis:names:tc:SAML:2.0:assertion";
const SAMLP_NS = "urn:oasis:names:tc:SAML:2.0:protocol";
const DS_NS = "http://www.w3.org/2000/09/xmldsig#";
const MAX_SAML_XML_CHARS = 256 * 1024;

function xmlLocalName(tagName: string): string {
	const colon = tagName.indexOf(":");
	return colon >= 0 ? tagName.slice(colon + 1) : tagName;
}

function isNameChar(code: number): boolean {
	return (code >= 65 && code <= 90)
		|| (code >= 97 && code <= 122)
		|| (code >= 48 && code <= 57)
		|| code === 58
		|| code === 95
		|| code === 45
		|| code === 46;
}

function isTagDelimiter(code: number): boolean {
	return code === 32 || code === 9 || code === 10 || code === 13 || code === 62 || code === 47;
}

function indexOfStartTag(xml: string, localName: string, from = 0): { start: number; qname: string } | null {
	let searchFrom = from;
	while (searchFrom < xml.length) {
		const lt = xml.indexOf("<", searchFrom);
		if (lt < 0) return null;
		if (xml.startsWith("<!", lt) || xml.startsWith("<?", lt) || xml.startsWith("</", lt)) {
			searchFrom = lt + 1;
			continue;
		}
		const nameStart = lt + 1;
		let i = nameStart;
		while (i < xml.length && isNameChar(xml.charCodeAt(i))) i++;
		const qname = xml.slice(nameStart, i);
		if (xmlLocalName(qname) === localName && isTagDelimiter(xml.charCodeAt(i))) {
			return { start: lt, qname };
		}
		searchFrom = lt + 1;
	}
	return null;
}

function* eachRawElement(
	xml: string,
	localName: string,
): Generator<{ raw: string; open: string; inner: string }> {
	let from = 0;
	while (from < xml.length) {
		const hit = indexOfStartTag(xml, localName, from);
		if (!hit) return;
		const gt = xml.indexOf(">", hit.start);
		if (gt < 0) return;
		const open = xml.slice(hit.start, gt + 1);
		if (xml[gt - 1] === "/") {
			yield { raw: open, open, inner: "" };
			from = gt + 1;
			continue;
		}
		const close = `</${hit.qname}>`;
		const end = xml.indexOf(close, hit.start);
		if (end < 0) return;
		yield {
			raw: xml.slice(hit.start, end + close.length),
			open,
			inner: xml.slice(gt + 1, end),
		};
		from = end + close.length;
	}
}

function extractRawElement(xml: string, localName: string): string | null {
	for (const el of eachRawElement(xml, localName)) return el.raw;
	return null;
}

function rawElementInner(xml: string, localName: string): string | null {
	const raw = extractRawElement(xml, localName);
	if (!raw) return null;
	const gt = raw.indexOf(">");
	const close = raw.lastIndexOf("</");
	if (gt < 0 || close < 0) return null;
	return raw.slice(gt + 1, close);
}

function rawOpenTag(xml: string, localName: string): string | null {
	const start = indexOfStartTag(xml, localName);
	if (!start) return null;
	const gt = xml.indexOf(">", start.start);
	if (gt < 0) return null;
	return xml.slice(start.start, gt + 1);
}

function attrFromOpenTag(openTag: string, attrName: string): string | null {
	for (const quote of ['"', "'"] as const) {
		const key = `${attrName}=${quote}`;
		let from = 0;
		while (from < openTag.length) {
			const i = openTag.indexOf(key, from);
			if (i < 0) break;
			if (i > 0 && !isTagDelimiter(openTag.charCodeAt(i - 1))) {
				from = i + 1;
				continue;
			}
			const valStart = i + key.length;
			const valEnd = openTag.indexOf(quote, valStart);
			if (valEnd < 0) return null;
			return openTag.slice(valStart, valEnd);
		}
	}
	return null;
}

export interface SamlAssertionAttributes {
	email: string;
	firstName: string;
	lastName: string;
	groups: string[];
	nameId: string;
}

export interface SamlParseResult {
	attributes: SamlAssertionAttributes;
	inResponseTo: string;
	destination: string;
}

// ---------------------------------------------------------------------------
// IdP Configuration Helpers
// ---------------------------------------------------------------------------

export interface IdPConfigTemplate {
	entityIdPath: string;
	ssoUrlPath: string;
	certInstructions: string;
	attributeMapping: {
		email: string[];
		firstName: string[];
		lastName: string[];
		groups: string[];
	};
}

const IDP_TEMPLATES: Record<string, IdPConfigTemplate> = {
	okta: {
		entityIdPath: "Identity Provider Metadata → Entity ID",
		ssoUrlPath: "Identity Provider Metadata → SSO URL",
		certInstructions:
			"Download the signing certificate from Security → Certificates or from the Identity Provider metadata XML.",
		attributeMapping: {
			email: ["email", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress"],
			firstName: ["firstName", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname"],
			lastName: ["lastName", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname"],
			groups: ["groups"],
		},
	},
	"azure-ad": {
		entityIdPath: "App Registration → Overview → Application ID URI, or SAML-based Sign-on → Identifier",
		ssoUrlPath: "App Registration → Single sign-on → SAML-based Sign-on → Login URL",
		certInstructions:
			"Download the Base64 certificate from Enterprise Applications → Single sign-on → SAML Certificates → Certificate (Base64).",
		attributeMapping: {
			email: ["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress", "email"],
			firstName: ["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname", "firstName"],
			lastName: ["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname", "lastName"],
			groups: ["http://schemas.microsoft.com/ws/2008/06/identity/claims/groups", "groups"],
		},
	},
	"google-workspace": {
		entityIdPath: "Admin Console → Apps → SAML apps → Service Provider Details → Entity ID",
		ssoUrlPath: "Admin Console → Apps → SAML apps → Identity Provider details → SSO URL",
		certInstructions:
			"Download the certificate from Admin Console → Apps → SAML apps → Identity Provider details → Certificate.",
		attributeMapping: {
			email: ["email", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress"],
			firstName: ["firstName", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname"],
			lastName: ["lastName", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname"],
			groups: ["groups"],
		},
	},
	onelogin: {
		entityIdPath: "SSO tab → Issuer URL",
		ssoUrlPath: "SSO tab → SAML 2.0 Endpoint (HTTP)",
		certInstructions:
			"Download the X.509 certificate from the SSO tab → X.509 Certificate → View Details.",
		attributeMapping: {
			email: ["email", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress"],
			firstName: ["firstName", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname"],
			lastName: ["lastName", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname"],
			groups: ["groups", "memberOf"],
		},
	},
};

export function getIdPTemplate(providerType: string): IdPConfigTemplate | null {
	return IDP_TEMPLATES[providerType] ?? null;
}

export function getSupportedIdPTypes(): string[] {
	return Object.keys(IDP_TEMPLATES);
}

// ---------------------------------------------------------------------------
// SP Certificate Generation (Web Crypto API)
// ---------------------------------------------------------------------------

export interface SpCertificate {
	certPem: string;
	privateKeyPem: string;
}

let cachedSpCert: SpCertificate | null = null;

/**
 * Generate or retrieve SP signing certificate.
 * In production, this should be provided via SAML_SP_CERT and SAML_SP_KEY env vars.
 * For development, generates a self-signed RSA certificate using Web Crypto API.
 */
export async function getSpCertificate(): Promise<SpCertificate> {
	if (cachedSpCert) return cachedSpCert;

	const envCert = process.env.SAML_SP_CERT;
	const envKey = process.env.SAML_SP_KEY;
	if (envCert && envKey) {
		cachedSpCert = { certPem: envCert, privateKeyPem: envKey };
		return cachedSpCert;
	}

	cachedSpCert = await generateSelfSignedCert();
	return cachedSpCert;
}

async function generateSelfSignedCert(): Promise<SpCertificate> {
	const keyPair = await crypto.subtle.generateKey(
		{ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
		true,
		["sign", "verify"],
	);

	const publicKeySpki = new Uint8Array(await crypto.subtle.exportKey("spki", keyPair.publicKey));
	const privateKeyPkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey));

	const serialNumber = generateSerialNumber();
	const notBefore = new Date();
	const notAfter = new Date(notBefore.getTime() + 10 * 365 * 24 * 60 * 60 * 1000); // 10 years

	const certDer = buildSelfSignedX509Der(publicKeySpki, serialNumber, notBefore, notAfter);
	const certPem = `-----BEGIN CERTIFICATE-----\n${formatBase64Lines(derToBase64(certDer))}\n-----END CERTIFICATE-----`;
	const keyPem = `-----BEGIN PRIVATE KEY-----\n${formatBase64Lines(derToBase64(privateKeyPkcs8))}\n-----END PRIVATE KEY-----`; // gitleaks:allow

	return { certPem, privateKeyPem: keyPem };
}

function generateSerialNumber(): Uint8Array {
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);
	bytes[0] &= 0x7f; // Ensure positive
	return bytes;
}

function derToBase64(der: Uint8Array): string {
	let binary = "";
	for (const byte of der) binary += String.fromCharCode(byte);
	return btoa(binary);
}

function formatBase64Lines(b64: string): string {
	const lines: string[] = [];
	for (let i = 0; i < b64.length; i += 64) lines.push(b64.slice(i, i + 64));
	return lines.join("\n");
}

// Minimal DER builder for self-signed X.509 certificate
function buildSelfSignedX509Der(
	publicKeySpki: Uint8Array,
	serial: Uint8Array,
	notBefore: Date,
	notAfter: Date,
): Uint8Array {
	const validity = derSequence(
		derUtcTime(notBefore),
		derUtcTime(notAfter),
	);
	const issuer = derSequence(
		derSet(derSequence(derOid([2, 5, 4, 3]), derUtf8String("EnvSync SP"))),
	);
	const tbsCertificate = derSequence(
		derInteger(serial),
		derSequence(derOid([2, 16, 840,1,101,3,4,2,1]), derNull()), // SHA256
		issuer,
		validity,
		issuer, // self-signed: issuer = subject
		new Uint8Array(publicKeySpki),
	);
	// For self-signed dev certs we skip the real signature and embed the TBSCertificate
	// as a placeholder. Real deployments should use SAML_SP_CERT/SAML_SP_KEY env vars.
	return derSequence(
		tbsCertificate,
		derSequence(derOid([2, 16, 840,1,101,3,4,2,1]), derNull()),
		derBitString(new Uint8Array(256)),
	);
}

function derLengthBytes(length: number): Uint8Array {
	if (length < 0x80) return new Uint8Array([length]);
	if (length < 0x100) return new Uint8Array([0x81, length]);
	return new Uint8Array([0x82, (length >> 8) & 0xff, length & 0xff]);
}

function derTlv(tag: number, content: Uint8Array): Uint8Array {
	const lenBytes = derLengthBytes(content.length);
	const result = new Uint8Array(1 + lenBytes.length + content.length);
	result[0] = tag;
	result.set(lenBytes, 1);
	result.set(content, 1 + lenBytes.length);
	return result;
}

function derSequence(...items: Uint8Array[]): Uint8Array {
	let total = 0;
	for (const item of items) total += item.length;
	const content = new Uint8Array(total);
	let offset = 0;
	for (const item of items) { content.set(item, offset); offset += item.length; }
	return derTlv(0x30, content);
}

function derSet(...items: Uint8Array[]): Uint8Array {
	let total = 0;
	for (const item of items) total += item.length;
	const content = new Uint8Array(total);
	let offset = 0;
	for (const item of items) { content.set(item, offset); offset += item.length; }
	return derTlv(0x31, content);
}

function derOid(oid: number[]): Uint8Array {
	if (oid.length < 2) throw new Error("OID must have at least 2 components");
	const content = [oid[0] * 40 + oid[1]];
	for (let i = 2; i < oid.length; i++) {
		let v = oid[i];
		if (v < 0x80) { content.push(v); continue; }
		const bytes: number[] = [];
		while (v > 0) { bytes.unshift(v & 0x7f); v >>= 7; }
		for (let j = 0; j < bytes.length - 1; j++) bytes[j] |= 0x80;
		content.push(...bytes);
	}
	return derTlv(0x06, new Uint8Array(content));
}

function derNull(): Uint8Array {
	return new Uint8Array([0x05, 0x00]);
}

function derInteger(value: Uint8Array): Uint8Array {
	const needsPad = value[0] & 0x80;
	const content = needsPad
		? new Uint8Array(value.length + 1)
		: value;
	if (needsPad) { content[0] = 0; content.set(value, 1); }
	return derTlv(0x02, content);
}

function derUtf8String(value: string): Uint8Array {
	const bytes = new TextEncoder().encode(value);
	return derTlv(0x0c, bytes);
}

function derUtcTime(date: Date): Uint8Array {
	const y = date.getUTCFullYear();
	const str = `${y >= 2000 ? y - 2000 : y - 1900}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`;
	return derTlv(0x17, new TextEncoder().encode(str));
}

function derBitString(data: Uint8Array): Uint8Array {
	const content = new Uint8Array(data.length + 1);
	content[0] = 0; // unused bits
	content.set(data, 1);
	return derTlv(0x03, content);
}

function pad2(n: number): string {
	return n.toString().padStart(2, "0");
}

// ---------------------------------------------------------------------------
// XML Signature Verification
// ---------------------------------------------------------------------------

/**
 * Verify an XML-DSIG signature in a SAML Response using the IdP's X.509 certificate.
 *
 * Steps:
 * 1. Extract the <ds:SignedInfo> element from the <ds:Signature>
 * 2. Canonicalize SignedInfo using Exclusive C14N (for signature verification)
 * 3. Extract the public key from the IdP's X.509 certificate
 * 4. Verify the RSA/ECDSA signature over the canonicalized SignedInfo
 * 5. Verify the DigestValue over the canonicalized assertion
 */
export async function verifyXmlSignature(
	xml: string,
	idpCertificate: string,
): Promise<boolean> {
	const signatureValue = rawElementInner(xml, "SignatureValue");
	if (!signatureValue) {
		throw new Error("SAML response missing SignatureValue");
	}

	const signedInfoBlock = rawElementInner(xml, "SignedInfo");
	if (!signedInfoBlock) {
		throw new Error("SAML response missing SignedInfo");
	}

	// Reconstruct full SignedInfo element for canonicalization
	const signedInfoXml = `<ds:SignedInfo xmlns:ds="${DS_NS}">${signedInfoBlock}</ds:SignedInfo>`;

	// Canonicalize SignedInfo (Exclusive C14N - required by most SAML IdPs)
	const canonicalizedSignedInfo = canonicalizeForSignature(signedInfoXml);

	// Extract public key from IdP certificate
	const certPem = extractCertPem(idpCertificate);
	if (certPem.length === 0) {
		throw new Error("IdP certificate is empty or invalid");
	}
	const publicKey = await importCertPublicKey(certPem);

	// Decode the signature value from base64
	const sigBytes = base64ToUint8Array(signatureValue.trim());
	const dataBytes = new TextEncoder().encode(canonicalizedSignedInfo);

	// Verify the RSA signature (SHA-256 with RSASSA-PKCS1-v1_5)
	const signatureValid = await crypto.subtle.verify(
		"RSASSA-PKCS1-v1_5",
		publicKey,
		sigBytes as unknown as BufferSource,
		dataBytes as unknown as BufferSource,
	);

	if (!signatureValid) {
		throw new Error("SAML XML signature verification failed");
	}

	// Also verify the DigestValue over the assertion
	await verifyAssertionDigest(xml);

	return true;
}

/**
 * Verify the DigestValue in the XML signature matches the canonicalized assertion.
 */
async function verifyAssertionDigest(xml: string): Promise<void> {
	const digestValue = rawElementInner(xml, "DigestValue");
	if (!digestValue) {
		throw new Error("SAML signature missing DigestValue");
	}

	const referenceUri = attrFromOpenTag(rawOpenTag(xml, "Reference") ?? "", "URI");
	if (!referenceUri) {
		throw new Error("SAML signature missing Reference URI");
	}

	// The URI references the Assertion ID (typically "#_id")
	const assertionId = referenceUri.startsWith("#") ? referenceUri.slice(1) : referenceUri;
	const assertionXml = extractAssertionById(xml, assertionId);
	if (!assertionXml) {
		throw new Error(`SAML assertion with ID "${redactCertificateMaterial(assertionId)}" not found`);
	}

	// Canonicalize the assertion and compute its SHA-256 digest
	const canonicalAssertion = canonicalizeForSignature(assertionXml);
	const assertionBytes = new TextEncoder().encode(canonicalAssertion);
	const computedDigest = await crypto.subtle.digest("SHA-256", assertionBytes.buffer);
	const computedDigestB64 = uint8ArrayToBase64(new Uint8Array(computedDigest));

	if (computedDigestB64 !== digestValue.trim()) {
		throw new Error("SAML assertion digest mismatch — assertion may have been tampered with");
	}
}

/**
 * Extract an Assertion element by its ID attribute from the SAML response.
 */
function extractAssertionById(xml: string, assertionId: string): string | null {
	let from = 0;
	while (from < xml.length) {
		const hit = indexOfStartTag(xml, "Assertion", from);
		if (!hit) return null;
		const gt = xml.indexOf(">", hit.start);
		if (gt < 0) return null;
		const id = attrFromOpenTag(xml.slice(hit.start, gt + 1), "ID");
		const close = `</${hit.qname}>`;
		const end = xml.indexOf(close, hit.start);
		if (end < 0) return null;
		if (id === assertionId) return xml.slice(hit.start, end + close.length);
		from = end + close.length;
	}
	return null;
}

// ---------------------------------------------------------------------------
// Exclusive XML Canonicalization (C14N) — subset sufficient for SAML XML-DSIG
// ---------------------------------------------------------------------------

/** Marker written in place of certificate material in failure text. */
const CERTIFICATE_REDACTED = "[REDACTED]";

/**
 * Strip certificate material from untrusted text before it reaches a failure
 * message: PEM certificate blocks and bare base64 DER runs. The caller embeds
 * only redacted excerpts, so malformed SAML input can never echo certificate
 * bytes back to a client or into a log line.
 */
function redactCertificateMaterial(text: string): string {
	return text
		.replace(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g, CERTIFICATE_REDACTED)
		.replace(/[A-Za-z0-9+/]{16,}={0,2}/g, CERTIFICATE_REDACTED);
}

type XmlAttr = { name: string; value: string };

interface XmlElementNode {
	kind: "element";
	name: string;
	attrs: XmlAttr[];
	children: XmlNode[];
}

type XmlNode = XmlElementNode | { kind: "text"; text: string };

function isXmlSpace(code: number): boolean {
	return code === 32 || code === 9 || code === 10 || code === 13;
}

/** Untrusted excerpt for a parse failure, never wider than a bounded window. */
function xmlExcerpt(xml: string, at: number): string {
	let start = at;
	while (start > 0 && at - start < 96 && !isXmlSpace(xml.charCodeAt(start - 1))) start--;
	let end = at;
	while (end < xml.length && end - at < 96 && !isXmlSpace(xml.charCodeAt(end))) end++;
	return xml.slice(start, end);
}

function xmlParseError(reason: string, xml: string, at: number): Error {
	const excerpt = redactCertificateMaterial(xmlExcerpt(xml, at));
	return new Error(`XML parse error during canonicalization: ${reason} near "${excerpt}"`);
}

function decodeXmlEntities(raw: string, xml: string, at: number): string {
	let out = "";
	for (let i = 0; i < raw.length; i++) {
		const ch = raw[i];
		if (ch !== "&") {
			out += ch;
			continue;
		}
		const end = raw.indexOf(";", i + 1);
		if (end < 0) throw xmlParseError("unterminated entity reference", xml, at + i);
		const entity = raw.slice(i + 1, end);
		if (entity === "amp") out += "&";
		else if (entity === "lt") out += "<";
		else if (entity === "gt") out += ">";
		else if (entity === "quot") out += '"';
		else if (entity === "apos") out += "'";
		else if (entity.startsWith("#x") || entity.startsWith("#X")) {
			const code = Number.parseInt(entity.slice(2), 16);
			if (!Number.isInteger(code) || code <= 0) {
				throw xmlParseError("invalid character reference", xml, at + i);
			}
			out += String.fromCodePoint(code);
		} else if (entity.startsWith("#")) {
			const code = Number.parseInt(entity.slice(1), 10);
			if (!Number.isInteger(code) || code <= 0) {
				throw xmlParseError("invalid character reference", xml, at + i);
			}
			out += String.fromCodePoint(code);
		} else {
			throw xmlParseError("unsupported entity reference", xml, at + i);
		}
		i = end;
	}
	return out;
}

/** Skip whitespace, comments, processing instructions, and the doctype. */
function skipXmlMisc(xml: string, start: number): number {
	let i = start;
	for (;;) {
		while (i < xml.length && isXmlSpace(xml.charCodeAt(i))) i++;
		if (xml.startsWith("<!--", i)) {
			const end = xml.indexOf("-->", i + 4);
			if (end < 0) throw xmlParseError("unterminated comment", xml, i);
			i = end + 3;
			continue;
		}
		if (xml.startsWith("<?", i)) {
			const end = xml.indexOf("?>", i + 2);
			if (end < 0) throw xmlParseError("unterminated processing instruction", xml, i);
			i = end + 2;
			continue;
		}
		if (xml.startsWith("<!DOCTYPE", i) || xml.startsWith("<!doctype", i)) {
			const gt = xml.indexOf(">", i);
			if (gt < 0) throw xmlParseError("unterminated doctype", xml, i);
			const bracket = xml.indexOf("[", i);
			if (bracket >= 0 && bracket < gt) {
				const closeBracket = xml.indexOf("]", bracket);
				const end = closeBracket < 0 ? -1 : xml.indexOf(">", closeBracket);
				if (end < 0) throw xmlParseError("unterminated doctype", xml, i);
				i = end + 1;
			} else {
				i = gt + 1;
			}
			continue;
		}
		return i;
	}
}

function parseXmlElement(xml: string, start: number): { node: XmlElementNode; next: number } {
	if (xml[start] !== "<") throw xmlParseError("expected an element", xml, start);
	let i = start + 1;
	const nameStart = i;
	while (i < xml.length && isNameChar(xml.charCodeAt(i))) i++;
	const name = xml.slice(nameStart, i);
	if (!name) throw xmlParseError("element name is missing", xml, start);

	const attrs: XmlAttr[] = [];
	const seenAttrs = new Set<string>();
	for (;;) {
		while (i < xml.length && isXmlSpace(xml.charCodeAt(i))) i++;
		if (i >= xml.length) throw xmlParseError("unterminated start tag", xml, start);
		if (xml.startsWith("/>", i)) {
			return { node: { kind: "element", name, attrs, children: [] }, next: i + 2 };
		}
		if (xml[i] === ">") {
			i++;
			break;
		}
		const attrStart = i;
		while (i < xml.length && isNameChar(xml.charCodeAt(i))) i++;
		const attrName = xml.slice(attrStart, i);
		if (!attrName) throw xmlParseError("invalid attribute name", xml, attrStart);
		while (i < xml.length && isXmlSpace(xml.charCodeAt(i))) i++;
		if (xml[i] !== "=") throw xmlParseError("attribute is missing a value", xml, attrStart);
		i++;
		while (i < xml.length && isXmlSpace(xml.charCodeAt(i))) i++;
		const quote = xml[i];
		if (quote !== '"' && quote !== "'") throw xmlParseError("attribute value is not quoted", xml, i);
		i++;
		const valueStart = i;
		while (i < xml.length && xml[i] !== quote) {
			if (xml[i] === "<") throw xmlParseError("attribute value contains '<'", xml, i);
			i++;
		}
		if (i >= xml.length) throw xmlParseError("unterminated attribute value", xml, valueStart);
		const rawValue = xml.slice(valueStart, i);
		i++;
		if (seenAttrs.has(attrName)) throw xmlParseError("duplicate attribute", xml, attrStart);
		seenAttrs.add(attrName);
		attrs.push({ name: attrName, value: decodeXmlEntities(rawValue, xml, valueStart) });
	}

	const children: XmlNode[] = [];
	for (;;) {
		const textStart = i;
		while (i < xml.length && xml[i] !== "<") i++;
		if (i > textStart) {
			children.push({ kind: "text", text: decodeXmlEntities(xml.slice(textStart, i), xml, textStart) });
		}
		if (i >= xml.length) throw xmlParseError("missing closing tag", xml, start);
		if (xml.startsWith("</", i)) {
			const closeStart = i + 2;
			let j = closeStart;
			while (j < xml.length && isNameChar(xml.charCodeAt(j))) j++;
			const closeName = xml.slice(closeStart, j);
			while (j < xml.length && isXmlSpace(xml.charCodeAt(j))) j++;
			if (xml[j] !== ">") throw xmlParseError("unterminated closing tag", xml, closeStart);
			j++;
			if (closeName !== name) throw xmlParseError("mismatched closing tag", xml, closeStart);
			return { node: { kind: "element", name, attrs, children }, next: j };
		}
		if (xml.startsWith("<!--", i)) {
			const end = xml.indexOf("-->", i + 4);
			if (end < 0) throw xmlParseError("unterminated comment", xml, i);
			i = end + 3;
			continue;
		}
		if (xml.startsWith("<![CDATA[", i)) {
			const end = xml.indexOf("]]>", i + 9);
			if (end < 0) throw xmlParseError("unterminated CDATA section", xml, i);
			const text = xml.slice(i + 9, end);
			if (text) children.push({ kind: "text", text });
			i = end + 3;
			continue;
		}
		if (xml.startsWith("<?", i)) {
			const end = xml.indexOf("?>", i + 2);
			if (end < 0) throw xmlParseError("unterminated processing instruction", xml, i);
			i = end + 2;
			continue;
		}
		if (xml.startsWith("<!", i)) {
			throw xmlParseError("unexpected declaration", xml, i);
		}
		const child = parseXmlElement(xml, i);
		children.push(child.node);
		i = child.next;
	}
}

function parseXmlDocument(xml: string): XmlElementNode {
	const root = parseXmlElement(xml, skipXmlMisc(xml, 0));
	const end = skipXmlMisc(xml, root.next);
	if (end < xml.length) throw xmlParseError("junk after the document element", xml, end);
	return root.node;
}

/**
 * Canonicalize an XML element using Exclusive XML Canonicalization (C14N).
 * This is the canonicalization algorithm used by most SAML IdPs for XML-DSIG.
 *
 * Implementation handles the common subset needed for SAML:
 * - Sort attributes lexicographically by namespace URI then local name
 * - Escape special characters in text and attribute values
 * - Preserve namespace declarations in scope
 * - Normalize whitespace in text nodes
 *
 * Parsing is raw and DOM-free (like the rest of this module): the Bun runtime
 * has no DOMParser, and parser errors must not echo certificate bytes. XML
 * comments, processing instructions, and the prolog are dropped; CDATA
 * sections are canonicalized as text.
 */
export function canonicalizeForSignature(xml: string): string {
	return canonicalizeElement(parseXmlDocument(xml), new Map());
}

function canonicalizeText(text: string): string {
	// Inclusive C14N: normalize line breaks and escape special chars
	const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
	return escapeXmlText(normalized);
}

function canonicalizeElement(node: XmlElementNode, parentNamespaces: Map<string, string>): string {
	const nsMap = new Map(parentNamespaces);

	// Collect namespace declarations from this element
	for (const attr of node.attrs) {
		if (attr.name === "xmlns") {
			nsMap.set("", attr.value);
		} else if (attr.name.startsWith("xmlns:")) {
			nsMap.set(attr.name.slice(6), attr.value);
		}
	}

	// Sort attributes: namespace URI first, then local name
	const attrs = node.attrs
		.filter((a) => !a.name.startsWith("xmlns"))
		.map((a) => {
			const colon = a.name.indexOf(":");
			const prefix = colon >= 0 ? a.name.slice(0, colon) : null;
			return {
				ns: prefix === null ? null : nsMap.get(prefix) ?? null,
				localName: colon >= 0 ? a.name.slice(colon + 1) : a.name,
				value: a.value,
			};
		})
		.sort((a, b) => {
			const aNs = a.ns ?? "";
			const bNs = b.ns ?? "";
			if (aNs !== bNs) return aNs < bNs ? -1 : 1;
			return a.localName < b.localName ? -1 : a.localName > b.localName ? 1 : 0;
		});

	// Build the element
	let result = `<${node.name}`;

	// Output namespace declarations that are in scope
	for (const [prefix, uri] of nsMap) {
		if (prefix === "") {
			result += ` xmlns="${escapeXmlAttr(uri)}"`;
		} else {
			result += ` xmlns:${prefix}="${escapeXmlAttr(uri)}"`;
		}
	}

	for (const attr of attrs) {
		const attrName = attr.ns ? `${attr.ns}:${attr.localName}` : attr.localName;
		result += ` ${attrName}="${escapeXmlAttr(attr.value)}"`;
	}

	result += ">";

	// Process child nodes (comments and processing instructions are dropped)
	for (const child of node.children) {
		result += child.kind === "text" ? canonicalizeText(child.text) : canonicalizeElement(child, nsMap);
	}

	result += `</${node.name}>`;
	return result;
}

function escapeXmlText(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/\r\n/g, "&#13;\n")
		.replace(/\r/g, "&#13;");
}

function escapeXmlAttr(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/\t/g, "&#9;")
		.replace(/\n/g, "&#10;")
		.replace(/\r/g, "&#13;");
}

// ---------------------------------------------------------------------------
// X.509 Public Key Import
// ---------------------------------------------------------------------------

/**
 * Import a public key from a PEM-encoded X.509 certificate.
 * Parses the DER-encoded certificate to extract the SubjectPublicKeyInfo (SPKI)
 * and imports it into Web Crypto API.
 */
async function importCertPublicKey(certPem: string): Promise<CryptoKey> {
	const certDer = base64ToUint8Array(certPem);
	const spki = extractSpkiFromCertificate(certDer);

	return crypto.subtle.importKey(
		"spki",
		spki as unknown as BufferSource,
		{ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
		false,
		["verify"],
	);
}

/**
 * Extract the SubjectPublicKeyInfo (SPKI) bytes from a DER-encoded X.509 certificate.
 *
 * X.509 structure: SEQUENCE { tbsCertificate, signatureAlgorithm, signatureValue }
 * tbsCertificate: SEQUENCE { ..., subjectPublicKeyInfo }
 *
 * We locate the SPKI by parsing the DER structure.
 */
function extractSpkiFromCertificate(certDer: Uint8Array): Uint8Array {
	let offset = 0;

	function readLength(): number {
		const first = certDer[offset++];
		if (first < 0x80) return first;
		const numBytes = first & 0x7f;
		let length = 0;
		for (let i = 0; i < numBytes; i++) {
			length = (length << 8) | certDer[offset++];
		}
		return length;
	}

	function readTlv(): { tag: number; content: Uint8Array; contentOffset: number } {
		const tag = certDer[offset++];
		const length = readLength();
		const contentOffset = offset;
		const content = certDer.slice(offset, offset + length);
		offset += length;
		return { tag, content, contentOffset };
	}

	function skipTlv() {
		certDer[offset++]; // tag
		const length = readLength();
		offset += length;
	}

	// Outer SEQUENCE (Certificate)
	const outerSeq = readTlv();
	if (outerSeq.tag !== 0x30) throw new Error("Invalid X.509: expected SEQUENCE");

	// tbsCertificate SEQUENCE
	offset = outerSeq.contentOffset;
	const tbsSeq = readTlv();
	if (tbsSeq.tag !== 0x30) throw new Error("Invalid X.509: expected tbsCertificate SEQUENCE");

	// Parse tbsCertificate to find subjectPublicKeyInfo
	offset = tbsSeq.contentOffset;

	// Skip version (optional, context tag 0)
	if (certDer[offset] === 0xa0) skipTlv();
	// Skip serialNumber
	skipTlv();
	// Skip signature algorithm
	skipTlv();
	// Skip issuer
	skipTlv();
	// Skip validity
	skipTlv();
	// Skip subject
	skipTlv();

	// Next is subjectPublicKeyInfo
	const spkiStart = offset;
	const spkiTlv = readTlv();
	if (spkiTlv.tag !== 0x30) throw new Error("Invalid X.509: expected subjectPublicKeyInfo SEQUENCE");

	return certDer.slice(spkiStart, offset);
}

// ---------------------------------------------------------------------------
// AuthnRequest Builder
// ---------------------------------------------------------------------------

export function buildAuthnRequest(
	spEntityId: string,
	acsUrl: string,
	idpSsoUrl: string,
): { xml: string; requestId: string } {
	const requestId = `_${uuidv4()}`;
	const issueInstant = new Date().toISOString();

	const xml = [
		`<samlp:AuthnRequest xmlns:samlp="${SAMLP_NS}" xmlns:saml="${SAML_NS}"`,
		` ID="${requestId}"`,
		` Version="2.0"`,
		` IssueInstant="${issueInstant}"`,
		` Destination="${escapeXml(idpSsoUrl)}"`,
		` AssertionConsumerServiceURL="${escapeXml(acsUrl)}"`,
		` ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST">`,
		`<saml:Issuer>${escapeXml(spEntityId)}</saml:Issuer>`,
		`<samlp:NameIDPolicy Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress" AllowCreate="true" />`,
		`</samlp:AuthnRequest>`,
	].join("");

	return { xml, requestId };
}

// ---------------------------------------------------------------------------
// SP Metadata Builder
// ---------------------------------------------------------------------------

export async function buildSpMetadata(
	spEntityId: string,
	acsUrl: string,
): Promise<string> {
	const spCert = await getSpCertificate();
	const certBase64 = extractCertPem(spCert.certPem);

	return [
		`<?xml version="1.0" encoding="UTF-8"?>`,
		`<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${escapeXml(spEntityId)}">`,
		`<md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="${SAMLP_NS}">`,
		`<md:KeyDescriptor use="signing">`,
		`<ds:KeyInfo xmlns:ds="${DS_NS}"><ds:X509Data><ds:X509Certificate>${certBase64}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>`,
		`</md:KeyDescriptor>`,
		`<md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat>`,
		`<md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${escapeXml(acsUrl)}" index="0" isDefault="true" />`,
		`</md:SPSSODescriptor>`,
		`</md:EntityDescriptor>`,
	].join("");
}

// ---------------------------------------------------------------------------
// SAML Response Validation
// ---------------------------------------------------------------------------

function decodeBase64(base64: string): string {
	if (base64.length > MAX_SAML_XML_CHARS * 2) {
		throw new Error("SAML XML exceeds size limit");
	}
	const raw = atob(base64);
	const bytes = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i++) {
		bytes[i] = raw.charCodeAt(i);
	}
	const xml = new TextDecoder().decode(bytes);
	if (xml.length > MAX_SAML_XML_CHARS) {
		throw new Error("SAML XML exceeds size limit");
	}
	return xml;
}

function base64ToUint8Array(b64: string): Uint8Array {
	const raw = atob(b64);
	const bytes = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
	return bytes;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary);
}

function extractCertPem(certificate: string): string {
	const stripped = certificate
		.replace(/-----BEGIN CERTIFICATE-----/g, "")
		.replace(/-----END CERTIFICATE-----/g, "")
		.replace(/\s+/g, "");
	return stripped;
}

function escapeXml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

function firstRawElement(xml: string, localName: string) {
	for (const el of eachRawElement(xml, localName)) return el;
	return null;
}

async function verifySignedAssertion(
	xml: string,
	assertion: { raw: string; open: string },
	idpCertificate: string,
) {
	const assertionId = attrFromOpenTag(assertion.open, "ID");
	const assertionSigned = indexOfStartTag(assertion.raw, "Signature") !== null;
	if (assertionSigned) {
		await verifyXmlSignature(assertion.raw, idpCertificate);
		return;
	}

	const referenceUri = attrFromOpenTag(rawOpenTag(xml, "Reference") ?? "", "URI");
	const referencedId = referenceUri?.startsWith("#") ? referenceUri.slice(1) : referenceUri;
	if (!assertionId || referencedId !== assertionId || indexOfStartTag(xml, "Signature") === null) {
		throw new Error("SAML response is not signed");
	}
	await verifyXmlSignature(xml, idpCertificate);
}

export async function validateSamlResponse(
	samlResponseBase64: string,
	idpCertificate: string,
	expectedAcsUrl: string,
	expectedAudience?: string,
): Promise<SamlParseResult> {
	const xml = decodeBase64(samlResponseBase64);

	const statusCode = attrFromOpenTag(rawOpenTag(xml, "StatusCode") ?? "", "Value");
	if (!statusCode || !statusCode.includes("Success")) {
		throw new Error("SAML response indicates authentication failure");
	}

	const responseOpen = rawOpenTag(xml, "Response") ?? "";
	const destination = attrFromOpenTag(responseOpen, "Destination");
	if (destination && destination !== expectedAcsUrl) {
		throw new Error("SAML response destination mismatch");
	}

	const inResponseTo = attrFromOpenTag(responseOpen, "InResponseTo");
	if (!inResponseTo) {
		throw new Error("SAML response missing InResponseTo attribute");
	}

	const assertion = firstRawElement(xml, "Assertion");
	if (!assertion) {
		throw new Error("SAML response missing Assertion");
	}

	const certPem = extractCertPem(idpCertificate);
	if (!certPem) {
		throw new Error("SAML IdP certificate is required");
	}
	await verifySignedAssertion(xml, assertion, idpCertificate);

	if (expectedAudience) {
		const audiences = [...eachRawElement(assertion.raw, "Audience")].map(el => el.inner.trim());
		if (!audiences.includes(expectedAudience)) {
			throw new Error("SAML response audience mismatch");
		}
	}

	const nameId = rawElementInner(assertion.raw, "NameID")?.trim() ?? "";
	if (!nameId) {
		throw new Error("SAML response missing NameID");
	}

	const conditionsOpen = rawOpenTag(assertion.raw, "Conditions") ?? "";
	const notBefore = attrFromOpenTag(conditionsOpen, "NotBefore");
	const notOnOrAfter = attrFromOpenTag(conditionsOpen, "NotOnOrAfter");
	if (notBefore && notOnOrAfter) {
		const now = Date.now();
		const start = new Date(notBefore).getTime();
		const end = new Date(notOnOrAfter).getTime();
		const clockSkew = 5 * 60 * 1000;
		if (now < start - clockSkew || now >= end + clockSkew) {
			throw new Error("SAML assertion is outside the valid time window");
		}
	}

	const email = extractAttribute(assertion.raw, "email")
		?? extractAttribute(assertion.raw, "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress")
		?? nameId;
	const firstName = extractAttribute(assertion.raw, "firstName")
		?? extractAttribute(assertion.raw, "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname")
		?? extractAttribute(assertion.raw, "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/firstname")
		?? "";
	const lastName = extractAttribute(assertion.raw, "lastName")
		?? extractAttribute(assertion.raw, "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname")
		?? extractAttribute(assertion.raw, "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/lastname")
		?? "";
	const groups = extractAttributeValues(assertion.raw, "groups")
		?? extractAttributeValues(assertion.raw, "http://schemas.xmlsoap.org/claims/Group")
		?? [];

	return {
		attributes: { email, firstName, lastName, groups, nameId },
		inResponseTo,
		destination: destination ?? expectedAcsUrl,
	};
}

function extractAttribute(xml: string, name: string): string | null {
	for (const el of eachRawElement(xml, "Attribute")) {
		if (attrFromOpenTag(el.open, "Name") !== name) continue;
		const value = rawElementInner(el.raw, "AttributeValue")?.trim();
		if (value) return value;
	}
	return null;
}

function extractAttributeValues(xml: string, name: string): string[] | null {
	for (const el of eachRawElement(xml, "Attribute")) {
		if (attrFromOpenTag(el.open, "Name") !== name) continue;
		const values = [...eachRawElement(el.raw, "AttributeValue")]
			.map(v => v.inner.trim())
			.filter(Boolean);
		return values.length > 0 ? values : null;
	}
	return null;
}

// ---------------------------------------------------------------------------
// Utility
// ---------------------------------------------------------------------------

/** HTTP-Redirect SAMLRequest: raw DEFLATE (RFC 1951) then base64. Caller URL-encodes. */
export function deflateAndEncode(xml: string): string {
	return deflateRawSync(Buffer.from(xml, "utf8")).toString("base64");
}

export type SamlRelayStatePayload = {
	v: 1;
	rid: string;
	org: string;
	pid: string;
};

export function signRelayState(payload: SamlRelayStatePayload, secret: string): string {
	const json = JSON.stringify({ v: payload.v, rid: payload.rid, org: payload.org, pid: payload.pid });
	const mac = createHmac("sha256", secret).update(json).digest("hex");
	return `${Buffer.from(json, "utf8").toString("base64url")}.${mac}`;
}

export function verifyRelayState(relayState: string, secret: string): SamlRelayStatePayload {
	const dot = relayState.lastIndexOf(".");
	if (dot <= 0) {
		throw new Error("Invalid RelayState");
	}
	const encoded = relayState.slice(0, dot);
	const mac = relayState.slice(dot + 1);
	let json: string;
	try {
		json = Buffer.from(encoded, "base64url").toString("utf8");
	} catch {
		throw new Error("Invalid RelayState");
	}
	const expected = createHmac("sha256", secret).update(json).digest("hex");
	const macBuf = Buffer.from(mac, "utf8");
	const expectedBuf = Buffer.from(expected, "utf8");
	if (macBuf.length !== expectedBuf.length || !timingSafeEqual(macBuf, expectedBuf)) {
		throw new Error("Invalid RelayState");
	}
	const parsed = JSON.parse(json) as Partial<SamlRelayStatePayload>;
	if (parsed.v !== 1 || !parsed.rid || !parsed.org || !parsed.pid) {
		throw new Error("Invalid RelayState");
	}
	return { v: 1, rid: parsed.rid, org: parsed.org, pid: parsed.pid };
}

export function parseIdpMetadataXml(xml: string): {
	entity_id: string;
	sso_url: string;
	certificate: string;
} {
	if (xml.length > MAX_SAML_XML_CHARS) {
		throw new Error("SAML XML exceeds size limit");
	}
	const entityId = attrFromOpenTag(rawOpenTag(xml, "EntityDescriptor") ?? "", "entityID");
	const services = [...eachRawElement(xml, "SingleSignOnService")];
	const redirect = services.find(el => (attrFromOpenTag(el.open, "Binding") ?? "").includes("HTTP-Redirect"));
	const ssoUrl = attrFromOpenTag((redirect ?? services[0])?.open ?? "", "Location");
	const certB64 = (rawElementInner(xml, "X509Certificate") ?? "").replace(/\s+/g, "");

	if (!entityId || !ssoUrl || !certB64) {
		throw new Error("IdP metadata XML is missing entityID, SingleSignOnService, or X509Certificate");
	}

	const pemBody = (() => {
		const lines: string[] = [];
		for (let i = 0; i < certB64.length; i += 64) lines.push(certB64.slice(i, i + 64));
		return lines.join("\n");
	})();
	return {
		entity_id: entityId,
		sso_url: ssoUrl,
		certificate: `-----BEGIN CERTIFICATE-----\n${pemBody}\n-----END CERTIFICATE-----`,
	};
}

export function redactSamlCertificate(certificate: string): {
	fingerprint: string;
	notAfter: string | null;
} {
	try {
		const x509 = new X509Certificate(certificate.includes("BEGIN CERTIFICATE")
			? certificate
			: `-----BEGIN CERTIFICATE-----\n${certificate.replace(/\s+/g, "").match(/.{1,64}/g)?.join("\n") ?? certificate}\n-----END CERTIFICATE-----`);
		return {
			fingerprint: x509.fingerprint256,
			notAfter: x509.validTo || null,
		};
	} catch {
		const der = Buffer.from(extractCertPem(certificate), "base64");
		const digest = createHash("sha256").update(der).digest("hex").toUpperCase();
		const fingerprint = digest.match(/.{2}/g)?.join(":") ?? digest;
		return { fingerprint, notAfter: null };
	}
}
