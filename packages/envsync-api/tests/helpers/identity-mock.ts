type RevokeHint = "access_token" | "refresh_token";

type RevokeClient = {
	clientId: string;
	clientSecret?: string;
};

type RevokeImpl = (token: string, hint?: RevokeHint, client?: RevokeClient) => Promise<void>;

let revokeDirectoryTokenImpl: RevokeImpl = async () => {};

export function setRevokeDirectoryTokenForTests(impl: RevokeImpl) {
	revokeDirectoryTokenImpl = impl;
}

export function resetRevokeDirectoryTokenForTests() {
	revokeDirectoryTokenImpl = async () => {};
}

export async function mockRevokeDirectoryToken(
	token: string,
	hint?: RevokeHint,
	client?: RevokeClient,
) {
	return revokeDirectoryTokenImpl(token, hint, client);
}
