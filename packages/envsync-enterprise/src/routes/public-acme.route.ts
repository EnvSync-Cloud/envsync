import { enterpriseRouter } from "./router";
import { describeRoute } from "hono-openapi";
import { resolver } from "hono-openapi/zod";

import { AcmeController } from "../controllers/acme.controller";
import {
	publicAcmeAccountResponseSchema,
	publicAcmeDirectoryResponseSchema,
	publicAcmeOrderResponseSchema,
} from "../validators/acme.validator";

function flattenedAcmeJwsRequestBody() {
	return {
		required: true,
		content: {
			"application/jose+json": {
				schema: {
					type: "object" as const,
					required: ["protected", "payload", "signature"],
					properties: {
						protected: {
							type: "string" as const,
							description: "Base64url-encoded JWS protected header",
						},
						payload: {
							type: "string" as const,
							description: "Base64url-encoded JWS payload",
						},
						signature: {
							type: "string" as const,
							description: "Base64url-encoded JWS signature",
						},
					},
				},
			},
		},
	};
}

const app = enterpriseRouter();

app.get(
	"/:orgSlug/directory",
	describeRoute({
		operationId: "getPublicAcmeDirectory",
		summary: "ACME directory",
		description: "RFC 8555 directory for the organization's Internal ACME server.",
		tags: ["ACME"],
		security: [],
		responses: {
			200: {
				description: "ACME directory",
				content: { "application/json": { schema: resolver(publicAcmeDirectoryResponseSchema) } },
			},
		},
	}),
	AcmeController.directory,
);
app.on("HEAD", "/:orgSlug/new-nonce", AcmeController.newNonce);
app.get(
	"/:orgSlug/new-nonce",
	describeRoute({
		operationId: "getPublicAcmeNonce",
		summary: "ACME new nonce",
		description: "Issues a Replay-Nonce. HEAD is also accepted.",
		tags: ["ACME"],
		security: [],
		responses: {
			204: { description: "Nonce issued in Replay-Nonce" },
		},
	}),
	AcmeController.newNonce,
);
app.post(
	"/:orgSlug/new-account",
	describeRoute({
		operationId: "createPublicAcmeAccount",
		summary: "ACME new account",
		description: "Flattened JWS (application/jose+json). External Account Binding is required.",
		tags: ["ACME"],
		security: [],
		requestBody: flattenedAcmeJwsRequestBody(),
		responses: {
			201: {
				description: "Account created",
				content: { "application/json": { schema: resolver(publicAcmeAccountResponseSchema) } },
			},
		},
	}),
	AcmeController.newAccount,
);
app.post(
	"/:orgSlug/new-order",
	describeRoute({
		operationId: "createPublicAcmeOrder",
		summary: "ACME new order",
		description: "Flattened JWS (application/jose+json) whose payload includes identifiers.",
		tags: ["ACME"],
		security: [],
		requestBody: flattenedAcmeJwsRequestBody(),
		responses: {
			201: {
				description: "Order created",
				content: { "application/json": { schema: resolver(publicAcmeOrderResponseSchema) } },
			},
		},
	}),
	AcmeController.newOrder,
);
app.post(
	"/:orgSlug/order/:orderId/finalize",
	describeRoute({
		operationId: "finalizePublicAcmeOrder",
		summary: "ACME finalize order",
		description: "Flattened JWS (application/jose+json) whose payload includes the CSR.",
		tags: ["ACME"],
		security: [],
		requestBody: flattenedAcmeJwsRequestBody(),
		responses: {
			200: {
				description: "Order finalized",
				content: { "application/json": { schema: resolver(publicAcmeOrderResponseSchema) } },
			},
		},
	}),
	AcmeController.finalize,
);
app.get(
	"/:orgSlug/order/:orderId/cert",
	describeRoute({
		operationId: "getPublicAcmeCertificate",
		summary: "ACME certificate",
		description: "PEM certificate chain for a valid order.",
		tags: ["ACME"],
		security: [],
		responses: {
			200: {
				description: "PEM certificate chain",
				content: { "application/pem-certificate-chain": { schema: { type: "string" } } },
			},
		},
	}),
	AcmeController.certificate,
);
app.post(
	"/:orgSlug/revoke-cert",
	describeRoute({
		operationId: "revokePublicAcmeCertificate",
		summary: "ACME revoke certificate",
		description: "Flattened JWS (application/jose+json) whose payload includes the certificate.",
		tags: ["ACME"],
		security: [],
		requestBody: flattenedAcmeJwsRequestBody(),
		responses: {
			200: { description: "Certificate revoked" },
		},
	}),
	AcmeController.revokeCert,
);

export { app as publicAcmeRouter };
