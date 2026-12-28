import {
  Database,
  FileKey,
  Fingerprint,
  Globe,
  KeyRound,
  Link2,
  LockKeyhole,
  RotateCw,
  ScrollText,
  Shield,
  Workflow,
} from "lucide-react";

import type { WebModule } from "./types";

const isOrgAdmin = (user: { role: { is_admin: boolean; is_master: boolean } }) =>
  user.role.is_admin || user.role.is_master;

function planAllowsCertificates(user: { plan_limits?: Record<string, unknown> }) {
  const limits = user.plan_limits;
  if (!limits) return true;
  return limits.certificates !== false;
}

/**
 * Canonical enterprise dashboard modules (D10 / Phase 5b–5c).
 * Wired into the shell via Vite alias `@enterprise-modules`.
 */
export const enterpriseWebModules: WebModule[] = [
  {
    name: "enterprise-integrations",
    requiredFeature: "integrations",
    routes: [
      {
        id: "applications-integrations",
        layout: "root",
        path: "projects/:appId/integrations",
        loadComponent: () => import("./pages/ProjectIntegrations"),
        requiredFlag: "project_integrations",
      },
      {
        id: "applications-integrations-provider",
        layout: "root",
        path: "projects/:appId/integrations/:provider",
        loadComponent: () => import("./pages/ProjectIntegrationProvider"),
        requiredFlag: "project_integrations",
      },
      {
        id: "organisation-integrations",
        layout: "root",
        path: "organisation/integrations",
        loadComponent: () => import("./pages/OrgIntegrations"),
      },
      {
        id: "organisation-sync",
        layout: "root",
        path: "organisation/sync",
        loadComponent: () => import("./pages/SyncOperations"),
      },
    ],
    navGroups: [
      {
        label: "Enterprise",
        items: [
          {
            id: "organisation-integrations",
            name: "Integrations",
            href: "/organisation/integrations",
            icon: Link2,
          },
          {
            id: "organisation-sync",
            name: "Sync ops",
            href: "/organisation/sync",
            icon: Workflow,
          },
        ],
      },
    ],
    scopeRules: {
      "applications-integrations": user =>
        (user.role.can_edit || user.role.is_admin || user.role.is_master)
        && Boolean(user.features?.includes("integrations"))
        && Boolean(user.features?.includes("project_integrations")),
      "organisation-integrations": user =>
        isOrgAdmin(user) && Boolean(user.features?.includes("integrations")),
      "organisation-sync": user =>
        isOrgAdmin(user) && Boolean(user.features?.includes("integrations")),
    },
    settingsSections: [
      { id: "integrations", label: "Integrations", href: "/organisation/integrations", scopeId: "organisation-integrations" },
      { id: "sync", label: "Sync ops", href: "/organisation/sync", scopeId: "organisation-sync" },
    ],
  },
  {
    name: "enterprise-license",
    routes: [
      {
        id: "organisation-license",
        layout: "root",
        path: "organisation/license",
        loadComponent: () => import("./pages/LicenseSettings"),
      },
    ],
    navGroups: [
      {
        label: "Enterprise",
        items: [
          {
            id: "organisation-license",
            name: "License",
            href: "/organisation/license",
            icon: KeyRound,
          },
        ],
      },
    ],
    scopeRules: {
      "organisation-license": isOrgAdmin,
    },
    settingsSections: [
      { id: "license", label: "License", href: "/organisation/license", scopeId: "organisation-license" },
    ],
  },
  {
    name: "enterprise-sso",
    requiredFeature: "saml",
    routes: [
      {
        id: "organisation-sso",
        layout: "root",
        path: "organisation/sso",
        loadComponent: () => import("./pages/OrgSso"),
      },
    ],
    navGroups: [
      {
        label: "Enterprise",
        items: [
          {
            id: "organisation-sso",
            name: "SSO",
            href: "/organisation/sso",
            icon: Fingerprint,
          },
        ],
      },
    ],
    scopeRules: {
      "organisation-sso": user =>
        isOrgAdmin(user) && Boolean(user.features?.includes("saml")),
    },
    settingsSections: [
      { id: "sso", label: "SSO", href: "/organisation/sso", scopeId: "organisation-sso" },
    ],
  },
  {
    name: "enterprise-oidc",
    requiredFeature: "oidc",
    routes: [
      {
        id: "organisation-oidc",
        layout: "root",
        path: "organisation/oidc",
        loadComponent: () => import("./pages/OrgOidc"),
      },
    ],
    navGroups: [
      {
        label: "Enterprise",
        items: [
          {
            id: "organisation-oidc",
            name: "Workload OIDC",
            href: "/organisation/oidc",
            icon: Fingerprint,
          },
        ],
      },
    ],
    scopeRules: {
      "organisation-oidc": user =>
        isOrgAdmin(user) && Boolean(user.features?.includes("oidc")),
    },
    settingsSections: [
      { id: "oidc", label: "Workload OIDC", href: "/organisation/oidc", scopeId: "organisation-oidc" },
    ],
  },
  {
    name: "enterprise-log-forwarding",
    requiredFeature: "log_forwarding",
    routes: [
      {
        id: "organisation-log-forwarding",
        layout: "root",
        path: "organisation/log-forwarding",
        loadComponent: () => import("./pages/OrgLogForwarding"),
      },
    ],
    navGroups: [
      {
        label: "Enterprise",
        items: [
          {
            id: "organisation-log-forwarding",
            name: "Log forwarding",
            href: "/organisation/log-forwarding",
            icon: ScrollText,
          },
        ],
      },
    ],
    scopeRules: {
      "organisation-log-forwarding": user =>
        isOrgAdmin(user) && Boolean(user.features?.includes("log_forwarding")),
    },
    settingsSections: [
      { id: "log-forwarding", label: "Log forwarding", href: "/organisation/log-forwarding", scopeId: "organisation-log-forwarding" },
    ],
  },
  {
    name: "enterprise-rotation",
    requiredFeature: "rotation",
    routes: [
      {
        id: "organisation-rotation",
        layout: "root",
        path: "projects/rotation",
        loadComponent: () => import("./pages/OrgRotation"),
      },
      {
        id: "applications-rotation",
        layout: "root",
        path: "projects/:appId/settings/rotation",
        redirectTo: "/projects/rotation",
      },
    ],
    navGroups: [
      {
        label: "Secret operations",
        items: [
          {
            id: "organisation-rotation",
            name: "Rotation",
            href: "/projects/rotation",
            icon: RotateCw,
          },
        ],
      },
    ],
    scopeRules: {
      "organisation-rotation": user =>
        isOrgAdmin(user) && Boolean(user.features?.includes("rotation")),
      "applications-rotation": user =>
        isOrgAdmin(user) && Boolean(user.features?.includes("rotation")),
    },
  },
  {
    name: "enterprise-dynamic-secrets",
    requiredFeature: "dynamic_secrets",
    routes: [
      {
        id: "organisation-dynamic-secrets",
        layout: "root",
        path: "projects/dynamic-secrets",
        loadComponent: () => import("./pages/OrgDynamicSecrets"),
      },
      {
        id: "organisation-dynamic-secrets-legacy",
        layout: "root",
        path: "organisation/dynamic-secrets",
        redirectTo: "/projects/dynamic-secrets",
      },
      {
        id: "applications-dynamic-secrets",
        layout: "root",
        path: "projects/:appId/settings/dynamic-secrets",
        redirectTo: "/projects/dynamic-secrets",
      },
      {
        id: "organisation-egress-allowlist",
        layout: "root",
        path: "organisation/egress-allowlist",
        loadComponent: () => import("./pages/OrgEgressAllowlist"),
      },
      {
        id: "organisation-vault-access-policies",
        layout: "root",
        path: "organisation/vault-access-policies",
        loadComponent: () => import("./pages/OrgVaultAccessPolicies"),
      },
    ],
    navGroups: [
      {
        label: "Secret operations",
        items: [
          {
            id: "organisation-dynamic-secrets",
            name: "Dynamic secrets",
            href: "/projects/dynamic-secrets",
            icon: Database,
          },
        ],
      },
      {
        label: "Enterprise",
        items: [
          {
            id: "organisation-egress-allowlist",
            name: "Egress allowlist",
            href: "/organisation/egress-allowlist",
            icon: Globe,
          },
          {
            id: "organisation-vault-access-policies",
            name: "Vault access policies",
            href: "/organisation/vault-access-policies",
            icon: Shield,
          },
        ],
      },
    ],
    scopeRules: {
      "organisation-dynamic-secrets": user =>
        isOrgAdmin(user) && Boolean(user.features?.includes("dynamic_secrets")),
      "organisation-dynamic-secrets-legacy": user =>
        isOrgAdmin(user) && Boolean(user.features?.includes("dynamic_secrets")),
      "organisation-egress-allowlist": user =>
        isOrgAdmin(user) && Boolean(user.features?.includes("dynamic_secrets")),
      "organisation-vault-access-policies": user =>
        isOrgAdmin(user) && Boolean(user.features?.includes("dynamic_secrets")),
      "applications-dynamic-secrets": user =>
        isOrgAdmin(user) && Boolean(user.features?.includes("dynamic_secrets")),
    },
    settingsSections: [
      {
        id: "egress-allowlist",
        label: "Egress allowlist",
        href: "/organisation/egress-allowlist",
        scopeId: "organisation-egress-allowlist",
      },
      {
        id: "vault-access-policies",
        label: "Vault access policies",
        href: "/organisation/vault-access-policies",
        scopeId: "organisation-vault-access-policies",
      },
    ],
  },
  {
    name: "enterprise-kms",
    requiredFeature: "kms",
    routes: [
      {
        id: "organisation-keys",
        layout: "root",
        path: "organisation/keys",
        loadComponent: () => import("./pages/KeyManagement"),
      },
    ],
    navGroups: [
      {
        label: "Enterprise",
        items: [
          {
            id: "organisation-keys",
            name: "Key management",
            href: "/organisation/keys",
            icon: LockKeyhole,
          },
        ],
      },
    ],
    scopeRules: {
      "organisation-keys": user =>
        isOrgAdmin(user) && Boolean(user.features?.includes("kms")),
    },
    settingsSections: [
      { id: "keys", label: "Key management", href: "/organisation/keys", scopeId: "organisation-keys" },
    ],
  },
  {
    name: "enterprise-acme",
    routes: [
      {
        id: "organisation-acme",
        layout: "root",
        path: "organisation/acme",
        loadComponent: () => import("./pages/OrgAcmeEab"),
      },
    ],
    navGroups: [
      {
        label: "Enterprise",
        items: [
          {
            id: "organisation-acme",
            name: "Internal ACME",
            href: "/organisation/acme",
            icon: FileKey,
          },
        ],
      },
    ],
    scopeRules: {
      "organisation-acme": user => isOrgAdmin(user) && planAllowsCertificates(user),
    },
    settingsSections: [
      { id: "acme", label: "Internal ACME", href: "/organisation/acme", scopeId: "organisation-acme" },
    ],
  },
];
