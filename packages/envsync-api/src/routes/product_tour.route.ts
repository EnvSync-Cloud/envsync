import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { resolver, validator as zValidator } from "hono-openapi/zod";

import { authMiddleware } from "@/middlewares/auth.middleware";
import { ProductTourController } from "@/controllers/product_tour.controller";
import {
	productTourEventRequestSchema,
	productTourStateSchema,
} from "@/validators/product_tour.validator";
import { errorResponseSchema } from "@/validators/common";

const app = new Hono();

app.use(authMiddleware());

app.get(
	"/",
	describeRoute({
		operationId: "getProductTourState",
		summary: "Get the current user's product tour state",
		description:
			"Whether the product tour is enabled by its feature flag, the per-user tour state stored server-side, and the tour steps the organization can see.",
		tags: ["Users"],
		responses: {
			200: {
				description: "Product tour state",
				content: { "application/json": { schema: resolver(productTourStateSchema) } },
			},
			401: {
				description: "Unauthorized",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	ProductTourController.getState,
);

app.post(
	"/event",
	describeRoute({
		operationId: "recordProductTourEvent",
		summary: "Record a product tour event for the current user",
		description:
			"Persists skip, finish and dismiss per user on the server. Terminal states are kept, so replaying the tour never auto-starts it again.",
		tags: ["Users"],
		responses: {
			200: {
				description: "Product tour state after the event",
				content: { "application/json": { schema: resolver(productTourStateSchema) } },
			},
			400: {
				description: "Invalid event",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
			401: {
				description: "Unauthorized",
				content: { "application/json": { schema: resolver(errorResponseSchema) } },
			},
		},
	}),
	zValidator("json", productTourEventRequestSchema),
	ProductTourController.recordEvent,
);

export default app;
