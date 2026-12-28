import { enterpriseRouter } from "./router";
import { describeRoute } from "hono-openapi";
import { resolver, validator as zValidator } from "hono-openapi/zod";

import { authMiddleware } from "envsync-api/ports/middlewares";
import { enterpriseGuard } from "envsync-api/ports/middlewares";
import { requirePermission } from "envsync-api/ports/middlewares";
import { errorResponseSchema } from "envsync-api/ports/validators-common";

import { AcmeController } from "../controllers/acme.controller";
import {
	acmeCertificateListResponseSchema,
	acmeEabCreatedResponseSchema,
	acmeEabListResponseSchema,
	revokeAcmeCertificateParamSchema,
	revokeAcmeCertificateRequestSchema,
	revokeAcmeCertificateResponseSchema,
} from "../validators/acme.validator";

const app = enterpriseRouter();

app.use(authMiddleware());
app.use(enterpriseGuard("management"));

app.post(
	"/eab",
	requirePermission("can_manage_certificates", "org"),
	describeRoute({
		operationId: "createAcmeEab",
		summary: "Create ACME External Account Binding credentials",
		tags: ["ACME"],
		responses: {
			201: {
				description: "EAB created",
				content: { "application/json": { schema: resolver(acmeEabCreatedResponseSchema) } },
			},
			403: {
				description: "Forbidden",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	AcmeController.createEab,
);

app.get(
	"/eab",
	requirePermission("can_view", "org"),
	describeRoute({
		operationId: "listAcmeEab",
		summary: "List ACME EAB key ids",
		tags: ["ACME"],
		responses: {
			200: {
				description: "EAB keys",
				content: { "application/json": { schema: resolver(acmeEabListResponseSchema) } },
			},
		},
	}),
	AcmeController.listEab,
);

app.get(
	"/certificates",
	requirePermission("can_view", "org"),
	describeRoute({
		operationId: "listAcmeCertificates",
		summary: "List issued Internal ACME certificates",
		tags: ["ACME"],
		responses: {
			200: {
				description: "Issued ACME certificates",
				content: { "application/json": { schema: resolver(acmeCertificateListResponseSchema) } },
			},
		},
	}),
	AcmeController.listCertificates,
);

app.post(
	"/certificates/:id/revoke",
	requirePermission("can_manage_certificates", "org"),
	describeRoute({
		operationId: "revokeAcmeCertificate",
		summary: "Revoke an Internal ACME certificate",
		tags: ["ACME"],
		responses: {
			200: {
				description: "Certificate revoked",
				content: { "application/json": { schema: resolver(revokeAcmeCertificateResponseSchema) } },
			},
			400: {
				description: "Already revoked",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			404: {
				description: "Certificate not found",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("param", revokeAcmeCertificateParamSchema),
	zValidator("json", revokeAcmeCertificateRequestSchema),
	AcmeController.operatorRevoke,
);

export default app;
