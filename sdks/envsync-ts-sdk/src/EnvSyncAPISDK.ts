/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
import type { BaseHttpRequest } from './core/BaseHttpRequest';
import type { OpenAPIConfig } from './core/OpenAPI';
import { FetchHttpRequest } from './core/FetchHttpRequest';
import { AccessService } from './services/AccessService';
import { AcmeService } from './services/AcmeService';
import { AgentAccessService } from './services/AgentAccessService';
import { AgentVaultService } from './services/AgentVaultService';
import { AiGatewayService } from './services/AiGatewayService';
import { ApiKeysService } from './services/ApiKeysService';
import { ApplicationsService } from './services/ApplicationsService';
import { AuditLogsService } from './services/AuditLogsService';
import { AuthenticationService } from './services/AuthenticationService';
import { ByokAgentService } from './services/ByokAgentService';
import { CertificatesService } from './services/CertificatesService';
import { ChangeRequestsService } from './services/ChangeRequestsService';
import { DynamicSecretsService } from './services/DynamicSecretsService';
import { EnterpriseService } from './services/EnterpriseService';
import { EnterpriseCmkService } from './services/EnterpriseCmkService';
import { EnvironmentTypesService } from './services/EnvironmentTypesService';
import { EnvironmentVariablesService } from './services/EnvironmentVariablesService';
import { EnvironmentVariablesPointInTimeService } from './services/EnvironmentVariablesPointInTimeService';
import { EnvironmentVariablesRollbackService } from './services/EnvironmentVariablesRollbackService';
import { FeatureFlagsService } from './services/FeatureFlagsService';
import { FileUploadService } from './services/FileUploadService';
import { GpgKeysService } from './services/GpgKeysService';
import { LicenseService } from './services/LicenseService';
import { LogForwardingService } from './services/LogForwardingService';
import { McpService } from './services/McpService';
import { OidcProvidersService } from './services/OidcProvidersService';
import { OnboardService } from './services/OnboardService';
import { OnboardingService } from './services/OnboardingService';
import { OrganizationsService } from './services/OrganizationsService';
import { OrgFeaturesService } from './services/OrgFeaturesService';
import { PermissionsService } from './services/PermissionsService';
import { PlatformService } from './services/PlatformService';
import { RolesService } from './services/RolesService';
import { RotationService } from './services/RotationService';
import { SamlProvidersService } from './services/SamlProvidersService';
import { SamlSsoService } from './services/SamlSsoService';
import { SecretsService } from './services/SecretsService';
import { SecretsPointInTimeService } from './services/SecretsPointInTimeService';
import { SecretsRollbackService } from './services/SecretsRollbackService';
import { ServiceTokensService } from './services/ServiceTokensService';
import { SetupService } from './services/SetupService';
import { SystemService } from './services/SystemService';
import { TeamsService } from './services/TeamsService';
import { TokenVaultService } from './services/TokenVaultService';
import { UsersService } from './services/UsersService';
import { WebhooksService } from './services/WebhooksService';
type HttpRequestConstructor = new (config: OpenAPIConfig) => BaseHttpRequest;
export class EnvSyncAPISDK {
    public readonly access: AccessService;
    public readonly acme: AcmeService;
    public readonly agentAccess: AgentAccessService;
    public readonly agentVault: AgentVaultService;
    public readonly aiGateway: AiGatewayService;
    public readonly apiKeys: ApiKeysService;
    public readonly applications: ApplicationsService;
    public readonly auditLogs: AuditLogsService;
    public readonly authentication: AuthenticationService;
    public readonly byokAgent: ByokAgentService;
    public readonly certificates: CertificatesService;
    public readonly changeRequests: ChangeRequestsService;
    public readonly dynamicSecrets: DynamicSecretsService;
    public readonly enterprise: EnterpriseService;
    public readonly enterpriseCmk: EnterpriseCmkService;
    public readonly environmentTypes: EnvironmentTypesService;
    public readonly environmentVariables: EnvironmentVariablesService;
    public readonly environmentVariablesPointInTime: EnvironmentVariablesPointInTimeService;
    public readonly environmentVariablesRollback: EnvironmentVariablesRollbackService;
    public readonly featureFlags: FeatureFlagsService;
    public readonly fileUpload: FileUploadService;
    public readonly gpgKeys: GpgKeysService;
    public readonly license: LicenseService;
    public readonly logForwarding: LogForwardingService;
    public readonly mcp: McpService;
    public readonly oidcProviders: OidcProvidersService;
    public readonly onboard: OnboardService;
    public readonly onboarding: OnboardingService;
    public readonly organizations: OrganizationsService;
    public readonly orgFeatures: OrgFeaturesService;
    public readonly permissions: PermissionsService;
    public readonly platform: PlatformService;
    public readonly roles: RolesService;
    public readonly rotation: RotationService;
    public readonly samlProviders: SamlProvidersService;
    public readonly samlSso: SamlSsoService;
    public readonly secrets: SecretsService;
    public readonly secretsPointInTime: SecretsPointInTimeService;
    public readonly secretsRollback: SecretsRollbackService;
    public readonly serviceTokens: ServiceTokensService;
    public readonly setup: SetupService;
    public readonly system: SystemService;
    public readonly teams: TeamsService;
    public readonly tokenVault: TokenVaultService;
    public readonly users: UsersService;
    public readonly webhooks: WebhooksService;
    public readonly request: BaseHttpRequest;
    constructor(config?: Partial<OpenAPIConfig>, HttpRequest: HttpRequestConstructor = FetchHttpRequest) {
        this.request = new HttpRequest({
            BASE: config?.BASE ?? 'http://api.lvh.me:4000',
            VERSION: config?.VERSION ?? '0.27.0-rc.105',
            WITH_CREDENTIALS: config?.WITH_CREDENTIALS ?? false,
            CREDENTIALS: config?.CREDENTIALS ?? 'include',
            TOKEN: config?.TOKEN,
            USERNAME: config?.USERNAME,
            PASSWORD: config?.PASSWORD,
            HEADERS: config?.HEADERS,
            ENCODE_PATH: config?.ENCODE_PATH,
        });
        this.access = new AccessService(this.request);
        this.acme = new AcmeService(this.request);
        this.agentAccess = new AgentAccessService(this.request);
        this.agentVault = new AgentVaultService(this.request);
        this.aiGateway = new AiGatewayService(this.request);
        this.apiKeys = new ApiKeysService(this.request);
        this.applications = new ApplicationsService(this.request);
        this.auditLogs = new AuditLogsService(this.request);
        this.authentication = new AuthenticationService(this.request);
        this.byokAgent = new ByokAgentService(this.request);
        this.certificates = new CertificatesService(this.request);
        this.changeRequests = new ChangeRequestsService(this.request);
        this.dynamicSecrets = new DynamicSecretsService(this.request);
        this.enterprise = new EnterpriseService(this.request);
        this.enterpriseCmk = new EnterpriseCmkService(this.request);
        this.environmentTypes = new EnvironmentTypesService(this.request);
        this.environmentVariables = new EnvironmentVariablesService(this.request);
        this.environmentVariablesPointInTime = new EnvironmentVariablesPointInTimeService(this.request);
        this.environmentVariablesRollback = new EnvironmentVariablesRollbackService(this.request);
        this.featureFlags = new FeatureFlagsService(this.request);
        this.fileUpload = new FileUploadService(this.request);
        this.gpgKeys = new GpgKeysService(this.request);
        this.license = new LicenseService(this.request);
        this.logForwarding = new LogForwardingService(this.request);
        this.mcp = new McpService(this.request);
        this.oidcProviders = new OidcProvidersService(this.request);
        this.onboard = new OnboardService(this.request);
        this.onboarding = new OnboardingService(this.request);
        this.organizations = new OrganizationsService(this.request);
        this.orgFeatures = new OrgFeaturesService(this.request);
        this.permissions = new PermissionsService(this.request);
        this.platform = new PlatformService(this.request);
        this.roles = new RolesService(this.request);
        this.rotation = new RotationService(this.request);
        this.samlProviders = new SamlProvidersService(this.request);
        this.samlSso = new SamlSsoService(this.request);
        this.secrets = new SecretsService(this.request);
        this.secretsPointInTime = new SecretsPointInTimeService(this.request);
        this.secretsRollback = new SecretsRollbackService(this.request);
        this.serviceTokens = new ServiceTokensService(this.request);
        this.setup = new SetupService(this.request);
        this.system = new SystemService(this.request);
        this.teams = new TeamsService(this.request);
        this.tokenVault = new TokenVaultService(this.request);
        this.users = new UsersService(this.request);
        this.webhooks = new WebhooksService(this.request);
    }
}

