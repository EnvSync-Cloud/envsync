import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { resolver, validator as zValidator } from "hono-openapi/zod";
import { z } from "zod";

import { AppError } from "@/libs/errors";
import { UserService } from "@/services/user.service";
import { OrganizationProvisioningService } from "@/services/organization-provisioning.service";
import {
	acquireSocialAuthLock,
	consumeSocialContinueToken,
	issueSocialContinueToken,
	readSocialContinueToken,
} from "@/helpers/social-continue";
import { issueSocialSelectionPin } from "@/helpers/social-selection";
import { exchangeAtriumSocialTicket } from "@/helpers/atrium-social";
import { errorResponseSchema } from "@/validators/common";

// Serializes concurrent /social/onboard calls for the same directory subject so
// two tabs cannot both pass the zero-membership check and insert duplicate orgs.
const SOCIAL_ONBOARD_LOCK_PREFIX = "social:onboard:lock:";
const SOCIAL_ONBOARD_LOCK_TTL_SECONDS = 30;

/**
 * Landing-card tail of the social sign-in.
 *
 * Flow:
 *  1. Landing posts the Atrium ticket to `POST /api/auth/social/continue`.
 *  2. This server calls Atrium's `/login/social/ticket/exchange` with the
 *     ticket (server-side, so the landing never touches that endpoint and
 *     never sees the single-use payload twice), then lists EnvSync
 *     memberships for the directory `user_id` carried on the ticket.
 *  3. The response tells the card which of four screens to render:
 *       - `error`: benign Atrium outcome or verification problem.
 *       - `onboard`: zero memberships. The card collects an organization
 *         name and `POST`s to `/api/auth/social/onboard` with the opaque
 *         `continue_token` this endpoint issued.
 *       - `login`: exactly one membership. Card calls `createWebLogin()`.
 *       - `choose`: multiple memberships. Card renders the list; on select,
 *         it `POST`s to `/api/auth/social/select`, which (after verifying
 *         ownership) consumes the continue token and stores `{sub, user_id}`
 *         under an opaque pin id. That id is returned in the JSON body for
 *         this tab only. The tab passes it on its own `createWebLogin`
 *         request. The server GETDELs the pin and binds the selection to the
 *         OAuth `state` it mints. A missing pin fails that request closed.
 *         `bindBrowserSession` resolves the selection from the state record,
 *         verifies the directory subject matches, and fails closed on
 *         tampering — no shared cookie, no fall-through to `users[0]`.
 *
 * The `continue_token` is AES-GCM encrypted `{auth_service_id, email, exp, jti}`
 * with a 10-minute TTL, keyed off `ATRIUM_WEB_CLIENT_SECRET`. Single-use is
 * enforced by Redis SETNX on the `jti` inside `consumeSocialContinueToken`.
 */

const continueRequestSchema = z.object({
	ticket: z.string().min(1).max(256),
});

const continueResponseSchema = z.object({
	status: z.enum(["error", "onboard", "login", "choose"]),
	provider: z.string().optional(),
	user_id: z.string().optional(),
	email: z.string().optional(),
	email_verified: z.boolean().optional(),
	given_name: z.string().optional(),
	family_name: z.string().optional(),
	error_code: z.string().optional(),
	memberships: z
		.array(
			z.object({
				user_id: z.string(),
				org_id: z.string(),
				org_name: z.string(),
				org_slug: z.string(),
				role_id: z.string(),
				role_name: z.string(),
				is_admin: z.boolean(),
				is_master: z.boolean(),
			}),
		)
		.optional(),
	continue_token: z.string().optional(),
});

const onboardRequestSchema = z.object({
	continue_token: z.string().min(1),
	organization_name: z.string().min(1).max(120),
	full_name: z.string().min(1).max(200),
});

const onboardResponseSchema = z.object({
	ready: z.literal(true),
	org_id: z.string(),
	user_id: z.string(),
});

const selectRequestSchema = z.object({
	continue_token: z.string().min(1),
	user_id: z.string().min(1),
});

const selectResponseSchema = z.object({
	ready: z.literal(true),
	pin: z.string(),
});

const app = new Hono();

app.post(
	"/social/continue",
	describeRoute({
		operationId: "continueSocialSignIn",
		summary: "Exchange an Atrium social ticket and resolve EnvSync memberships",
		description:
			"Server-side exchanges the Atrium ticket, returns the verified social profile alongside the directory subject's EnvSync memberships. Zero memberships yields an onboard token; one auto-signs-in; many triggers a chooser. Never mints a directory user.",
		tags: ["Authentication"],
		responses: {
			200: {
				description: "Continue payload for the landing card",
				content: { "application/json": { schema: resolver(continueResponseSchema) } },
			},
			400: {
				description: "Ticket missing or malformed",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			502: {
				description: "Atrium ticket exchange failed",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("json", continueRequestSchema),
	async (c) => {
		const { ticket } = await c.req.json<{ ticket: string }>();
		const profile = await exchangeAtriumSocialTicket(ticket);

		// Atrium carries benign outcomes on the ticket itself (e.g. email_in_use,
		// social_registration_disabled, email_missing). The landing card renders
		// an OTP or informational screen; no membership lookup happens for those.
		if (profile.error_code || !profile.email_verified || !profile.email || !profile.user_id) {
			return c.json({
				status: "error" as const,
				provider: profile.provider,
				email: profile.email,
				email_verified: profile.email_verified,
				given_name: profile.given_name,
				family_name: profile.family_name,
				error_code: profile.error_code || (profile.email_verified ? "missing_user" : "email_missing"),
			});
		}

		const memberships = await UserService.listMembershipSummariesByIdpId(profile.user_id, "");

		if (memberships.length === 0) {
			const continueToken = issueSocialContinueToken({
				auth_service_id: profile.user_id,
				email: profile.email,
			});
			return c.json({
				status: "onboard" as const,
				provider: profile.provider,
				user_id: profile.user_id,
				email: profile.email,
				email_verified: true,
				given_name: profile.given_name,
				family_name: profile.family_name,
				continue_token: continueToken,
			});
		}

		const items = memberships.map((m) => ({
			user_id: m.user_id,
			org_id: m.org_id,
			org_name: m.org_name,
			org_slug: m.org_slug,
			role_id: m.role_id,
			role_name: m.role_name,
			is_admin: m.is_admin,
			is_master: m.is_master,
		}));

		if (memberships.length === 1) {
			return c.json({
				status: "login" as const,
				provider: profile.provider,
				user_id: profile.user_id,
				email: profile.email,
				email_verified: true,
				memberships: items,
			});
		}

		// Many memberships. The chooser needs the continue_token so select can
		// bind the user's choice to the same social ticket exchange.
		const continueToken = issueSocialContinueToken({
			auth_service_id: profile.user_id,
			email: profile.email,
		});
		return c.json({
			status: "choose" as const,
			provider: profile.provider,
			user_id: profile.user_id,
			email: profile.email,
			email_verified: true,
			memberships: items,
			continue_token: continueToken,
		});
	},
);

app.post(
	"/social/onboard",
	describeRoute({
		operationId: "socialOnboardOrganization",
		summary: "Create the first organization for a verified social identity",
		description:
			"Called after `continue` returned `status=onboard`. Creates the organization, default roles, system CA, and admin membership for the Atrium directory subject carried by the continue token. Never inserts a second directory user.",
		tags: ["Authentication"],
		responses: {
			200: {
				description: "Organization provisioned",
				content: { "application/json": { schema: resolver(onboardResponseSchema) } },
			},
			401: {
				description: "Continue token missing, expired, or tampered",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			409: {
				description: "Another onboard is in progress or the subject already has a membership",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			503: {
				description: "Single-use / onboard-lock store is temporarily unavailable",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("json", onboardRequestSchema),
	async (c) => {
		const body = await c.req.json<{
			continue_token: string;
			organization_name: string;
			full_name: string;
		}>();
		const claims = await consumeSocialContinueToken(body.continue_token);
		if (!claims) {
			throw new AppError("Continue token is invalid or expired", 401, "SOCIAL_CONTINUE_INVALID");
		}

		// Serialize concurrent onboards for the same subject. Without this, two
		// tabs can both pass the zero-membership check below and the provisioning
		// saga will mint two organizations for one social identity.
		const releaseLock = await acquireSocialAuthLock(
			`${SOCIAL_ONBOARD_LOCK_PREFIX}${claims.auth_service_id}`,
			SOCIAL_ONBOARD_LOCK_TTL_SECONDS,
		);
		if (!releaseLock) {
			throw new AppError(
				"Another onboarding request is already in progress for this account.",
				409,
				"SOCIAL_ONBOARD_IN_PROGRESS",
			);
		}

		try {
			// Safety: the continue token only vouches for a subject that had zero
			// memberships at the time it was issued. If they already grew one in
			// between (e.g. a team invite accept) we refuse to mint a second org
			// for them from this path.
			const existing = await UserService.listMembershipSummariesByIdpId(
				claims.auth_service_id,
				"",
			);
			if (existing.length > 0) {
				throw new AppError(
					"This directory subject already has an organization",
					409,
					"SOCIAL_ONBOARD_ALREADY_MEMBER",
				);
			}

			const result = await OrganizationProvisioningService.createOrganizationForNewSocialIdentity({
				organizationName: body.organization_name,
				authServiceId: claims.auth_service_id,
				email: claims.email,
				fullName: body.full_name,
			});
			return c.json({ ready: true as const, org_id: result.org_id, user_id: result.user_id });
		} finally {
			await releaseLock();
		}
	},
);

app.post(
	"/social/select",
	describeRoute({
		operationId: "socialSelectTenant",
		summary: "Pin a chosen membership before the authorize hop",
		description:
			"Called when the landing card's chooser has more than one membership. Returns an opaque pin id for this tab. The tab sends that id on its own createWebLogin request. The server binds the choice to that request's OAuth state. A second tab has its own pin and cannot overwrite this one.",
		tags: ["Authentication"],
		responses: {
			200: {
				description: "Membership pinned",
				content: { "application/json": { schema: resolver(selectResponseSchema) } },
			},
			401: {
				description: "Continue token missing, expired, replayed, or tampered",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			403: {
				description: "Chosen membership is not owned by the continue token subject",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			503: {
				description: "Short-lived selection store is temporarily unavailable",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("json", selectRequestSchema),
	async (c) => {
		const body = await c.req.json<{ continue_token: string; user_id: string }>();

		// Validate the continue token *without* claiming its jti first. A wrong
		// `user_id` (or a probe) must not burn the single-use token, or the real
		// select on retry would return 401 `SOCIAL_CONTINUE_INVALID` even though
		// the token was never used. Ownership check happens before claim; claim
		// happens only once we are certain the request can succeed.
		const preview = readSocialContinueToken(body.continue_token);
		if (!preview) {
			throw new AppError("Continue token is invalid or expired", 401, "SOCIAL_CONTINUE_INVALID");
		}
		const memberships = await UserService.listMembershipSummariesByIdpId(preview.auth_service_id, "");
		const chosen = memberships.find((m) => m.user_id === body.user_id);
		if (!chosen) {
			throw new AppError(
				"Chosen membership does not belong to this directory subject",
				403,
				"SOCIAL_SELECT_NOT_MEMBER",
			);
		}

		// Ownership passed — now burn the jti. `consumeSocialContinueToken`
		// propagates a 503 when the single-use store is unreachable so the card
		// can distinguish "retry later" from "this ticket is spent".
		const claims = await consumeSocialContinueToken(body.continue_token);
		if (!claims) {
			throw new AppError("Continue token is invalid or expired", 401, "SOCIAL_CONTINUE_INVALID");
		}

		// Pin the selection server-side keyed by an opaque id. The id goes back
		// in this response so the tab that chose the organization can present
		// it on its own createWebLogin call. The membership id and the
		// directory subject stay on the server. A browser-wide cookie is not
		// used: two chooser tabs would overwrite one shared name.
		const pinId = await issueSocialSelectionPin({
			sub: claims.auth_service_id,
			user_id: chosen.user_id,
		});
		return c.json({ ready: true as const, pin: pinId });
	},
);

export default app;
