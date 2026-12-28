import { generateKeyPairSync, sign as cryptoSign } from "node:crypto";

const OID_CN = [2, 5, 4, 3];
const OID_O = [2, 5, 4, 10];
const OID_OU = [2, 5, 4, 11];
const OID_SAN = [2, 5, 29, 17];
const OID_EXTENSION_REQUEST = [1, 2, 840, 113549, 1, 9, 14];
const OID_ECDSA_WITH_SHA256 = [1, 2, 840, 10045, 4, 3, 2];

export function generateMemberKeyAndCsr(input: { email: string; orgId: string; role: string }): {
	privateKeyPem: string;
	csrPem: string;
} {
	const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
	const spki = publicKey.export({ type: "spki", format: "der" }) as Buffer;
	const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;

	const subject = derSequence(
		rdn(OID_CN, input.email),
		rdn(OID_O, input.orgId),
		rdn(OID_OU, input.role),
	);
	const certReqInfo = derSequence(
		derInteger(new Uint8Array([0])),
		subject,
		new Uint8Array(spki),
		extensionRequest(input.email),
	);
	const signature = cryptoSign("sha256", Buffer.from(certReqInfo), {
		key: privateKey,
		dsaEncoding: "der",
	});
	const csrDer = derSequence(
		certReqInfo,
		derSequence(derOid(OID_ECDSA_WITH_SHA256)),
		derBitString(new Uint8Array(signature)),
	);

	return {
		privateKeyPem,
		csrPem: derToPem(Buffer.from(csrDer), "CERTIFICATE REQUEST"),
	};
}

function extensionRequest(email: string): Uint8Array {
	const san = derSequence(derTlv(0x81, new TextEncoder().encode(email)));
	const sanExtension = derSequence(derOid(OID_SAN), derOctetString(san));
	const extensions = derSequence(sanExtension);
	const attribute = derSequence(derOid(OID_EXTENSION_REQUEST), derSet(extensions));
	return derTlv(0xa0, attribute);
}

function rdn(oid: number[], value: string): Uint8Array {
	return derSet(derSequence(derOid(oid), derUtf8String(value)));
}

function derToPem(der: Buffer, label: string): string {
	const b64 = der.toString("base64");
	const lines: string[] = [];
	for (let i = 0; i < b64.length; i += 64) {
		lines.push(b64.slice(i, i + 64));
	}
	return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----`;
}

function derLengthBytes(length: number): Uint8Array {
	if (length < 0x80) return new Uint8Array([length]);
	if (length < 0x100) return new Uint8Array([0x81, length]);
	if (length < 0x10000) return new Uint8Array([0x82, (length >> 8) & 0xff, length & 0xff]);
	return new Uint8Array([0x83, (length >> 16) & 0xff, (length >> 8) & 0xff, length & 0xff]);
}

function derTlv(tag: number, content: Uint8Array): Uint8Array {
	const lenBytes = derLengthBytes(content.length);
	const result = new Uint8Array(1 + lenBytes.length + content.length);
	result[0] = tag;
	result.set(lenBytes, 1);
	result.set(content, 1 + lenBytes.length);
	return result;
}

function concatBytes(items: Uint8Array[]): Uint8Array {
	let total = 0;
	for (const item of items) total += item.length;
	const content = new Uint8Array(total);
	let offset = 0;
	for (const item of items) {
		content.set(item, offset);
		offset += item.length;
	}
	return content;
}

function derSequence(...items: Uint8Array[]): Uint8Array {
	return derTlv(0x30, concatBytes(items));
}

function derSet(...items: Uint8Array[]): Uint8Array {
	return derTlv(0x31, concatBytes(items));
}

function derOid(oid: number[]): Uint8Array {
	if (oid.length < 2) throw new Error("OID must have at least 2 components");
	const content = [oid[0] * 40 + oid[1]];
	for (let i = 2; i < oid.length; i++) {
		let v = oid[i];
		if (v < 0x80) {
			content.push(v);
			continue;
		}
		const bytes: number[] = [];
		while (v > 0) {
			bytes.unshift(v & 0x7f);
			v >>= 7;
		}
		for (let j = 0; j < bytes.length - 1; j++) bytes[j] |= 0x80;
		content.push(...bytes);
	}
	return derTlv(0x06, new Uint8Array(content));
}

function derInteger(value: Uint8Array): Uint8Array {
	const needsPad = (value[0] & 0x80) !== 0;
	if (!needsPad) return derTlv(0x02, value);
	const content = new Uint8Array(value.length + 1);
	content.set(value, 1);
	return derTlv(0x02, content);
}

function derUtf8String(value: string): Uint8Array {
	return derTlv(0x0c, new TextEncoder().encode(value));
}

function derBitString(data: Uint8Array): Uint8Array {
	const content = new Uint8Array(data.length + 1);
	content.set(data, 1);
	return derTlv(0x03, content);
}

function derOctetString(data: Uint8Array): Uint8Array {
	return derTlv(0x04, data);
}
