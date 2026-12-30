import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { describeRoute } from "hono-openapi";
import { resolver } from "hono-openapi/zod";
import { z } from "zod";

import { verifyJWTToken } from "@/helpers/jwt";
import { AppError } from "@/libs/errors";
import { UserService } from "@/services/user.service";
import { errorResponseSchema } from "@/validators/common";

/**
 * Tenant resolver.
 *
 * The core authMiddleware refuses a token whose directory subject has zero
 * EnvSync memberships (throws MissingDirectoryMembershipError → 401). The
 * unified landing auth card needs a way to see that state so it can send a
 * tenantless but identity-verified user on to the organization-create step
 * rather than to a dashboard page they cannot read. This route validates the
 * presented token's signature and `sub` claim only — it does NOT require an
 * EnvSync membership to exist, and it does not insert one.
 *
 * Contract:
 *   - 0 memberships  → 200 with { items: [] }
 *   - 1 membership   → 200 with { items: [ ... ], auto_select: true }
 *   - many           → 200 with cursor-paginated items (default 20, max 50)
 */

const TENANT_PAGE_DEFAULT = 20;
const TENANT_PAGE_MAX = 50;

const tenantItemSchema = z.object({
  user_id: z.string(),
  org_id: z.string(),
  org_name: z.string(),
  org_slug: z.string(),
  role_id: z.string(),
  role_name: z.string(),
  is_admin: z.boolean(),
  is_master: z.boolean(),
});

const tenantsResponseSchema = z.object({
  items: z.array(tenantItemSchema),
  auto_select: z.boolean(),
  next_cursor: z.string().nullable(),
});

const app = new Hono();

function stripScheme(raw: string | undefined | null): string {
  return (raw ?? "").replace(/^(?:Bearer|DPoP)\s+/i, "").trim();
}

function parseLimit(raw: string | undefined): number {
  if (!raw) return TENANT_PAGE_DEFAULT;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return TENANT_PAGE_DEFAULT;
  return Math.min(parsed, TENANT_PAGE_MAX);
}

app.get(
  "/tenants",
  describeRoute({
    operationId: "listTenants",
    summary: "List EnvSync memberships for the signed-in directory subject",
    description:
      "Returns the current directory subject's EnvSync memberships. Zero memberships returns an empty list — the caller must decide between an organization-create step and signing the subject out. Never inserts a membership.",
    tags: ["Authentication"],
    responses: {
      200: {
        description: "Memberships for the directory subject",
        content: {
          "application/json": {
            schema: resolver(tenantsResponseSchema),
          },
        },
      },
      401: {
        description: "Missing or invalid token",
        content: {
          "application/json": { schema: resolver(errorResponseSchema) },
        },
      },
    },
  }),
  async (c) => {
    const headerToken = stripScheme(c.req.header("Authorization"));
    const cookieToken = stripScheme(getCookie(c, "access_token"));
    const token = headerToken || cookieToken;
    if (!token) {
      throw new AppError("No token provided", 401, "AUTH_MISSING");
    }

    let payload: Record<string, unknown>;
    try {
      payload = (await verifyJWTToken(token)) as Record<string, unknown>;
    } catch (error) {
      throw new AppError(
        error instanceof Error ? error.message : "Token could not be verified",
        401,
        "AUTH_INVALID",
      );
    }

    const subject = String(payload.sub ?? "").trim();
    if (!subject) {
      throw new AppError("Token subject is missing", 401, "AUTH_INVALID");
    }

    const limit = parseLimit(c.req.query("limit"));
    const cursor = c.req.query("cursor")?.trim() || null;

    const memberships = await UserService.listMembershipSummariesByIdpId(subject, "");

    let startIndex = 0;
    if (cursor) {
      const cursorIndex = memberships.findIndex((m) => m.user_id === cursor);
      startIndex = cursorIndex >= 0 ? cursorIndex + 1 : 0;
    }
    const slice = memberships.slice(startIndex, startIndex + limit);
    const nextCursor =
      startIndex + slice.length < memberships.length
        ? (slice[slice.length - 1]?.user_id ?? null)
        : null;

    return c.json({
      items: slice.map((m) => ({
        user_id: m.user_id,
        org_id: m.org_id,
        org_name: m.org_name,
        org_slug: m.org_slug,
        role_id: m.role_id,
        role_name: m.role_name,
        is_admin: m.is_admin,
        is_master: m.is_master,
      })),
      auto_select: memberships.length === 1 && startIndex === 0,
      next_cursor: nextCursor,
    });
  },
);

export default app;
