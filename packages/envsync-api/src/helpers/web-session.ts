import type { Context } from "hono";

import { confirmationThumbprint } from "@/helpers/dpop";
import type { IdentityTokenSet } from "@/helpers/identity";
import { verifyJWTToken } from "@/helpers/jwt";
import {
	clearSocialSelectionCookie,
	readSocialSelectionCookie,
	setActiveMembershipCookie,
	setWebAuthCookies,
} from "@/helpers/web-auth";
import { AppError } from "@/libs/errors";
import { SessionDeviceService } from "@/services/session-device.service";
import { UserService } from "@/services/user.service";
import { config } from "@/utils/env";

export async function bindBrowserSession(
	c: Context,
	tokenData: IdentityTokenSet,
	proofJkt: string,
	label: string,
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

	// `envsync_social_selection` is set by POST /api/auth/social/select. Pinning
	// the user's choice here, instead of mutating `last_login` server-side, lets
	// two concurrent tabs each enter the membership *they* chose rather than
	// racing a shared sort key. resolveActiveMembershipByIdpId verifies the id
	// still belongs to this directory subject before honoring it.
	const selectedMembershipId = readSocialSelectionCookie(c)?.trim() || undefined;
	const user = await UserService.resolveActiveMembershipByIdpId(
		directoryUserId,
		selectedMembershipId,
	);
	clearSocialSelectionCookie(c);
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
