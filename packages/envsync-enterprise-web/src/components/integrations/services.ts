type AccountField = {
  /** The name the API reads it by. */
  key: string;
  label: string;
  placeholder?: string;
  hint?: string;
  optional?: boolean;
  /** Changes together with the token, so connecting again asks for it too. */
  withToken?: boolean;
};

export type Service = {
  id: string;
  name: string;
  group: string;
  /** What to write as the name of the place. */
  hint: string;
  account: AccountField[];
  token: { key: string; label: string };
  /** A second part of the address, such as a branch. `at` is where the API keeps it. */
  remote?: { label: string; at: "branch" | "binding" | "mapping"; key: string; optional?: boolean; placeholder?: string };
  folder?: "needed" | "optional";
};

type Details = Partial<Omit<Service, "id" | "name" | "group" | "token">> & {
  token?: string;
  tokenLabel?: string;
};

const region: AccountField = { key: "region", label: "Region", placeholder: "ap-south-1" };
const accessKey: AccountField = { key: "access_key_id", label: "Access key ID", withToken: true };
const azureApp: AccountField[] = [
  { key: "tenant_id", label: "Tenant ID" },
  { key: "client_id", label: "Client ID", withToken: true },
];
const branch: Service["remote"] = {
  label: "Environment or branch there",
  at: "branch",
  key: "branch_ref",
  placeholder: "production",
};

function service(id: string, name: string, group: string, at: string, details: Details = {}): Service {
  const { token = "api_token", tokenLabel = "Access token", account = [], ...rest } = details;
  return {
    id,
    name,
    group,
    account,
    token: { key: token, label: tokenLabel },
    hint: `The ${at} that gets them.`,
    ...rest,
  };
}

const CODE = "Code and builds";
const STORES = "Cloud stores";
const HOSTING = "Hosting";

/** Every service the API can send to, with only the details it reads for each one. */
export const services: readonly Service[] = [
  service("github", "GitHub", CODE, "repository", {
    token: "token",
    hint: "Like owner/repo. The whole repository can use them.",
    remote: branch,
  }),
  service("gitlab", "GitLab", CODE, "project", {
    token: "token",
    account: [
      {
        key: "base_url",
        label: "Server address",
        placeholder: "https://gitlab.com",
        hint: "Only for a GitLab of your own.",
        optional: true,
      },
    ],
    remote: branch,
  }),
  service("bitbucket", "Bitbucket", CODE, "repository", {
    token: "app_password",
    tokenLabel: "App password",
    account: [{ key: "workspace", label: "Account or team" }],
    hint: "The repository's short name, without the team.",
    remote: { label: "Environment there", at: "mapping", key: "environment", placeholder: "production" },
  }),
  service("azure-devops", "Azure DevOps", CODE, "variable group", {
    token: "pat",
    account: [{ key: "org_url", label: "Organization address", placeholder: "https://dev.azure.com/acme" }],
    hint: "The number of the variable group that gets them.",
    remote: { label: "Project there", at: "binding", key: "project" },
  }),
  service("circleci", "CircleCI", CODE, "project", {
    hint: "Like gh/owner/repo.",
    remote: { label: "Context ID", at: "mapping", key: "context_id", optional: true },
  }),
  service("jenkins", "Jenkins", CODE, "folder", {
    account: [
      { key: "jenkins_url", label: "Server address", placeholder: "https://jenkins.acme.dev" },
      { key: "username", label: "User", placeholder: "admin", withToken: true },
    ],
    hint: "The credential store that gets them, like system.",
  }),
  service("travisci", "Travis CI", CODE, "repository", {
    hint: "Like owner/repo.",
  }),
  service("codefresh", "Codefresh", CODE, "project", {
    hint: "The ID of the project that gets them.",
  }),
  service("harness", "Harness", CODE, "connector", {
    token: "api_key",
    hint: "The ID of the secrets connector that gets them.",
  }),
  service("aws-secrets-manager", "AWS Secrets Manager", STORES, "path", {
    token: "secret_access_key",
    tokenLabel: "Secret access key",
    account: [region, accessKey],
    hint: "The path that gets them, like /shop. Each key is added to it.",
  }),
  service("aws-ssm", "AWS Parameter Store", STORES, "path", {
    token: "secret_access_key",
    tokenLabel: "Secret access key",
    account: [region, accessKey],
    hint: "The last part of the path, after the folder.",
    folder: "needed",
  }),
  service("google-secret-manager", "Google Secret Manager", STORES, "project", {
    token: "service_account_json",
    tokenLabel: "Service account key",
    hint: "The Google Cloud project that gets them.",
    folder: "optional",
  }),
  service("azure-key-vault", "Azure Key Vault", STORES, "vault", {
    token: "client_secret",
    tokenLabel: "Client secret",
    account: azureApp,
    hint: "Like https://acme.vault.azure.net.",
  }),
  service("terraform-cloud", "Terraform Cloud", STORES, "workspace", {
    token: "token",
    hint: "The ID of the workspace that gets them.",
  }),
  service("vercel", "Vercel", HOSTING, "project", {
    token: "token",
    account: [{ key: "team_id", label: "Team ID", hint: "Only if a team owns the project.", optional: true }],
    remote: branch,
  }),
  service("netlify", "Netlify", HOSTING, "site", {
    hint: "The ID of the site that gets them.",
  }),
  service("cloudflare-workers", "Cloudflare Workers", HOSTING, "worker", {
    account: [{ key: "account_id", label: "Account ID" }],
  }),
  service("railway", "Railway", HOSTING, "service", {
    hint: "The ID of the service that gets them.",
    remote: { label: "Environment ID there", at: "mapping", key: "environment_id" },
  }),
  service("fly-io", "Fly.io", HOSTING, "app"),
  service("render", "Render", HOSTING, "service", {
    token: "api_key",
    hint: "The ID of the service that gets them.",
  }),
  service("supabase", "Supabase", HOSTING, "project", {
    token: "access_token",
    hint: "The reference of the project that gets them.",
  }),
  service("heroku", "Heroku", HOSTING, "app", { token: "api_key" }),
  service("digitalocean-app-platform", "DigitalOcean", HOSTING, "app", {
    hint: "The ID of the app that gets them.",
  }),
  service("azure-app-service", "Azure App Service", HOSTING, "app", {
    token: "client_secret",
    tokenLabel: "Client secret",
    account: [
      { key: "subscription_id", label: "Subscription" },
      { key: "resource_group", label: "Resource group" },
      ...azureApp,
    ],
  }),
  service("deno-deploy", "Deno Deploy", HOSTING, "project", {
    token: "token",
    hint: "The ID of the project that gets them.",
  }),
  service("hasura-cloud", "Hasura Cloud", HOSTING, "project", {
    hint: "The ID of the project that gets them.",
  }),
  service("laravel-forge", "Laravel Forge", HOSTING, "server", {
    hint: "The ID of the server that gets them.",
  }),
  service("qovery", "Qovery", HOSTING, "environment", {
    token: "token",
    hint: "The ID of the environment that gets them.",
  }),
];

export const findService = (id: string | undefined) => services.find((one) => one.id === id);
export const serviceName = (id: string | undefined) => findService(id)?.name ?? id ?? "";

/** These refuse a key they already have, and the API counts that as sent. */
export const keepsOldValues = (id: string) =>
  ["jenkins", "bitbucket", "render", "codefresh", "terraform-cloud"].includes(id);
/** These take the whole list at once, so whatever isn't in it is lost there. */
export const replacesEverything = (id: string) => id === "azure-app-service";
