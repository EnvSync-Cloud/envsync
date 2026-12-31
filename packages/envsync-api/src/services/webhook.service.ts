import { v4 as uuidv4 } from "uuid";
import { metadataOnlyAuditMessage } from "envsync-analytics";

import { cacheAside, invalidateCache } from "@/helpers/cache";
import { CacheKeys, CacheTTL } from "@/helpers/cache-keys";
import { DB } from "@/libs/db";
import { orNotFound } from "@/libs/errors";
import { WebhookHandler } from "@/libs/webhooks";
import { config } from "@/utils/env";
import { JsonValue } from "@/libs/db";
import infoLogs, { LogTypes } from "@/libs/logger";
import { PlanLimitService } from "@/services/plan_limit.service";

export type WebhookType = "DISCORD" | "SLACK" | "CUSTOM"
    | "GITHUB_ACTIONS" | "GITLAB_PIPELINE" | "AWS_CODEPIPELINE"
    | "GCP_CLOUD_BUILD" | "CIRCLECI" | "TRAVIS_CI" | "JENKINS";

const urlSetMap = {
    apps: config.DASHBOARD_URL + "/projects",
    org: config.DASHBOARD_URL + "/settings/organization",
    users: config.DASHBOARD_URL + "/settings/users",
    roles: config.DASHBOARD_URL + "/settings/roles",
    audit: config.DASHBOARD_URL + "/activity",
    env: (appId: string) => `${config.DASHBOARD_URL}/projects/${appId}`,
    secret: (appId: string) => `${config.DASHBOARD_URL}/projects/${appId}/secrets`,
    env_manage: (appId: string) => `${config.DASHBOARD_URL}/projects/${appId}/environments`,
    api_keys: config.DASHBOARD_URL + "/settings/api-keys",
    certificates: config.DASHBOARD_URL + "/settings/certificates",
    base: config.DASHBOARD_URL,
};

export function auditWebhookBody(input: {
    event_type: AuditActions;
    org_id: string;
    user_id: string;
    app_id?: string;
    message: string;
    org_name: string;
    app_name?: string;
    user_name: string;
    webhook_name: string;
    linked_to_entity: "org" | "app";
    timestamp: string;
    url_for_entity_in_question: string;
}) {
    const data = {
        event_type: input.event_type,
        org_id: input.org_id,
        user_id: input.user_id,
        app_id: input.app_id,
        message: metadataOnlyAuditMessage(input.message),
    };
    return {
        event_type: input.event_type,
        org_name: input.org_name,
        app_name: input.app_name ?? "",
        user_name: input.user_name,
        webhook_name: input.webhook_name,
        linked_to_entity: input.linked_to_entity,
        timestamp: input.timestamp,
        url_for_entity_in_question: input.url_for_entity_in_question,
        data,
    };
}

const DEFAULT_WEBHOOK_FANOUT = 4;
const DEFAULT_WEBHOOK_TIMEOUT_MS = 12_000;

function readPositiveInt(value: string | undefined, fallback: number): number {
    if (value == null || value.trim() === "") return fallback;
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed <= 0) return fallback;
    return parsed;
}

/** Process-wide cap so customer URLs cannot occupy every API database connection. */
export function webhookFanoutConcurrency(): number {
    return readPositiveInt(process.env.WEBHOOK_FANOUT_CONCURRENCY, DEFAULT_WEBHOOK_FANOUT);
}

export function webhookDeliveryTimeoutMs(): number {
    return readPositiveInt(process.env.WEBHOOK_DELIVERY_TIMEOUT_MS, DEFAULT_WEBHOOK_TIMEOUT_MS);
}

function createSlotLimiter(concurrency: number) {
    let active = 0;
    const queue: Array<() => void> = [];
    const pump = () => {
        while (active < concurrency && queue.length > 0) {
            active += 1;
            const run = queue.shift();
            run?.();
        }
    };
    return function limit<T>(task: () => Promise<T>): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            queue.push(() => {
                task().then(resolve, reject).finally(() => {
                    active -= 1;
                    pump();
                });
            });
            pump();
        });
    };
}

let webhookSlotLimiter: { size: number; limit: ReturnType<typeof createSlotLimiter> } | null = null;

function webhookSlots() {
    const size = webhookFanoutConcurrency();
    if (!webhookSlotLimiter || webhookSlotLimiter.size !== size) {
        webhookSlotLimiter = { size, limit: createSlotLimiter(size) };
    }
    return webhookSlotLimiter.limit;
}

function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            reject(new Error(`webhook delivery timed out after ${timeoutMs}ms`));
        }, timeoutMs);
    });
    return Promise.race([work, timeout]).finally(() => {
        if (timer) clearTimeout(timer);
    });
}

function deliverCustomerWebhook(
    url: string,
    body: Parameters<typeof WebhookHandler.triggerWebhook>[1],
    webhookType: Parameters<typeof WebhookHandler.triggerWebhook>[2],
): Promise<void> {
    return withTimeout(WebhookHandler.triggerWebhook(url, body, webhookType), webhookDeliveryTimeoutMs());
}

async function mapWithConcurrency<T>(items: readonly T[], task: (item: T) => Promise<void>): Promise<void> {
    const limit = webhookSlots();
    await Promise.all(items.map(item => limit(() => task(item))));
}

export class WebhookService {
    public static createWebhook = async ({
        event_types,
        linked_to = "org",
        name,
        org_id,
        user_id,
        url,
        webhook_type,
        app_id
    }: {
        name: string,
        org_id: string,
        user_id: string,
        url: string,
        event_types: AuditActions[],
        webhook_type: WebhookType,
        app_id?: string,
        linked_to: "org" | "app"
    }): Promise<string> => {
        const id = uuidv4();
        const db = await DB.getInstance();
        await PlanLimitService.assertCount(org_id, "webhooks");

        await db
            .insertInto("webhook_store")
            .values({
                id,
                name,
                org_id,
                user_id,
                url,
                event_types: new JsonValue(event_types),
                is_active: true,
                webhook_type,
                app_id,
                linked_to,
                created_at: new Date(),
                updated_at: new Date(),
            })
            .execute();

        // Note: webhooksByOrg list is not cached (paginated endpoint), so no list invalidation needed.

        return id;
    }

    // Perf note (#58): cacheAside is intentionally NOT used here because
    // the endpoint is paginated (page/per_page). Caching paginated list
    // responses would require a cache key per (org_id, page, per_page)
    // combination, and invalidation of *all* page variants on mutation,
    // which adds complexity without clear benefit for a low-traffic list.
    // The single-webhook read (getWebhookById) is already cached.
    public static getWebhookByOrgId = async (org_id: string, page = 1, per_page = 50) => {
        const db = await DB.getInstance();

        const webhooks = await db
            .selectFrom("webhook_store")
            .selectAll()
            .where("org_id", "=", org_id)
            .limit(per_page)
            .offset((page - 1) * per_page)
            .execute();

        return webhooks;
    };

    public static getWebhookByAppId = async (app_id: string) => {
        const db = await DB.getInstance();

        const webhooks = await db
            .selectFrom("webhook_store")
            .selectAll()
            .where("app_id", "=", app_id)
            .execute();

        return webhooks;
    };

    public static getWebhooksByUserId = async (user_id: string) => {
        const db = await DB.getInstance();

        const webhooks = await db
            .selectFrom("webhook_store")
            .selectAll()
            .where("user_id", "=", user_id)
            .execute();

        return webhooks;
    }

    public static getWebhookById = async (id: string) => {
        return cacheAside(CacheKeys.webhook(id), CacheTTL.SHORT, async () => {
            const db = await DB.getInstance();

            const webhook = await orNotFound(
                db
                    .selectFrom("webhook_store")
                    .selectAll()
                    .where("id", "=", id)
                    .executeTakeFirstOrThrow(),
                "Webhook",
                id,
            );

            return webhook;
        });
    };

    public static updateWebhook = async (
        id: string,
        data: {
            url?: string;
            event_types?: AuditActions[];
            is_active?: boolean;
            webhook_type?: WebhookType;
            app_id?: string | null;
            linked_to?: "org" | "app";
        }
    ): Promise<void> => {
        const db = await DB.getInstance();
        const { event_types, ...rest } = data;

        await db
            .updateTable("webhook_store")
            .set({
                ...rest,
                // A plain array would reach the jsonb column as a Postgres array, which it refuses.
                ...(event_types && { event_types: new JsonValue(event_types) }),
                updated_at: new Date(),
            })
            .where("id", "=", id)
            .execute();

        // Note: webhooksByOrg list is not cached (paginated endpoint), so only invalidate the single-item cache.
        await invalidateCache(CacheKeys.webhook(id));
    };

    public static deleteWebhook = async (id: string): Promise<void> => {
        const db = await DB.getInstance();

        await db.deleteFrom("webhook_store")
            .where("id", "=", id)
            .execute();

        // Note: webhooksByOrg list is not cached (paginated endpoint), so only invalidate the single-item cache.
        await invalidateCache(CacheKeys.webhook(id));
    };

    public static sendTest = async (
        webhook: {
            id: string;
            name: string;
            url: string;
            webhook_type: WebhookType;
            linked_to: "org" | "app";
            app_id: string | null;
            last_triggered_at: Date | null;
        },
        actor: { org_id: string; user_id: string },
    ): Promise<{ id: string; delivered: boolean; last_triggered_at: string | null }> => {
        const db = await DB.getInstance();
        const org = await db
            .selectFrom("orgs")
            .select(["name"])
            .where("id", "=", actor.org_id)
            .executeTakeFirstOrThrow();
        const user = await db
            .selectFrom("users")
            .select(["full_name", "email"])
            .where("id", "=", actor.user_id)
            .executeTakeFirstOrThrow();
        const timestamp = new Date();
        const body = auditWebhookBody({
            event_type: "webhook_triggered",
            org_id: actor.org_id,
            user_id: actor.user_id,
            app_id: webhook.app_id ?? undefined,
            message: `Test delivery for webhook ${webhook.name}.`,
            org_name: org.name,
            app_name: "",
            user_name: user.full_name || user.email,
            webhook_name: webhook.name,
            linked_to_entity: webhook.linked_to,
            timestamp: timestamp.toISOString(),
            url_for_entity_in_question: urlSetMap.base,
        });

        try {
            await WebhookHandler.triggerWebhook(webhook.url, body, webhook.webhook_type);
            await db
                .updateTable("webhook_store")
                .set({ last_triggered_at: timestamp })
                .where("id", "=", webhook.id)
                .execute();
            await invalidateCache(CacheKeys.webhook(webhook.id));
            return {
                id: webhook.id,
                delivered: true,
                last_triggered_at: timestamp.toISOString(),
            };
        } catch {
            return {
                id: webhook.id,
                delivered: false,
                last_triggered_at: webhook.last_triggered_at
                    ? new Date(webhook.last_triggered_at).toISOString()
                    : null,
            };
        }
    };

    public static triggerWebhook = async (
        payload: {
            event_type: AuditActions;
            org_id: string;
            app_id?: string;
            user_id: string;
            message: string;
        }
    ): Promise<void> => {
        const db = await DB.getInstance();

        const webhooks = await db
            .selectFrom("webhook_store")
            .selectAll()
            .where("org_id", "=", payload.org_id)
            .where("is_active", "=", true)
            .where("event_types", "@>", new JsonValue([payload.event_type]))
            .execute();

        if (webhooks.length === 0) {
            return;
        }
        else {
            infoLogs(
                `Triggering webhooks for event: ${payload.event_type}, org_id: ${payload.org_id}, app_id: ${payload.app_id}, user_id: ${payload.user_id}`,
                LogTypes.LOGS,
                "triggerWebhook"
            )

            // Hoist org/app/user lookups outside the per-webhook loop to avoid N+1 queries
            const org = await db
                .selectFrom("orgs")
                .select(["name"])
                .where("id", "=", payload.org_id)
                .executeTakeFirstOrThrow();

            const app = payload.app_id
                ? await db
                    .selectFrom("app")
                    .select(["name", "id"])
                    .where("id", "=", payload.app_id)
                    .executeTakeFirst()
                : null;

            const user = await db
                .selectFrom("users")
                .select(["full_name", "email"])
                .where("id", "=", payload.user_id)
                .executeTakeFirstOrThrow();

            await mapWithConcurrency(webhooks, async (webhook) => {
                let url_for_entity_in_question = "";

                switch (payload.event_type) {
                    case "roles_viewed":
                    case "role_viewed":
                    case "role_created":
                    case "role_updated":
                    case "role_deleted":
                        url_for_entity_in_question = urlSetMap.roles;
                        break;
                    case "app_created":
                    case "app_updated":
                    case "app_viewed":
                    case "apps_viewed":
                    case "app_deleted":
                        url_for_entity_in_question = urlSetMap.apps;
                        break;
                    case "org_created":
                    case "org_updated":
                        url_for_entity_in_question = urlSetMap.org;
                        break;
                    case "user_deleted":
                    case "user_invite_accepted":
                    case "user_invite_created":
                    case "user_invite_deleted":
                    case "user_invite_updated":
                    case "user_invite_viewed":
                    case "user_retrieved":
                    case "users_retrieved":
                    case "user_role_updated":
                    case "user_updated":
                        url_for_entity_in_question = urlSetMap.users;
                        break;
                    case "env_created":
                    case "env_updated":
                    case "env_deleted":
                    case "env_viewed":
                    case "envs_viewed":
                    case "envs_batch_updated":
                    case "envs_batch_created":
                    case "envs_batch_deleted":
                    case "envs_rollback_pit":
                    case "envs_rollback_timestamp":
                    case "env_variable_rollback_pit":
                    case "env_variable_rollback_timestamp":
                        url_for_entity_in_question = urlSetMap.env(payload.app_id!);
                        break;
                    case "get_audit_logs":
                        url_for_entity_in_question = urlSetMap.audit;
                        break;
                    case "secret_created":
                    case "secret_updated":
                    case "secret_deleted":
                    case "secret_viewed":
                    case "secrets_viewed":
                    case "secrets_batch_updated":
                    case "secrets_batch_created":
                    case "secrets_batch_deleted":
                    case "secrets_rollback_pit":
                    case "secrets_rollback_timestamp":
                    case "secret_variable_rollback_pit":
                    case "secret_variable_rollback_timestamp":
                        url_for_entity_in_question = urlSetMap.secret(payload.app_id!);
                        break;
                    case "env_type_viewed":
                    case "env_types_viewed":
                    case "env_type_created":
                    case "env_type_updated":
                    case "env_type_deleted":
                        url_for_entity_in_question = urlSetMap.env_manage(payload.app_id!);
                        break;
                    case "apikey_created":
                    case "apikey_updated":
                    case "apikey_deleted":
                    case "apikey_viewed":
                    case "apikeys_viewed":
                    case "apikey_regenerated":
                        url_for_entity_in_question = urlSetMap.api_keys;
                        break;
                    case "cert_ca_initialized":
                    case "cert_member_issued":
                    case "cert_leaf_issued":
                    case "cert_csr_signed":
                    case "cert_revoked":
                    case "certificate_renewed":
                    case "certificate_rotated":
                    case "cert_expiring":
                    case "cert_expired":
                    case "certs_viewed":
                    case "cert_viewed":
                    case "cert_bundle_retrieved":
                        url_for_entity_in_question = urlSetMap.certificates;
                        break;
                    default:
                        url_for_entity_in_question = urlSetMap.base;
                        break;
                }

                const body = auditWebhookBody({
                    event_type: payload.event_type,
                    org_id: payload.org_id,
                    user_id: payload.user_id,
                    app_id: payload.app_id,
                    message: payload.message,
                    org_name: org.name,
                    app_name: app?.name || "",
                    user_name: user.full_name || user.email,
                    webhook_name: webhook.name,
                    linked_to_entity: webhook.linked_to,
                    timestamp: new Date().toISOString(),
                    url_for_entity_in_question,
                });

                if(webhook.linked_to === "app" && app?.id === webhook.app_id) {
                    await deliverCustomerWebhook(
                        webhook.url,
                        body,
                        webhook.webhook_type
                    )
                }
                else if (webhook.linked_to === "org") {
                    await deliverCustomerWebhook(
                        webhook.url,
                        body,
                        webhook.webhook_type
                    )
                }

                await db
                    .updateTable("webhook_store")
                    .set({
                        last_triggered_at: new Date(),
                    })
                    .where("id", "=", webhook.id)
                    .execute();
            });
        }
    };
}
