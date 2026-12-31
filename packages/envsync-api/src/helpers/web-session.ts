import type { Context } from "hono";

import { confirmationThumbprint } from "@/helpers/dpop";
import type { IdentityTokenSet } from "@/helpers/identity";
import { verifyJWTToken } from "@/helpers/jwt";
import {
	setActiveMembershipCookie,
	setWebAuthCookies,
} from "@/helpers/web-auth";
import type { SocialSelectionClaims } from "@/helpers/social-selection";
import { AppError } from "@/libs/errors";
import { SessionDeviceService } from "@/services/session-device.service";
import { UserService } from "@/services/user.service";
import { config } from "@/utils/env";

export interface BindBrowserSessionOptions {
	/**
	 * Server-side selection pin resolved from the authorize `state` by the
	 * caller. When present, the exchange MUST land in the named membership and
	 * MUST verify it belongs to the directory subject on the just-issued token.
	 * Any mismatch fails the exchange closed instead of silently defaulting to
	 * the `last_login` winner of `users[0]`.
	 */
	selection?: SocialSelectionClaims;
}

export async function bindBrowserSession(
	c: Context,
	tokenData: IdentityTokenSet,
	proofJkt: string,
	label: string,
	options?: BindBrowserSessionOptions,
) {
	const verified = await verifyJWTToken(tokenData.access_token);
	const payload = verified as Record<string, unknown>;
	const jkt = confirmationThumbprint(payload);
	const directoryUserId = typeof verified.sub === "string" ? verified.sub : "";
	if (!jkt || jkt !== proofJkt || !directoryUserId) {
		throw new AppError(
			"Session is not bound to a device key. Sign in again.",
			401,
			"DPOP_REQUIRED",
		);
	}

	// A selection record is present iff this authorize state was minted from a
	// redeemed social pin. Enforce subject match first so a pin captured
	// against another user's state cannot attach to this exchange, then use
	// the pinned row itself. Do not call `resolveActiveMembershipByIdpId`:
	// that helper falls through to the `last_login` winner when the requested
	// id is gone, which is correct for a stale session cookie and wrong here.
	let user: { id: string };
	if (options?.selection) {
		if (options.selection.sub !== directoryUserId) {
			throw new AppError(
				"Social selection does not match the signed-in subject.",
				401,
				"SOCIAL_SELECTION_MISMATCH",
			);
		}
		const memberships = await UserService.listUsersByIdpId(directoryUserId);
		const owned = memberships.find((m) => m.id === options.selection!.user_id);
		if (!owned) {
			throw new AppError(
				"Selected organization is no longer available for this account.",
				401,
				"SOCIAL_SELECTION_INVALID",
			);
		}
		user = owned;
	} else {
		user = await UserService.resolveActiveMembershipByIdpId(directoryUserId);
	}
	await SessionDeviceService.touch({
		directoryUserId,
		userId: user.id,
		clientId: config.ATRIUM_WEB_CLIENT_ID,
		jkt,
		label,
	});
	await UserService.touchLastLogin(user.id);
	setActiveMembershipCookie(c, user.id);
	setWebAuthCookies(c, tokenData, { includeAccessToken: false });

	return {
		access_token: tokenData.access_token,
		expires_in: tokenData.expires_in,
		token_type: tokenData.token_type || "DPoP",
	};
}
