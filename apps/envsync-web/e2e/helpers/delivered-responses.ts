import type { CDPSession, Page } from "playwright";

export type DeliveredBody = { url: string; body: string };
export type DeliveredRedirect = { url: string; location: string };

type Delivered = { bodies: DeliveredBody[]; redirects: DeliveredRedirect[] };

type ErrorReason =
	| "Failed"
	| "Aborted"
	| "TimedOut"
	| "AccessDenied"
	| "ConnectionClosed"
	| "ConnectionReset"
	| "ConnectionRefused"
	| "ConnectionAborted"
	| "ConnectionFailed"
	| "NameNotResolved"
	| "InternetDisconnected"
	| "AddressUnreachable"
	| "BlockedByClient"
	| "BlockedByResponse";

type PausedResponse = {
	requestId: string;
	request: { url: string };
	responseStatusCode?: number;
	responseErrorReason?: ErrorReason;
	responseHeaders?: { name: string; value: string }[];
};

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

/**
 * Pauses document, fetch, and XHR responses after the headers arrive, reads the
 * body from CDP, then continues the original response with no changes.
 *
 * `route.fetch` is the wrong tool on Playwright 1.59. It sends a second request
 * from Node, follows redirects there, and throws while parsing Set-Cookie when
 * Node reports the response URL as a path. The browser then never sees the
 * redirect, so cookies, CORS, and the DPoP exchange are not the ones under test.
 */
export async function captureDeliveredResponses(page: Page) {
	const session = await page.context().newCDPSession(page);
	const bodies: DeliveredBody[] = [];
	const redirects: DeliveredRedirect[] = [];
	const tasks: Promise<void>[] = [];
	const failures: Error[] = [];

	const onPaused = (event: PausedResponse) => {
		tasks.push(readPaused(session, event, bodies, redirects));
	};
	session.on("Fetch.requestPaused", onPaused);
	await session.send("Fetch.enable", {
		patterns: [
			{ resourceType: "Document", requestStage: "Response" },
			{ resourceType: "Fetch", requestStage: "Response" },
			{ resourceType: "XHR", requestStage: "Response" },
		],
	});

	const drain = async () => {
		while (tasks.length > 0) {
			const batch = tasks.splice(0, tasks.length);
			const settled = await Promise.allSettled(batch);
			for (const result of settled) {
				if (result.status === "fulfilled") continue;
				failures.push(result.reason instanceof Error ? result.reason : new Error(String(result.reason)));
			}
		}
	};

	let closing: Promise<Delivered> | undefined;
	const stop = () => {
		closing ??= (async () => {
			// Disable only after every paused body has been read. Fetch.disable
			// while getResponseBody is still running drops the body.
			await drain();
			await session.send("Fetch.disable");
			await drain();
			session.off("Fetch.requestPaused", onPaused);
			await session.detach();
			if (failures.length === 1) throw failures[0];
			if (failures.length > 1) throw new Error(failures.map((failure) => failure.message).join("\n"));
			return { bodies, redirects };
		})();
		return closing;
	};

	return { stop };
}

async function readPaused(
	session: CDPSession,
	event: PausedResponse,
	bodies: DeliveredBody[],
	redirects: DeliveredRedirect[],
) {
	const url = event.request.url;
	const reason = event.responseErrorReason;
	if (reason) {
		await release(url, () => session.send("Fetch.failRequest", { requestId: event.requestId, errorReason: reason }));
		return;
	}

	const status = event.responseStatusCode;
	if (status === undefined) {
		await release(url, () => session.send("Fetch.continueRequest", { requestId: event.requestId }));
		throw new Error(`Could not read a response (${url}): no status was delivered`);
	}

	// CDP does not keep a redirect body. The browser follows Location, and that
	// next response is paused on its own. The location is the part that has to be checked.
	if (REDIRECT_STATUS.has(status)) {
		const location = (event.responseHeaders ?? [])
			.filter((header) => header.name.toLowerCase() === "location")
			.map((header) => header.value)
			.join(" ");
		redirects.push({ url, location });
		await release(url, () => session.send("Fetch.continueResponse", { requestId: event.requestId }));
		return;
	}

	let body: string | undefined;
	let readError: Error | undefined;
	try {
		const result = await session.send("Fetch.getResponseBody", { requestId: event.requestId });
		body = decodeBody(result.body, result.base64Encoded);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		readError = new Error(`Could not read a response (${url}): ${message}`, { cause: error });
	}

	await release(url, () => session.send("Fetch.continueResponse", { requestId: event.requestId }), readError);
	if (readError) throw readError;
	if (body === undefined) throw new Error(`Could not read a response (${url}): no body was returned`);
	bodies.push({ url, body });
}

async function release(url: string, send: () => Promise<unknown>, readError?: Error) {
	try {
		await send();
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (readError) {
			throw new Error(`${readError.message} Releasing it failed: ${message}`, { cause: readError });
		}
		throw new Error(`Could not release a response (${url}): ${message}`, { cause: error });
	}
}

/** CDP returns binary bodies as base64. ASCII inside them has to survive the decode. */
function decodeBody(body: string, base64Encoded: boolean) {
	if (!base64Encoded) return body;
	const binary = atob(body);
	const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
	return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}
