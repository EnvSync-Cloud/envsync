import { ForbiddenError } from "@/libs/errors";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { config } from "@/utils/env";

function trimSlash(url: string) {
	return url.replace(/\/$/, "");
}

/**
 * User invite accept URL.
 * Self-host: dashboard route `/accept-invite/:code` — a thin page that drives the
 * operator OIDC sign-in and the join call. Hosted: landing unified auth card.
 */
export function userInviteAcceptLink(inviteToken: string) {
	if (EditionPolicyService.isSelfhosted()) {
		return `${trimSlash(config.DASHBOARD_URL)}/accept-invite/${encodeURIComponent(inviteToken)}`;
	}
	const base = config.LANDING_PAGE_URL?.trim() || config.DASHBOARD_URL;
	return `${trimSlash(base)}/auth?invite_code=${encodeURIComponent(inviteToken)}`;
}

/**
 * Org invite accept URL (public signup — Hosted only).
 * Points at the landing unified auth card. Self-host has no marketing host,
 * so this refuses instead of emitting a link that would 301 to nothing.
 */
export function orgInviteAcceptLink(inviteCode: string) {
	if (!EditionPolicyService.isHosted()) {
		throw new ForbiddenError(
			"Organization invite links are only available on hosted EnvSync.",
			"ORG_INVITE_LINK_HOSTED_ONLY",
		);
	}
	const base = config.LANDING_PAGE_URL?.trim() || config.DASHBOARD_URL;
	return `${trimSlash(base)}/auth?invite_code=${encodeURIComponent(inviteCode)}`;
}
