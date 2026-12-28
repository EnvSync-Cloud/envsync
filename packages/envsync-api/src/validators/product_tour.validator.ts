import z from "zod";
import "zod-openapi/extend";

export const productTourStatusSchema = z
	.enum(["none", "started", "completed", "skipped", "dismissed"])
	.openapi({ ref: "ProductTourStatus" });

export const productTourStepSchema = z
	.object({
		id: z.string().openapi({ example: "projects" }),
		available: z.boolean().openapi({ example: true }),
	})
	.openapi({ ref: "ProductTourStep" });

export const productTourStateSchema = z
	.object({
		enabled: z.boolean().openapi({ example: true }),
		status: productTourStatusSchema,
		started_at: z.string().nullable().openapi({ example: "2026-12-14T10:00:00.000Z" }),
		completed_at: z.string().nullable().openapi({ example: null }),
		skipped_at: z.string().nullable().openapi({ example: null }),
		dismissed_at: z.string().nullable().openapi({ example: null }),
		updated_at: z.string().nullable().openapi({ example: "2026-12-14T10:05:00.000Z" }),
		auto_start: z.boolean().openapi({ example: true }),
		steps: z.array(productTourStepSchema),
	})
	.openapi({ ref: "ProductTourState" });

export const productTourEventRequestSchema = z
	.object({
		event: z.enum(["started", "completed", "skipped", "dismissed"]).openapi({ example: "started" }),
	})
	.openapi({ ref: "ProductTourEventRequest" });

export const productTourMessageResponseSchema = z
	.object({ message: z.string() })
	.openapi({ ref: "ProductTourMessageResponse" });
