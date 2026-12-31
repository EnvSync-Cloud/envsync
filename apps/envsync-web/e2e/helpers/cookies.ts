// The harness makes its own requests with `fetch`. Playwright's client can't read an answer that sets
// a cookie when it runs in Bun 1.3, where `ui-login` does.

export type HttpCookie = { name: string; value: string };

/** The cookies an answer sets, without the ones it only clears. */
export function newCookies(response: Response): HttpCookie[] {
	const cookies = new Map<string, string>();
	for (const line of response.headers.getSetCookie()) {
		const [pair = ""] = line.split(";");
		const at = pair.indexOf("=");
		const value = pair.slice(at + 1).trim();
		if (at > 0 && value) cookies.set(pair.slice(0, at).trim(), value);
	}
	return [...cookies].map(([name, value]) => ({ name, value }));
}

export const cookieHeader = (cookies: HttpCookie[]) =>
	cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
