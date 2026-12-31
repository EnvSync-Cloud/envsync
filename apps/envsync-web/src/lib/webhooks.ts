/** What a webhook can tell another service about, as the API names it. */
export const WEBHOOK_EVENTS: { group: string; items: [event: string, name: string][] }[] = [
  {
    group: "Variables",
    items: [
      ["env_created", "Variable created"],
      ["env_updated", "Variable updated"],
      ["env_deleted", "Variable deleted"],
      ["envs_batch_created", "Variables created together"],
      ["envs_batch_updated", "Variables updated together"],
      ["envs_batch_deleted", "Variables deleted together"],
      ["envs_rollback_pit", "Variables rolled back"],
      ["env_variable_rollback_pit", "One variable rolled back"],
    ],
  },
  {
    group: "Secrets",
    items: [
      ["secret_created", "Secret created"],
      ["secret_updated", "Secret updated"],
      ["secret_deleted", "Secret deleted"],
      ["secrets_batch_created", "Secrets created together"],
      ["secrets_batch_updated", "Secrets updated together"],
      ["secrets_batch_deleted", "Secrets deleted together"],
      ["secrets_rollback_pit", "Secrets rolled back"],
      ["secret_variable_rollback_pit", "One secret rolled back"],
    ],
  },
  {
    group: "Projects and environments",
    items: [
      ["app_created", "Project created"],
      ["app_updated", "Project updated"],
      ["app_deleted", "Project deleted"],
      ["env_type_created", "Environment created"],
      ["env_type_updated", "Environment updated"],
      ["env_type_deleted", "Environment deleted"],
      ["org_updated", "Organization updated"],
    ],
  },
  {
    group: "People and access",
    items: [
      ["user_invite_created", "Invitation sent"],
      ["user_invite_accepted", "Invitation accepted"],
      ["team_created", "Team created"],
      ["team_updated", "Team updated"],
      ["team_deleted", "Team deleted"],
      ["role_created", "Role created"],
      ["role_updated", "Role updated"],
      ["role_deleted", "Role deleted"],
      ["permission_granted", "Access granted"],
      ["permission_revoked", "Access revoked"],
    ],
  },
  {
    group: "Keys, certificates and webhooks",
    items: [
      ["apikey_created", "API key created"],
      ["apikey_deleted", "API key deleted"],
      ["cert_member_issued", "Certificate issued"],
      ["cert_revoked", "Certificate revoked"],
      ["gpg_key_revoked", "GPG key revoked"],
      ["webhook_created", "Webhook created"],
      ["webhook_updated", "Webhook updated"],
      ["webhook_deleted", "Webhook deleted"],
    ],
  },
];

export const eventName = (event: string) =>
  WEBHOOK_EVENTS.flatMap(({ items }) => items).find(([one]) => one === event)?.[1] ?? event;

export const WEBHOOK_KINDS = {
  CUSTOM: "Web address",
  SLACK: "Slack",
  DISCORD: "Discord",
  GITHUB_ACTIONS: "GitHub Actions",
  GITLAB_PIPELINE: "GitLab CI",
  AWS_CODEPIPELINE: "AWS CodePipeline",
  GCP_CLOUD_BUILD: "Google Cloud Build",
  CIRCLECI: "CircleCI",
  TRAVIS_CI: "Travis CI",
  JENKINS: "Jenkins",
} as const;
export type WebhookKind = keyof typeof WEBHOOK_KINDS;

/** The kinds a new webhook can have. The rest only show up on ones that already have them. */
export const NEW_WEBHOOK_KINDS: WebhookKind[] = ["CUSTOM", "SLACK", "DISCORD"];

export function addressProblem(text: string) {
  try {
    return /^https?:$/.test(new URL(text.trim()).protocol) ? null : "Start with https://";
  } catch {
    return "That doesn't look like a web address.";
  }
}
