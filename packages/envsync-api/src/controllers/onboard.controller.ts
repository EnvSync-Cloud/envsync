import type { Context } from "hono";

import { OnboardService } from "@/services/onboard.service";

function noStore(c: Context) {
	c.header("Cache-Control", "no-store");
}

export class OnboardController {
	public static readonly createSession = async (c: Context) => {
		const body = (await c.req.json().catch(() => ({}))) as {
			email?: string;
			device_label?: string;
		};
		const result = await OnboardService.createSession(c, {
			email: body.email,
			device_label: body.device_label,
		});
		noStore(c);
		return c.json(result, 201);
	};

	public static readonly poll = async (c: Context) => {
		const result = await OnboardService.poll(c, c.req.param("id"));
		noStore(c);
		return c.json(result, 200);
	};

	public static readonly status = async (c: Context) => {
		const result = await OnboardService.status(c, c.req.param("id"));
		noStore(c);
		return c.json(result, 200);
	};

	public static readonly bindBrowser = async (c: Context) => {
		const result = await OnboardService.bindBrowser(c, c.req.param("id"));
		noStore(c);
		return c.json(result, 200);
	};

	public static readonly submitEmail = async (c: Context) => {
		const { email } = await c.req.json();
		const result = await OnboardService.submitEmail(c, c.req.param("id"), email);
		noStore(c);
		return c.json(result, 200);
	};

	public static readonly verifyOtp = async (c: Context) => {
		const { code } = await c.req.json();
		const result = await OnboardService.verifyOtp(c, c.req.param("id"), code);
		noStore(c);
		return c.json(result, 200);
	};

	public static readonly createOrg = async (c: Context) => {
		const body = await c.req.json();
		const result = await OnboardService.createOrg(c, c.req.param("id"), body);
		noStore(c);
		return c.json(result, 200);
	};

	public static readonly createWebSession = async (c: Context) => {
		const body = (await c.req.json().catch(() => ({}))) as { device_label?: unknown };
		const result = await OnboardService.createWebSession(c, c.req.param("id"), body);
		noStore(c);
		return c.json(result, 200);
	};

	public static readonly markCliReady = async (c: Context) => {
		const result = await OnboardService.markCliReady(c, c.req.param("id"));
		noStore(c);
		return c.json(result, 200);
	};

	public static readonly deny = async (c: Context) => {
		const result = await OnboardService.deny(c, c.req.param("id"));
		noStore(c);
		return c.json(result, 200);
	};
}
