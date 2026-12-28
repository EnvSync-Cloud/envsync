/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type ProviderConnection = {
    id: string;
    org_id: string;
    provider_type: ProviderConnection.provider_type;
    name: string;
    status: ProviderConnection.status;
    auth_config: Record<string, any>;
    metadata: Record<string, any>;
    created_at: string;
    updated_at: string;
};
export namespace ProviderConnection {
    export enum provider_type {
        GITHUB = 'github',
        GITLAB = 'gitlab',
        AWS_SSM = 'aws-ssm',
        VERCEL = 'vercel',
        GOOGLE_SECRET_MANAGER = 'google-secret-manager',
        AZURE_KEY_VAULT = 'azure-key-vault',
        AWS_SECRETS_MANAGER = 'aws-secrets-manager',
        CLOUDFLARE_WORKERS = 'cloudflare-workers',
        CIRCLECI = 'circleci',
        JENKINS = 'jenkins',
        AZURE_DEVOPS = 'azure-devops',
        BITBUCKET = 'bitbucket',
        TRAVISCI = 'travisci',
        NETLIFY = 'netlify',
        RAILWAY = 'railway',
        FLY_IO = 'fly-io',
        RENDER = 'render',
        SUPABASE = 'supabase',
        DIGITALOCEAN_APP_PLATFORM = 'digitalocean-app-platform',
        AZURE_APP_SERVICE = 'azure-app-service',
        CODEFRESH = 'codefresh',
        DENO_DEPLOY = 'deno-deploy',
        HARNESS = 'harness',
        HASURA_CLOUD = 'hasura-cloud',
        HEROKU = 'heroku',
        LARAVEL_FORGE = 'laravel-forge',
        QOVERY = 'qovery',
        TERRAFORM_CLOUD = 'terraform-cloud',
    }
    export enum status {
        ACTIVE = 'active',
        INACTIVE = 'inactive',
        ERROR = 'error',
    }
}

