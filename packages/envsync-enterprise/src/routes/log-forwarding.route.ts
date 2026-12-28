import { enterpriseRouter } from "./router";
import { describeRoute } from "hono-openapi";
import { resolver, validator as zValidator } from "hono-openapi/zod";

import { LogForwardingController } from "../controllers/log-forwarding.controller";
import { enterpriseGuard } from "envsync-api/ports/middlewares";
import { orgFeatureGuard } from "envsync-api/ports/middlewares";
import { requirePermission } from "envsync-api/ports/middlewares";
import {
    createLogForwardingRequestSchema,
    logForwardingResponseSchema,
    logForwardingsResponseSchema,
    logForwardingTestResponseSchema,
    updateLogForwardingRequestSchema,
} from "../validators/log-forwarding.validator";
import { errorResponseSchema } from "envsync-api/ports/validators-common";
import { authMiddleware } from "envsync-api/ports/middlewares";
import { cliMiddleware } from "envsync-api/ports/middlewares";

const app = enterpriseRouter();

app.use(authMiddleware());
app.use(cliMiddleware());
app.use(enterpriseGuard("log_forwarding"));
app.use(orgFeatureGuard("log_forwarding"));

app.post(
    "/",
    describeRoute({
        operationId: "createLogForwardingConfig",
        summary: "Create Log Forwarding Config",
        description: "Create a new log forwarding configuration for the organization",
        tags: ["Log Forwarding"],
        responses: {
            201: {
                description: "Log forwarding config created successfully",
                content: {
                    "application/json": {
                        schema: resolver(logForwardingResponseSchema),
                    },
                },
            },
            500: {
                description: "Internal server error",
                content: {
                    "application/json": {
                        schema: resolver(errorResponseSchema),
                    },
                },
            },
        },
    }),
    zValidator("json", createLogForwardingRequestSchema),
    requirePermission("can_manage_org_settings", "org"),
    LogForwardingController.createConfig,
);

app.get(
    "/",
    describeRoute({
        operationId: "getLogForwardingConfigs",
        summary: "Get All Log Forwarding Configs",
        description: "Retrieve all log forwarding configurations for the organization",
        tags: ["Log Forwarding"],
        responses: {
            200: {
                description: "Log forwarding configs retrieved successfully",
                content: {
                    "application/json": {
                        schema: resolver(logForwardingsResponseSchema),
                    },
                },
            },
            500: {
                description: "Internal server error",
                content: {
                    "application/json": {
                        schema: resolver(errorResponseSchema),
                    },
                },
            },
        },
    }),
    requirePermission("can_view", "org"),
    LogForwardingController.getConfigs,
);

app.get(
    "/:id",
    describeRoute({
        operationId: "getLogForwardingConfig",
        summary: "Get Log Forwarding Config",
        description: "Retrieve a specific log forwarding configuration",
        tags: ["Log Forwarding"],
        responses: {
            200: {
                description: "Log forwarding config retrieved successfully",
                content: {
                    "application/json": {
                        schema: resolver(logForwardingResponseSchema),
                    },
                },
            },
            404: {
                description: "Config not found",
                content: {
                    "application/json": {
                        schema: resolver(errorResponseSchema),
                    },
                },
            },
            500: {
                description: "Internal server error",
                content: {
                    "application/json": {
                        schema: resolver(errorResponseSchema),
                    },
                },
            },
        },
    }),
    requirePermission("can_view", "org"),
    LogForwardingController.getConfig,
);

app.patch(
    "/:id",
    describeRoute({
        operationId: "updateLogForwardingConfig",
        summary: "Update Log Forwarding Config",
        description: "Change a destination name or enabled flag after create. Credentials stay write-only.",
        tags: ["Log Forwarding"],
        responses: {
            200: {
                description: "Log forwarding config updated successfully",
                content: {
                    "application/json": {
                        schema: resolver(logForwardingResponseSchema),
                    },
                },
            },
            500: {
                description: "Internal server error",
                content: {
                    "application/json": {
                        schema: resolver(errorResponseSchema),
                    },
                },
            },
        },
    }),
    zValidator("json", updateLogForwardingRequestSchema),
    requirePermission("can_manage_org_settings", "org"),
    LogForwardingController.updateConfig,
);

app.post(
    "/:id/test",
    describeRoute({
        operationId: "testLogForwardingConfig",
        summary: "Send a test log-forwarding event",
        description:
            "Send one harmless test event to this destination. Stored credentials are never returned.",
        tags: ["Log Forwarding"],
        responses: {
            200: {
                description: "Test event accepted by the destination",
                content: {
                    "application/json": {
                        schema: resolver(logForwardingTestResponseSchema),
                    },
                },
            },
            502: {
                description: "Destination rejected the test event",
                content: {
                    "application/json": {
                        schema: resolver(logForwardingTestResponseSchema),
                    },
                },
            },
            500: {
                description: "Internal server error",
                content: {
                    "application/json": {
                        schema: resolver(errorResponseSchema),
                    },
                },
            },
        },
    }),
    requirePermission("can_manage_org_settings", "org"),
    LogForwardingController.testSend,
);

app.delete(
    "/:id",
    describeRoute({
        operationId: "deleteLogForwardingConfig",
        summary: "Delete Log Forwarding Config",
        description: "Delete a log forwarding configuration",
        tags: ["Log Forwarding"],
        responses: {
            200: {
                description: "Log forwarding config deleted successfully",
                content: {
                    "application/json": {
                        schema: resolver(errorResponseSchema),
                    },
                },
            },
            500: {
                description: "Internal server error",
                content: {
                    "application/json": {
                        schema: resolver(errorResponseSchema),
                    },
                },
            },
        },
    }),
    requirePermission("can_manage_org_settings", "org"),
    LogForwardingController.deleteConfig,
);

export default app;
