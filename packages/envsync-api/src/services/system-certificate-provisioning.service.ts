import { BusinessRuleError } from "@/libs/errors";
import { CertificateService } from "@/services/certificate.service";
import { CertificateRoleMapper } from "@/services/certificate-role.mapper";
import { OrgService } from "@/services/org.service";
import { RoleService } from "@/services/role.service";
import {
	readPositiveSystemMemberCert,
	rememberPositiveSystemMemberCert,
} from "@/services/system-member-cert-cache";
import { UserService } from "@/services/user.service";

export class SystemCertificateProvisioningService {
	public static async ensureProvisionedForAuthenticatedUser(
		userId: string,
		orgId: string,
		roleId: string,
	) {
		// Happy path: a previous request already proved this org+user has a
		// system member cert with a stored key. Do not cache misses — a miss
		// must still provision. The cached value is the existence bit only.
		if (await readPositiveSystemMemberCert(orgId, userId)) {
			return undefined;
		}

		const existingCert = await CertificateService.getLatestActiveSystemMemberCert(orgId, userId);
		if (existingCert?.encrypted_key_pem) {
			await rememberPositiveSystemMemberCert(orgId, userId);
			return existingCert;
		}

		const [user, role, orgCA] = await Promise.all([
			UserService.getUser(userId),
			RoleService.getRole(roleId),
			CertificateService.getOrgCA(orgId),
		]);

		if (!orgCA) {
			if (!(role.is_master || role.is_admin)) {
				throw new BusinessRuleError(
					"Organization CA not initialized for this organization.",
					409,
					"ORG_CA_REQUIRED_FOR_SYSTEM_CERT",
				);
			}

			const org = await OrgService.getOrg(orgId);
			await CertificateService.initOrgCA(
				orgId,
				org.name,
				userId,
				"System-generated organization CA",
				{ issued_source: "auth_repair" },
			);
		}

		const issued = await CertificateService.issueMemberCert({
			org_id: orgId,
			target_user_id: user.id,
			target_email: user.email,
			issued_by_user_id: userId,
			envsync_pki_role: CertificateRoleMapper.toPkiRole(role),
			is_system_generated: true,
			persist_private_key: true,
			description: "System-generated member certificate",
			metadata: {
				role_id: role.id,
				role_name: role.name,
				issued_source: "auth_repair",
			},
		});
		if (issued.encrypted_key_pem) {
			await rememberPositiveSystemMemberCert(orgId, userId);
		}
		return issued;
	}
}
