import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { inflateRawSync } from "node:zlib";

import { samlSessionSecret } from "@/helpers/access";
import {
	buildAuthnRequest,
	buildSpMetadata,
	canonicalizeForSignature,
	deflateAndEncode,
	getIdPTemplate,
	getSpCertificate,
	getSupportedIdPTypes,
	parseIdpMetadataXml,
	redactSamlCertificate,
	signRelayState,
	validateSamlResponse,
	verifyRelayState,
	verifyXmlSignature,
} from "@/helpers/saml";
import { DB } from "@/libs/db";
import { AppError, ForbiddenError } from "@/libs/errors";
import { config } from "@/utils/env";
import { SamlService } from "envsync-enterprise";
import { EntitlementService } from "envsync-api/ports/services";
import type { SamlRelayStatePayload } from "@/helpers/saml";
import { cleanupDB, seedOrg } from "../helpers/db";
import { resetFGA } from "../helpers/fga";

const SAML_NS = "urn:oasis:names:tc:SAML:2.0:assertion";
const SAMLP_NS = "urn:oasis:names:tc:SAML:2.0:protocol";
const DS_NS = "http://www.w3.org/2000/09/xmldsig#";

const ACS_URL = "https://api.example/api/saml/acs/org_1";
const SP_ENTITY_ID = "https://api.example/api/saml/metadata/org_1";

/** Inert base64 that looks like certificate material without being a key. */
const CERTIFICATE_BYTES = Buffer.from(
	`saml-test-certificate-material-${"0123456789abcdef".repeat(24)}`,
).toString("base64");

/** Longest certificate-material fragment a failure message may retain. */
const ECHO_WINDOW = 8;

function echoesCertificateBytes(message: string, certificateBytes: string): boolean {
	if (message.includes(certificateBytes)) return true;
	for (let i = 0; i + ECHO_WINDOW <= certificateBytes.length; i++) {
		if (message.includes(certificateBytes.slice(i, i + ECHO_WINDOW))) return true;
	}
	return false;
}

function assertNoSecrets(message: string, secrets: string[]): void {
	for (const secret of secrets) {
		expect(message).not.toContain(secret);
	}
	expect(echoesCertificateBytes(message, CERTIFICATE_BYTES)).toBe(false);
}

function b64Text(xml: string): string {
	return Buffer.from(xml, "utf8").toString("base64");
}

function b64Bytes(bytes: ArrayBuffer | Uint8Array): string {
	return Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString("base64");
}

function stripCertificateArmor(pem: string): string {
	return pem
		.replace(/-----BEGIN CERTIFICATE-----/g, "")
		.replace(/-----END CERTIFICATE-----/g, "")
		.replace(/\s+/g, "");
}

function stripKeyArmor(pem: string): string {
	return pem
		.replace(/-----BEGIN PRIVATE KEY-----/g, "")
		.replace(/-----END PRIVATE KEY-----/g, "")
		.replace(/\s+/g, "");
}

async function signCanonical(canonical: string, privateKeyPem: string): Promise<string> {
	const key = await crypto.subtle.importKey(
		"pkcs8",
		new Uint8Array(Buffer.from(stripKeyArmor(privateKeyPem), "base64")) as unknown as BufferSource,
		{ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
		false,
		["sign"],
	);
	const signature = await crypto.subtle.sign(
		"RSASSA-PKCS1-v1_5",
		key,
		new TextEncoder().encode(canonical),
	);
	return b64Bytes(signature);
}

function signedInfoInner(digestValue: string, referenceId: string): string {
	return [
		`<ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></ds:CanonicalizationMethod>`,
		`<ds:SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha256"></ds:SignatureMethod>`,
		`<ds:Reference URI="#${referenceId}"><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></ds:DigestMethod><ds:DigestValue>${digestValue}</ds:DigestValue></ds:Reference>`,
	].join("");
}

type SignedResponseOptions = {
	acsUrl: string;
	spEntityId: string;
	requestId?: string;
	nameId?: string;
	attributes?: Array<{ name: string; values: string[] }>;
	audience?: string;
	notBefore?: string;
	notOnOrAfter?: string;
	digestValue?: string;
	referenceId?: string;
	inlineAssertionSignature?: boolean;
	destination?: string;
};

/**
 * Builds a SAML Response signed with the SP development key pair, which acts as
 * the IdP key pair for the test. The signature covers SignedInfo and the digest
 * covers the assertion, so the response verifies end to end with
 * validateSamlResponse.
 */
async function buildSignedSamlResponse(options: SignedResponseOptions): Promise<string> {
	const sp = await getSpCertificate();
	const assertionId = "_assertion_1";
	const requestId = options.requestId ?? "_request_1";
	const referenceId = options.referenceId ?? assertionId;
	const nameId = options.nameId ?? "ada@example.com";
	const audience = options.audience ?? options.spEntityId;
	const attributes = options.attributes ?? [{ name: "email", values: ["ada@example.com"] }];
	const attributeXml = attributes
		.map(
			(attr) =>
				`<saml:Attribute Name="${attr.name}">${attr.values
					.map((value) => `<saml:AttributeValue>${value}</saml:AttributeValue>`)
					.join("")}</saml:Attribute>`,
		)
		.join("");

	const assertionBody = [
		`<saml:Issuer>https://idp.example</saml:Issuer>`,
		`<saml:Subject><saml:NameID>${nameId}</saml:NameID></saml:Subject>`,
		`<saml:Conditions NotBefore="${options.notBefore ?? "2020-01-01T00:00:00Z"}" NotOnOrAfter="${options.notOnOrAfter ?? "2099-01-01T00:00:00Z"}"/>`,
		`<saml:AudienceRestriction><saml:Audience>${audience}</saml:Audience></saml:AudienceRestriction>`,
		`<saml:AttributeStatement>${attributeXml}</saml:AttributeStatement>`,
	].join("");
	const assertionOpen = `<saml:Assertion xmlns:saml="${SAML_NS}" ID="${assertionId}" Version="2.0" IssueInstant="2026-01-01T00:00:00Z">`;
	const unsignedAssertion = `${assertionOpen}${assertionBody}</saml:Assertion>`;
	const computedDigest = b64Bytes(
		await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalizeForSignature(unsignedAssertion))),
	);
	const inner = signedInfoInner(options.digestValue ?? computedDigest, referenceId);
	const signatureValue = await signCanonical(
		canonicalizeForSignature(`<ds:SignedInfo xmlns:ds="${DS_NS}">${inner}</ds:SignedInfo>`),
		sp.privateKeyPem,
	);
	const signatureXml = `<ds:Signature xmlns:ds="${DS_NS}"><ds:SignedInfo>${inner}</ds:SignedInfo><ds:SignatureValue>${signatureValue}</ds:SignatureValue></ds:Signature>`;
	const assertionXml = options.inlineAssertionSignature
		? `${assertionOpen}${assertionBody}${signatureXml}</saml:Assertion>`
		: unsignedAssertion;

	return [
		`<?xml version="1.0"?>`,
		`<samlp:Response xmlns:samlp="${SAMLP_NS}" xmlns:saml="${SAML_NS}" Destination="${options.destination ?? options.acsUrl}" InResponseTo="${requestId}">`,
		`<samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>`,
		assertionXml,
		signatureXml,
		`</samlp:Response>`,
	].join("");
}

/** Fixed-seed PRNG so the property loop is reproducible. */
function mulberry32(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const PROPERTY_SEED = 0x5a41_1701;

function carrierMetadataXml(certificateBytes: string): string {
	return [
		`<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="https://idp.example/metadata">`,
		`<md:KeyDescriptor><ds:KeyInfo xmlns:ds="${DS_NS}"><ds:X509Data><ds:X509Certificate>${certificateBytes}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor>`,
		`<md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://idp.example/sso/redirect"/>`,
		`</md:EntityDescriptor>`,
	].join("");
}

/**
 * Every mutation yields XML that is not well formed and embeds the
 * certificate material somewhere near the failure point.
 */
const MALFORMATIONS: Array<(carrier: string, certificateBytes: string, offset: number) => string> = [
	(carrier, cert, offset) => `${carrier.slice(0, offset)}</zz>`,
	(carrier) => carrier.replace("</md:EntityDescriptor>", "</zz>"),
	(carrier, cert) => carrier.replace(cert, `<${cert}`),
	(carrier, cert) => carrier.replace(cert, `<!--${cert}`),
	(carrier, cert) => carrier.replace(cert, `<![CDATA[${cert}`),
	(carrier) => carrier.replace("<md:EntityDescriptor", "<md:EntityDescriptor 7"),
	(carrier) => carrier.replace(' entityID="', ' entityID="dup" entityID="'),
	(carrier) => carrier.replace('entityID="https://idp.example/metadata"', "entityID=https"),
	(carrier, cert) => `${carrier}${cert}<zz/>`,
	(carrier, cert) => carrier.replace(cert, `&${cert};`),
	(carrier) => carrier.replace("<md:EntityDescriptor", '<md:EntityDescriptor xmlns:md2 "urn:x"'),
	(carrier, cert) => carrier.replace("<ds:X509Certificate>", `<ds:X509Certificate foo="${cert}>`),
	(carrier) => carrier.replace("</md:EntityDescriptor>", ""),
	(carrier, cert) => carrier.replace(cert, `&#x${cert};`),
];

async function collectFailureMessages(xml: string): Promise<string[]> {
	const messages: string[] = [];
	try {
		canonicalizeForSignature(xml);
		expect.unreachable("canonicalizeForSignature accepted malformed XML");
	} catch (err) {
		messages.push((err as Error).message);
	}
	try {
		parseIdpMetadataXml(xml);
	} catch (err) {
		messages.push((err as Error).message);
	}
	try {
		await validateSamlResponse(b64Text(xml), "QUJDREVG", ACS_URL);
	} catch (err) {
		messages.push((err as Error).message);
	}
	return messages;
}

describe("SAML IdP metadata parsing", () => {
	test("parseIdpMetadataXml reads entity id and certificate", () => {
		const parsed = parseIdpMetadataXml(carrierMetadataXml(CERTIFICATE_BYTES));
		expect(parsed.entity_id).toBe("https://idp.example/metadata");
		expect(parsed.sso_url).toBe("https://idp.example/sso/redirect");
		expect(parsed.certificate.startsWith("-----BEGIN CERTIFICATE-----\n")).toBe(true);
		expect(parsed.certificate.endsWith("\n-----END CERTIFICATE-----")).toBe(true);
		expect(parsed.certificate.replace(/\s+/g, "")).toContain(CERTIFICATE_BYTES);
		for (const line of parsed.certificate.split("\n").slice(1, -1)) {
			expect(line.length).toBeLessThanOrEqual(64);
		}

		const postOnly = parseIdpMetadataXml(
			[
				`<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="https://idp.example/metadata">`,
				`<md:KeyDescriptor><ds:X509Certificate xmlns:ds="${DS_NS}">${CERTIFICATE_BYTES}</ds:X509Certificate></md:KeyDescriptor>`,
				`<md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="https://idp.example/sso/post"/>`,
				`</md:EntityDescriptor>`,
			].join(""),
		);
		expect(postOnly.sso_url).toBe("https://idp.example/sso/post");

		expect(() =>
			parseIdpMetadataXml(`<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="e"></md:EntityDescriptor>`),
		).toThrow("IdP metadata XML is missing entityID, SingleSignOnService, or X509Certificate");

		const huge = `<md:EntityDescriptor entityID="e">${"a".repeat(300_000)}</md:EntityDescriptor>`;
		expect(() => parseIdpMetadataXml(huge)).toThrow("SAML XML exceeds size limit");
	});

	test("IdP templates cover the supported provider types", () => {
		expect(getSupportedIdPTypes()).toEqual(["okta", "azure-ad", "google-workspace", "onelogin"]);
		expect(getIdPTemplate("okta")?.entityIdPath).toContain("Entity ID");
		expect(getIdPTemplate("nope")).toBeNull();
	});
});

describe("SAML response signature and digest", () => {
	test("validateSamlResponse rejects a tampered digest", async () => {
		const sp = await getSpCertificate();
		const certificate = stripCertificateArmor(sp.certPem);

		const validXml = await buildSignedSamlResponse({
			acsUrl: ACS_URL,
			spEntityId: SP_ENTITY_ID,
			requestId: "_request_1",
			nameId: "ada@example.com",
			attributes: [
				{ name: "email", values: ["ada@example.com"] },
				{ name: "groups", values: ["eng", "admins"] },
			],
		});
		const valid = await validateSamlResponse(b64Text(validXml), certificate, ACS_URL, SP_ENTITY_ID);
		expect(valid.attributes.email).toBe("ada@example.com");
		expect(valid.attributes.groups).toEqual(["eng", "admins"]);
		expect(valid.attributes.nameId).toBe("ada@example.com");
		expect(valid.inResponseTo).toBe("_request_1");
		expect(valid.destination).toBe(ACS_URL);

		// Tamper the signed assertion body after signing: the digest no longer holds.
		const tamperedBody = validXml.replace(
			"ada@example.com</saml:NameID>",
			"eve@example.com</saml:NameID>",
		);
		expect(tamperedBody).not.toBe(validXml);
		await expect(
			validateSamlResponse(b64Text(tamperedBody), certificate, ACS_URL, SP_ENTITY_ID),
		).rejects.toThrow("SAML assertion digest mismatch");

		// Tamper the DigestValue and re-sign SignedInfo: the digest still no longer holds.
		const tamperedDigest = await buildSignedSamlResponse({
			acsUrl: ACS_URL,
			spEntityId: SP_ENTITY_ID,
			requestId: "_request_1",
			digestValue: "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=",
		});
		await expect(
			validateSamlResponse(b64Text(tamperedDigest), certificate, ACS_URL, SP_ENTITY_ID),
		).rejects.toThrow("SAML assertion digest mismatch");
	});

	test("canonicalization ignores attribute order", () => {
		const first = canonicalizeForSignature(
			`<ds:Signature xmlns:ds="${DS_NS}" ID="sig_1" Algorithm="a1" zebra="z"><ds:Object id="o" count="2"><ds:DigestValue>QUJD</ds:DigestValue></ds:Object></ds:Signature>`,
		);
		const second = canonicalizeForSignature(
			`<ds:Signature zebra="z" Algorithm="a1" xmlns:ds="${DS_NS}" ID="sig_1"><ds:Object count="2" id="o"><ds:DigestValue>QUJD</ds:DigestValue></ds:Object></ds:Signature>`,
		);
		const third = canonicalizeForSignature(
			`<ds:Signature xmlns:ds="${DS_NS}"\n\tID="sig_1"\tAlgorithm="a1" zebra="z"><ds:Object id="o" count="2"><ds:DigestValue>QUJD</ds:DigestValue></ds:Object></ds:Signature>`,
		);
		expect(first).toBe(second);
		expect(first).toBe(third);
		expect(canonicalizeForSignature(`<a y="2" x="1"></a>`)).toBe(`<a x="1" y="2"></a>`);
		// Text and nested elements keep their order.
		expect(canonicalizeForSignature(`<a x="1">t<b y="2">u</b></a>`)).toBe(
			`<a x="1">t<b y="2">u</b></a>`,
		);
	});

	test("signature verification failures are explicit", async () => {
		const sp = await getSpCertificate();
		const certificate = stripCertificateArmor(sp.certPem);
		const inner = signedInfoInner("QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=", "_assertion_1");
		const signatureValue = await signCanonical(
			canonicalizeForSignature(`<ds:SignedInfo xmlns:ds="${DS_NS}">${inner}</ds:SignedInfo>`),
			sp.privateKeyPem,
		);
		const signed = `<a><ds:Signature xmlns:ds="${DS_NS}"><ds:SignedInfo>${inner}</ds:SignedInfo><ds:SignatureValue>${signatureValue}</ds:SignatureValue></ds:Signature></a>`;

		await expect(verifyXmlSignature("<a></a>", certificate)).rejects.toThrow(
			"SAML response missing SignatureValue",
		);
		await expect(
			verifyXmlSignature("<a><ds:SignatureValue>QUJD</ds:SignatureValue></a>", certificate),
		).rejects.toThrow("SAML response missing SignedInfo");
		await expect(
			verifyXmlSignature(
				`<a><ds:SignatureValue>QUJD</ds:SignatureValue><ds:SignedInfo><ds:Reference URI="#x"></ds:Reference></ds:SignedInfo></a>`,
				"   ",
			),
		).rejects.toThrow("IdP certificate is empty or invalid");
		await expect(verifyXmlSignature(signed, "QUJDREVG")).rejects.toThrow("Invalid X.509");

		const wrongSignature = signed.replace(signatureValue, `${signatureValue.slice(0, -2)}AA`);
		await expect(verifyXmlSignature(wrongSignature, certificate)).rejects.toThrow(
			"SAML XML signature verification failed",
		);

		const noDigestInner = `<ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></ds:CanonicalizationMethod><ds:SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha256"></ds:SignatureMethod><ds:Reference URI="#_assertion_1"></ds:Reference>`;
		const noDigestSignature = await signCanonical(
			canonicalizeForSignature(`<ds:SignedInfo xmlns:ds="${DS_NS}">${noDigestInner}</ds:SignedInfo>`),
			sp.privateKeyPem,
		);
		await expect(
			verifyXmlSignature(
				`<a><ds:Signature xmlns:ds="${DS_NS}"><ds:SignedInfo>${noDigestInner}</ds:SignedInfo><ds:SignatureValue>${noDigestSignature}</ds:SignatureValue></ds:Signature></a>`,
				certificate,
			),
		).rejects.toThrow("SAML signature missing DigestValue");

		const noUriInner = `<ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></ds:CanonicalizationMethod><ds:SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha256"></ds:SignatureMethod><ds:Reference><ds:DigestValue>QUJD</ds:DigestValue></ds:Reference>`;
		const noUriSignature = await signCanonical(
			canonicalizeForSignature(`<ds:SignedInfo xmlns:ds="${DS_NS}">${noUriInner}</ds:SignedInfo>`),
			sp.privateKeyPem,
		);
		await expect(
			verifyXmlSignature(
				`<a><ds:Signature xmlns:ds="${DS_NS}"><ds:SignedInfo>${noUriInner}</ds:SignedInfo><ds:SignatureValue>${noUriSignature}</ds:SignatureValue></ds:Signature></a>`,
				certificate,
			),
		).rejects.toThrow("SAML signature missing Reference URI");

		await expect(
			verifyXmlSignature(
				`<a><ds:Signature xmlns:ds="${DS_NS}"><ds:SignedInfo>${inner}</ds:SignedInfo><ds:SignatureValue>${signatureValue}</ds:SignatureValue></ds:Signature></a>`,
				certificate,
			),
		).rejects.toThrow("SAML assertion with ID");
	});

	test("validateSamlResponse enforces status, destination, and request binding", async () => {
		const failure = `<?xml version="1.0"?><samlp:Response xmlns:samlp="${SAMLP_NS}" xmlns:saml="${SAML_NS}" Destination="${ACS_URL}" InResponseTo="_request_1"><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Requester"/></samlp:Status></samlp:Response>`;
		await expect(validateSamlResponse(b64Text(failure), "QUJD", ACS_URL)).rejects.toThrow(
			"SAML response indicates authentication failure",
		);

		const wrongDestination = await buildSignedSamlResponse({
			acsUrl: ACS_URL,
			spEntityId: SP_ENTITY_ID,
			destination: "https://evil.example/acs",
		});
		await expect(
			validateSamlResponse(b64Text(wrongDestination), "QUJD", ACS_URL, SP_ENTITY_ID),
		).rejects.toThrow("SAML response destination mismatch");

		const noRequest = `<?xml version="1.0"?><samlp:Response xmlns:samlp="${SAMLP_NS}" xmlns:saml="${SAML_NS}"><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status></samlp:Response>`;
		await expect(validateSamlResponse(b64Text(noRequest), "QUJD", ACS_URL)).rejects.toThrow(
			"SAML response missing InResponseTo attribute",
		);

		const noAssertion = `<?xml version="1.0"?><samlp:Response xmlns:samlp="${SAMLP_NS}" xmlns:saml="${SAML_NS}" InResponseTo="_request_1"><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status></samlp:Response>`;
		await expect(validateSamlResponse(b64Text(noAssertion), "QUJD", ACS_URL)).rejects.toThrow(
			"SAML response missing Assertion",
		);

		const emptyCertificate = await buildSignedSamlResponse({ acsUrl: ACS_URL, spEntityId: SP_ENTITY_ID });
		await expect(validateSamlResponse(b64Text(emptyCertificate), "", ACS_URL)).rejects.toThrow(
			"SAML IdP certificate is required",
		);

		const wrongAudience = await buildSignedSamlResponse({
			acsUrl: ACS_URL,
			spEntityId: SP_ENTITY_ID,
			audience: "https://other.example/metadata",
		});
		await expect(
			validateSamlResponse(b64Text(wrongAudience), stripCertificateArmor((await getSpCertificate()).certPem), ACS_URL, SP_ENTITY_ID),
		).rejects.toThrow("SAML response audience mismatch");

		const noNameId = await buildSignedSamlResponse({
			acsUrl: ACS_URL,
			spEntityId: SP_ENTITY_ID,
			nameId: "",
		});
		await expect(
			validateSamlResponse(b64Text(noNameId), stripCertificateArmor((await getSpCertificate()).certPem), ACS_URL),
		).rejects.toThrow("SAML response missing NameID");

		const expired = await buildSignedSamlResponse({
			acsUrl: ACS_URL,
			spEntityId: SP_ENTITY_ID,
			notBefore: "2020-01-01T00:00:00Z",
			notOnOrAfter: "2020-01-02T00:00:00Z",
		});
		await expect(
			validateSamlResponse(b64Text(expired), stripCertificateArmor((await getSpCertificate()).certPem), ACS_URL),
		).rejects.toThrow("SAML assertion is outside the valid time window");

		const huge = `<samlp:Response>${"a".repeat(300_000)}</samlp:Response>`;
		await expect(validateSamlResponse(b64Text(huge), "QUJD", ACS_URL)).rejects.toThrow(
			"SAML XML exceeds size limit",
		);
		await expect(validateSamlResponse(`${"A".repeat(600_000)}`, "QUJD", ACS_URL)).rejects.toThrow(
			"SAML XML exceeds size limit",
		);
	});

	test("attribute fallbacks cover schema URIs, groups, and NameID", async () => {
		const sp = await getSpCertificate();
		const certificate = stripCertificateArmor(sp.certPem);

		const claims = await buildSignedSamlResponse({
			acsUrl: ACS_URL,
			spEntityId: SP_ENTITY_ID,
			nameId: "claims@example.com",
			attributes: [
				{ name: "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress", values: ["claims@example.com"] },
				{ name: "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname", values: ["Grace"] },
				{ name: "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname", values: ["Hopper"] },
				{ name: "http://schemas.xmlsoap.org/claims/Group", values: ["ops"] },
			],
		});
		const claimsResult = await validateSamlResponse(b64Text(claims), certificate, ACS_URL, SP_ENTITY_ID);
		expect(claimsResult.attributes).toMatchObject({
			email: "claims@example.com",
			firstName: "Grace",
			lastName: "Hopper",
			groups: ["ops"],
			nameId: "claims@example.com",
		});

		const minimal = await buildSignedSamlResponse({
			acsUrl: ACS_URL,
			spEntityId: SP_ENTITY_ID,
			nameId: "nameid@example.com",
			attributes: [
				{ name: "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/firstname", values: ["Ada"] },
				{ name: "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/lastname", values: ["Lovelace"] },
				{ name: "groups", values: [] },
			],
		});
		const minimalResult = await validateSamlResponse(b64Text(minimal), certificate, ACS_URL, SP_ENTITY_ID);
		expect(minimalResult.attributes).toMatchObject({
			email: "nameid@example.com",
			firstName: "Ada",
			lastName: "Lovelace",
			groups: [],
		});

		const fallback = await buildSignedSamlResponse({
			acsUrl: ACS_URL,
			spEntityId: SP_ENTITY_ID,
			nameId: "fallback@example.com",
			attributes: [{ name: "lastName", values: ["  "] }],
		});
		const fallbackResult = await validateSamlResponse(b64Text(fallback), certificate, ACS_URL, SP_ENTITY_ID);
		expect(fallbackResult.attributes).toMatchObject({
			email: "fallback@example.com",
			firstName: "",
			lastName: "",
		});
	});
});

describe("SAML RelayState binding", () => {
	test("signRelayState rejects a flipped payload", () => {
		const secret = "relay-secret";
		const payload: SamlRelayStatePayload = { v: 1, rid: "_request_1", org: "org-1", pid: "provider-1" };
		const token = signRelayState(payload, secret);
		const separator = token.lastIndexOf(".");
		const encoded = token.slice(0, separator);
		const mac = token.slice(separator + 1);
		expect(verifyRelayState(token, secret)).toEqual(payload);

		// Flip one character of the signed payload: the MAC no longer matches.
		const flippedChar = encoded[0] === "a" ? "b" : "a";
		const flippedPayload = `${flippedChar}${encoded.slice(1)}.${mac}`;
		expect(flippedPayload).not.toBe(token);
		expect(() => verifyRelayState(flippedPayload, secret)).toThrow("Invalid RelayState");

		const flippedMacChar = mac.at(-1) === "a" ? "b" : "a";
		expect(() => verifyRelayState(`${encoded}.${mac.slice(0, -1)}${flippedMacChar}`, secret)).toThrow(
			"Invalid RelayState",
		);
		expect(() => verifyRelayState("no-dot-separator", secret)).toThrow("Invalid RelayState");

		const wrongVersion = signRelayState({ ...payload, v: 2 as unknown as 1 }, secret);
		expect(() => verifyRelayState(wrongVersion, secret)).toThrow("Invalid RelayState");

		const emptyFields = signRelayState({ v: 1, rid: "", org: "", pid: "" }, secret);
		expect(() => verifyRelayState(emptyFields, secret)).toThrow("Invalid RelayState");
	});
});

describe("SAML certificate redaction in failures", () => {
	test("saml failure redacts the certificate", async () => {
		const malformed = `<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata"><ds:X509Certificate>${CERTIFICATE_BYTES}</md:EntityDescriptor>`;
		try {
			canonicalizeForSignature(malformed);
			expect.unreachable("canonicalizeForSignature accepted malformed XML");
		} catch (err) {
			const message = (err as Error).message;
			expect(message).toContain("[REDACTED]");
			expect(echoesCertificateBytes(message, CERTIFICATE_BYTES)).toBe(false);
		}

		// The response path surfaces the same redaction.
		const sp = await getSpCertificate();
		const certificate = stripCertificateArmor(sp.certPem);
		const evilReference = await buildSignedSamlResponse({
			acsUrl: ACS_URL,
			spEntityId: SP_ENTITY_ID,
			referenceId: CERTIFICATE_BYTES,
			inlineAssertionSignature: true,
		});
		try {
			await validateSamlResponse(b64Text(evilReference), certificate, ACS_URL, SP_ENTITY_ID);
			expect.unreachable("validateSamlResponse accepted a reference to certificate material");
		} catch (err) {
			const message = (err as Error).message;
			expect(message).toContain("SAML assertion with ID");
			expect(message).toContain("[REDACTED]");
			expect(echoesCertificateBytes(message, CERTIFICATE_BYTES)).toBe(false);
		}
	});

	test("property malformed xml does not echo certificate bytes", async () => {
		const random = mulberry32(PROPERTY_SEED);
		const cases = 60;
		expect(cases).toBeGreaterThanOrEqual(50);
		const carrier = carrierMetadataXml(CERTIFICATE_BYTES);
		const certEnd = carrier.indexOf(CERTIFICATE_BYTES) + CERTIFICATE_BYTES.length;
		for (let caseIndex = 0; caseIndex < cases; caseIndex++) {
			// Truncation keeps the certificate material and still breaks well-formedness.
			const offset = certEnd + Math.floor(random() * (carrier.length - certEnd - 1));
			const xml = MALFORMATIONS[caseIndex % MALFORMATIONS.length](
				carrier,
				CERTIFICATE_BYTES,
				offset,
			);
			expect(xml.includes(CERTIFICATE_BYTES)).toBe(true);
			const messages = await collectFailureMessages(xml);
			expect(messages.length).toBeGreaterThan(0);
			for (const message of messages) {
				expect(echoesCertificateBytes(message, CERTIFICATE_BYTES)).toBe(false);
			}
		}
	});

	test("saml failure does not echo assertion contents", async () => {
		const nameId = "ada.secret.user@example.com";
		const attribute = "super-secret-group-value";
		const privateHeader = "-----BEGIN PRIVATE KEY-----";
		const chunkedCert = CERTIFICATE_BYTES.match(/.{1,15}/g)?.join(".") ?? CERTIFICATE_BYTES;
		const secrets = [nameId, attribute, privateHeader, chunkedCert];
		const malformed = `<saml:Assertion ID="a"><saml:Subject><saml:NameID>${nameId}</saml:NameID></saml:Subject><saml:Attribute Name="groups"><saml:AttributeValue>${attribute}</saml:AttributeValue></saml:Attribute><ds:X509Certificate>${chunkedCert}</ds:X509Certificate>${privateHeader}</saml:Nope>`;
		const messages = await collectFailureMessages(malformed);
		expect(messages.length).toBeGreaterThan(0);
		for (const message of messages) assertNoSecrets(message, secrets);

		const sp = await getSpCertificate();
		const certificate = stripCertificateArmor(sp.certPem);
		const evilReference = await buildSignedSamlResponse({
			acsUrl: ACS_URL,
			spEntityId: SP_ENTITY_ID,
			referenceId: nameId,
			nameId,
			attributes: [{ name: "groups", values: [attribute] }],
			inlineAssertionSignature: true,
		});
		await expect(
			validateSamlResponse(b64Text(evilReference), certificate, ACS_URL, SP_ENTITY_ID),
		).rejects.toThrow('SAML assertion with ID "[REDACTED]" not found');
		try {
			await validateSamlResponse(b64Text(evilReference), certificate, ACS_URL, SP_ENTITY_ID);
		} catch (err) {
			assertNoSecrets((err as Error).message, secrets);
		}

		const illegal = `<a>${nameId}&#x110000;${attribute}</a>`;
		expect(() => canonicalizeForSignature(illegal)).toThrow("invalid character reference");
		try {
			canonicalizeForSignature(illegal);
		} catch (err) {
			assertNoSecrets((err as Error).message, secrets);
		}
	});

	test("canonicalization rejects excessive nesting", () => {
		const secret = "nested-assertion-secret@example.com";
		let xml = secret;
		for (let i = 0; i < 80; i++) xml = `<n>${xml}</n>`;
		expect(() => canonicalizeForSignature(xml)).toThrow("element nesting is too deep");
		try {
			canonicalizeForSignature(xml);
		} catch (err) {
			const message = (err as Error).message;
			expect(message).toContain("[REDACTED]");
			expect(message).not.toContain(secret);
		}
	});
});

describe("SAML helper builders", () => {
	test("buildAuthnRequest round-trips through raw DEFLATE", () => {
		const { xml, requestId } = buildAuthnRequest(
			"sp-entity",
			"https://acs.example/a",
			"https://idp.example/sso",
		);
		expect(requestId.startsWith("_")).toBe(true);
		expect(xml).toContain(`<samlp:AuthnRequest`);
		expect(xml).toContain(`ID="${requestId}"`);
		expect(xml).toContain(`Destination="https://idp.example/sso"`);
		expect(inflateRawSync(Buffer.from(deflateAndEncode(xml), "base64")).toString("utf8")).toBe(xml);

		const escaped = buildAuthnRequest(`sp&<>"entity`, "https://acs.example", "https://idp.example/sso").xml;
		const amp = String.fromCharCode(38);
		expect(escaped).toContain(`sp${amp}amp;${amp}lt;${amp}gt;${amp}quot;entity`);
	});

	test("buildSpMetadata wraps the SP certificate", async () => {
		const xml = await buildSpMetadata(SP_ENTITY_ID, ACS_URL);
		expect(xml).toContain("EntityDescriptor");
		expect(xml).toContain("X509Certificate");
		expect(xml).toContain(`Location="${ACS_URL}"`);
		expect(xml).toContain(`entityID="${SP_ENTITY_ID}"`);
	});

	test("redactSamlCertificate returns a fingerprint and never the certificate", () => {
		const armored = `-----BEGIN CERTIFICATE-----\n${CERTIFICATE_BYTES}\n-----END CERTIFICATE-----`;
		const redacted = redactSamlCertificate(armored);
		expect(redacted.fingerprint).toBeTruthy();
		expect(JSON.stringify(redacted)).not.toContain(CERTIFICATE_BYTES.slice(0, ECHO_WINDOW));
		expect(redactSamlCertificate(CERTIFICATE_BYTES).fingerprint).toBeTruthy();
	});
});

// ── SamlService ────────────────────────────────────────────────────────────

const METADATA_XML = carrierMetadataXml(CERTIFICATE_BYTES);

/** Same metadata shape with a unique entityID so org-level inserts never collide. */
function metadataXmlWithEntity(entityId: string): string {
	return [
		`<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${entityId}">`,
		`<md:KeyDescriptor><ds:KeyInfo xmlns:ds="${DS_NS}"><ds:X509Data><ds:X509Certificate>${CERTIFICATE_BYTES}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor>`,
		`<md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://idp.example/sso/redirect"/>`,
		`</md:EntityDescriptor>`,
	].join("");
}

async function insertProvider(
	orgId: string,
	overrides?: { enabled?: boolean; isDefault?: boolean; certificate?: string; name?: string },
): Promise<string> {
	const provider = await SamlService.createProvider({
		org_id: orgId,
		provider_type: "okta",
		name: overrides?.name ?? "Mock Okta",
		entity_id: `https://idp.example/metadata/${randomUUID()}`,
		sso_url: "https://idp.example/sso/redirect",
		certificate: overrides?.certificate ?? CERTIFICATE_BYTES,
		is_default: overrides?.isDefault ?? true,
	});
	if (overrides?.enabled === false) {
		await SamlService.updateProvider(provider.id, { enabled: false });
	}
	return provider.id;
}

describe("SamlService", () => {
	beforeEach(async () => {
		await cleanupDB();
		resetFGA();
	});

	afterEach(async () => {
		await cleanupDB();
		resetFGA();
	});

	test("createProvider parses IdP metadata and keeps one default provider", async () => {
		const seed = await seedOrg();
		const entityId = `https://idp.example/metadata/${randomUUID()}`;
		const fromMetadata = await SamlService.createProvider({
			org_id: seed.org.id,
			provider_type: "okta",
			name: "Metadata Okta",
			idp_metadata_xml: metadataXmlWithEntity(entityId),
			is_default: true,
		});
		expect(fromMetadata.entity_id).toBe(entityId);
		expect(fromMetadata.sso_url).toBe("https://idp.example/sso/redirect");
		expect(fromMetadata.certificate.replace(/\s+/g, "")).toContain(CERTIFICATE_BYTES);

		await insertProvider(seed.org.id, { name: "Second", isDefault: true });
		const rows = await SamlService.getProvidersByOrg(seed.org.id);
		expect(rows).toHaveLength(2);
		expect(rows.filter((row) => row.is_default)).toHaveLength(1);

		await expect(
			SamlService.createProvider({ org_id: seed.org.id, provider_type: "okta", name: "Bad" }),
		).rejects.toThrow("Provide idp_metadata_xml or entity_id, sso_url, and certificate");
	});

	test("provider lookup, update, and delete", async () => {
		const seed = await seedOrg();
		const providerId = await insertProvider(seed.org.id);

		await expect(SamlService.getProvider(randomUUID())).rejects.toThrow("SAML Provider");
		const provider = await SamlService.getProvider(providerId);
		expect(provider.id).toBe(providerId);

		await SamlService.updateProvider(providerId, {
			name: "Renamed",
			enabled: false,
			idp_metadata_xml: METADATA_XML,
		});
		const renamed = await SamlService.getProvider(providerId);
		expect(renamed.name).toBe("Renamed");
		expect(renamed.enabled).toBe(false);
		expect(renamed.entity_id).toBe("https://idp.example/metadata");

		await insertProvider(seed.org.id, { name: "Third", isDefault: false });
		await SamlService.updateProvider(providerId, { is_default: true, certificate: CERTIFICATE_BYTES, sso_url: "https://idp.example/sso/redirect" });
		const rows = await SamlService.getProvidersByOrg(seed.org.id);
		expect(rows.filter((row) => row.is_default)).toHaveLength(1);

		await expect(SamlService.updateProvider(randomUUID(), { name: "x" })).rejects.toThrow("SAML Provider");

		await SamlService.deleteProvider(providerId);
		await expect(SamlService.getProvider(providerId)).rejects.toThrow("SAML Provider");
		await expect(SamlService.deleteProvider(randomUUID())).rejects.toThrow("SAML Provider");
	});

	test("startByOrgSlug builds a signed redirect and pending request", async () => {
		const seed = await seedOrg();
		const providerId = await insertProvider(seed.org.id);

		const started = await SamlService.startByOrgSlug(seed.org.slug);
		expect(started.orgId).toBe(seed.org.id);
		expect(started.provider.id).toBe(providerId);
		expect(started.redirectUrl).toContain("SAMLRequest=");
		const redirect = new URL(started.redirectUrl);
		expect(redirect.origin + redirect.pathname).toBe("https://idp.example/sso/redirect");
		const inflated = inflateRawSync(
			Buffer.from(redirect.searchParams.get("SAMLRequest") ?? "", "base64"),
		).toString("utf8");
		expect(inflated).toContain("<samlp:AuthnRequest");
		expect(inflated).toContain(started.requestId);
		const bound = verifyRelayState(redirect.searchParams.get("RelayState") ?? "", samlSessionSecret());
		expect(bound).toEqual({ v: 1, rid: started.requestId, org: seed.org.id, pid: providerId });

		const byId = await SamlService.startByOrgSlug(seed.org.slug, providerId);
		expect(byId.provider.id).toBe(providerId);
	});

	test("startByOrgSlug maps org, entitlement, and provider failures to SSO_NOT_AVAILABLE", async () => {
		await expect(SamlService.startByOrgSlug("does-not-exist")).rejects.toMatchObject({
			code: "SSO_NOT_AVAILABLE",
		});

		const seed = await seedOrg();
		await expect(SamlService.startByOrgSlug(seed.org.slug)).rejects.toMatchObject({
			code: "SSO_NOT_AVAILABLE",
		});

		const providerId = await insertProvider(seed.org.id);
		await expect(SamlService.startByOrgSlug(seed.org.slug, randomUUID())).rejects.toMatchObject({
			code: "SSO_NOT_AVAILABLE",
		});
		await expect(SamlService.startByOrgSlug(seed.org.slug, providerId)).resolves.toBeTruthy();

		await insertProvider(seed.org.id, { name: "Ambiguous", isDefault: false });
		await SamlService.updateProvider(providerId, { is_default: false });
		await expect(SamlService.startByOrgSlug(seed.org.slug)).rejects.toMatchObject({
			code: "SSO_NOT_AVAILABLE",
		});

		const original = EntitlementService.assertFeature;
		try {
			(EntitlementService as unknown as { assertFeature: unknown }).assertFeature = async () => {
				throw new ForbiddenError("not entitled");
			};
			await expect(SamlService.startByOrgSlug(seed.org.slug)).rejects.toMatchObject({
				code: "SSO_NOT_AVAILABLE",
			});
			(EntitlementService as unknown as { assertFeature: unknown }).assertFeature = async () => {
				throw new Error("entitlement backend down");
			};
			await expect(SamlService.startByOrgSlug(seed.org.slug)).rejects.toThrow("entitlement backend down");
		} finally {
			(EntitlementService as unknown as { assertFeature: unknown }).assertFeature = original;
		}
	});

	test("handleBoundAcs signs in an existing user end to end", async () => {
		const seed = await seedOrg();
		const sp = await getSpCertificate();
		const providerId = await insertProvider(seed.org.id, { certificate: sp.certPem });
		const started = await SamlService.startByOrgSlug(seed.org.slug, providerId);

		const xml = await buildSignedSamlResponse({
			acsUrl: SamlService.buildAcsUrl(seed.org.id),
			spEntityId: SamlService.buildSpEntityId(seed.org.id),
			requestId: started.requestId,
			nameId: seed.masterUser.email,
			attributes: [{ name: "email", values: [seed.masterUser.email] }],
		});
		const relayState = signRelayState(
			{ v: 1, rid: started.requestId, org: seed.org.id, pid: providerId },
			samlSessionSecret(),
		);
		const result = await SamlService.handleBoundAcs(seed.org.id, b64Text(xml), relayState);
		expect(result.userId).toBe(seed.masterUser.id);
		expect(result.email).toBe(seed.masterUser.email);
		expect(result.orgId).toBe(seed.org.id);
		expect(result.providerId).toBe(providerId);
		expect(result.providerType).toBe("okta");

		const provider = await SamlService.getProvider(providerId);
		expect(provider.last_sso_at).toBeTruthy();
	});

	test("handleBoundAcs JIT-provisions a new directory user", async () => {
		const seed = await seedOrg();
		const sp = await getSpCertificate();
		const providerId = await insertProvider(seed.org.id, { certificate: sp.certPem });
		const started = await SamlService.startByOrgSlug(seed.org.slug, providerId);

		const xml = await buildSignedSamlResponse({
			acsUrl: SamlService.buildAcsUrl(seed.org.id),
			spEntityId: SamlService.buildSpEntityId(seed.org.id),
			requestId: started.requestId,
			nameId: "newbie@example.com",
			attributes: [
				{ name: "email", values: ["newbie@example.com"] },
				{ name: "firstName", values: ["New"] },
				{ name: "lastName", values: ["Joiner"] },
			],
		});
		const relayState = signRelayState(
			{ v: 1, rid: started.requestId, org: seed.org.id, pid: providerId },
			samlSessionSecret(),
		);
		const result = await SamlService.handleBoundAcs(seed.org.id, b64Text(xml), relayState);
		expect(result.email).toBe("newbie@example.com");
		expect(result.userId).toBeTruthy();
		expect(result.userId).not.toBe(seed.masterUser.id);
	});

	test("handleBoundAcs rejects RelayState, provider, and request mismatches", async () => {
		const seed = await seedOrg();
		const other = await seedOrg();
		const sp = await getSpCertificate();
		const providerId = await insertProvider(seed.org.id, { certificate: sp.certPem });
		const started = await SamlService.startByOrgSlug(seed.org.slug, providerId);
		const xml = await buildSignedSamlResponse({
			acsUrl: SamlService.buildAcsUrl(seed.org.id),
			spEntityId: SamlService.buildSpEntityId(seed.org.id),
			requestId: started.requestId,
		});

		const wrongOrg = signRelayState(
			{ v: 1, rid: started.requestId, org: other.org.id, pid: providerId },
			samlSessionSecret(),
		);
		await expect(SamlService.handleBoundAcs(seed.org.id, b64Text(xml), wrongOrg)).rejects.toThrow(
			"RelayState organization mismatch",
		);

		const unknown = signRelayState(
			{ v: 1, rid: "_unknown", org: seed.org.id, pid: providerId },
			samlSessionSecret(),
		);
		await expect(SamlService.handleBoundAcs(seed.org.id, b64Text(xml), unknown)).rejects.toThrow(
			"Unknown or expired SAML request",
		);

		// A pending request from another org must not satisfy this org.
		const otherProviderId = await insertProvider(other.org.id, { certificate: sp.certPem });
		const otherStarted = await SamlService.startByOrgSlug(other.org.slug, otherProviderId);
		const foreignPending = signRelayState(
			{ v: 1, rid: otherStarted.requestId, org: seed.org.id, pid: otherProviderId },
			samlSessionSecret(),
		);
		await expect(SamlService.handleBoundAcs(seed.org.id, b64Text(xml), foreignPending)).rejects.toThrow(
			"Unknown or expired SAML request",
		);

		const secondStart = await SamlService.startByOrgSlug(seed.org.slug, providerId);
		const wrongProvider = signRelayState(
			{ v: 1, rid: secondStart.requestId, org: seed.org.id, pid: randomUUID() },
			samlSessionSecret(),
		);
		await expect(SamlService.handleBoundAcs(seed.org.id, b64Text(xml), wrongProvider)).rejects.toThrow(
			"RelayState provider mismatch",
		);

		const thirdStart = await SamlService.startByOrgSlug(seed.org.slug, providerId);
		await SamlService.updateProvider(providerId, { enabled: false });
		const disabledRelay = signRelayState(
			{ v: 1, rid: thirdStart.requestId, org: seed.org.id, pid: providerId },
			samlSessionSecret(),
		);
		await expect(SamlService.handleBoundAcs(seed.org.id, b64Text(xml), disabledRelay)).rejects.toThrow(
			"SAML provider is not available",
		);

		await SamlService.updateProvider(providerId, { enabled: true });
		const fourthStart = await SamlService.startByOrgSlug(seed.org.slug, providerId);
		const otherXml = await buildSignedSamlResponse({
			acsUrl: SamlService.buildAcsUrl(seed.org.id),
			spEntityId: SamlService.buildSpEntityId(seed.org.id),
			requestId: "_not-the-request",
		});
		const mismatchRelay = signRelayState(
			{ v: 1, rid: fourthStart.requestId, org: seed.org.id, pid: providerId },
			samlSessionSecret(),
		);
		await expect(
			SamlService.handleBoundAcs(seed.org.id, b64Text(otherXml), mismatchRelay),
		).rejects.toThrow("SAML InResponseTo mismatch");
	});

	test("getMetadata emits SP metadata and warns about localhost entity IDs", async () => {
		const seed = await seedOrg();
		const xml = await SamlService.getMetadata(seed.org.id);
		expect(xml).toContain("EntityDescriptor");
		expect(xml).toContain(`${config.API_URL}/api/saml/acs/${seed.org.id}`);
		expect(xml).toContain(`${config.API_URL}/api/saml/metadata/${seed.org.id}`);

		const originalUrl = config.API_URL;
		try {
			(config as { API_URL?: string }).API_URL = "http://localhost:4000";
			const local = await SamlService.getMetadata(seed.org.id);
			expect(local).toContain("http://localhost:4000");
		} finally {
			(config as { API_URL?: string }).API_URL = originalUrl;
		}
	});

	test("assertPublicOrgSaml maps missing org and denials to SSO_NOT_AVAILABLE", async () => {
		const seed = await seedOrg();
		await SamlService.assertPublicOrgSaml(seed.org.id);
		await expect(SamlService.assertPublicOrgSaml(randomUUID())).rejects.toMatchObject({
			code: "SSO_NOT_AVAILABLE",
		});

		const original = EntitlementService.assertFeature;
		try {
			(EntitlementService as unknown as { assertFeature: unknown }).assertFeature = async () => {
				throw new ForbiddenError("not entitled");
			};
			await expect(SamlService.assertPublicOrgSaml(seed.org.id)).rejects.toMatchObject({
				code: "SSO_NOT_AVAILABLE",
			});
			(EntitlementService as unknown as { assertFeature: unknown }).assertFeature = async () => {
				throw new Error("entitlement backend down");
			};
			await expect(SamlService.assertPublicOrgSaml(seed.org.id)).rejects.toThrow(
				"entitlement backend down",
			);
		} finally {
			(EntitlementService as unknown as { assertFeature: unknown }).assertFeature = original;
		}
	});

	test("redactProvider hides certificate material", async () => {
		const seed = await seedOrg();
		const provider = await SamlService.createProvider({
			org_id: seed.org.id,
			provider_type: "okta",
			name: "Mock Okta",
			idp_metadata_xml: METADATA_XML,
		});

		const redacted = SamlService.redactProvider(provider);
		expect(redacted.certificate).toBeUndefined();
		expect(redacted.certificate_fingerprint).toBeTruthy();
		expect(JSON.stringify(redacted)).not.toContain(CERTIFICATE_BYTES.slice(0, ECHO_WINDOW));

		const withCertificate = SamlService.redactProvider(provider, true);
		expect(withCertificate.certificate).toBe(provider.certificate);
	});

	test("SAML SP URLs require a valid public API_URL", () => {
		const originalUrl = config.API_URL;
		const originalEnv = config.NODE_ENV;
		try {
			(config as { API_URL?: string }).API_URL = undefined;
			try {
				SamlService.apiBaseUrl();
				expect.unreachable();
			} catch (err) {
				expect(err).toBeInstanceOf(AppError);
				expect(err).toMatchObject({ code: "SAML_API_URL_MISSING" });
			}

			(config as { API_URL?: string }).API_URL = "not-a-url";
			try {
				SamlService.apiBaseUrl();
				expect.unreachable();
			} catch (err) {
				expect(err).toMatchObject({ code: "SAML_API_URL_INVALID" });
			}

			(config as { NODE_ENV: string }).NODE_ENV = "production";
			(config as { API_URL?: string }).API_URL = "http://localhost:4000";
			try {
				SamlService.apiBaseUrl();
				expect.unreachable();
			} catch (err) {
				expect(err).toMatchObject({ code: "SAML_API_URL_LOOPBACK" });
			}

			(config as { NODE_ENV: string }).NODE_ENV = "development";
			(config as { API_URL?: string }).API_URL = "https://api.example/";
			expect(SamlService.apiBaseUrl()).toBe("https://api.example");
			expect(SamlService.buildSpEntityId("org_1")).toBe("https://api.example/api/saml/metadata/org_1");
			expect(SamlService.buildAcsUrl("org_1")).toBe("https://api.example/api/saml/acs/org_1");
		} finally {
			(config as { API_URL?: string }).API_URL = originalUrl;
			(config as { NODE_ENV: string }).NODE_ENV = originalEnv;
		}
	});
});
