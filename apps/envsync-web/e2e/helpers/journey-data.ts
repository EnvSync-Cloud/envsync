import { getUiHarnessConfig, uniqueSlug } from "./config";

/** Someone who doesn't have an account yet. */
export function newPerson(prefix: string, fullName: string) {
	const { testEmailDomain, testPassword } = getUiHarnessConfig();
	const slug = uniqueSlug(prefix);
	return { storageKey: slug, email: `${slug}@${testEmailDomain}`, password: testPassword, fullName: `${fullName} ${slug.slice(-8)}` };
}

export type Person = ReturnType<typeof newPerson>;
