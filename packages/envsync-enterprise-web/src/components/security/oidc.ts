type Source = {
  value: string;
  label: string;
  issuer: string;
  audience: string;
  subjects: string;
};

const API = "https://api.envsync.cloud";

/** Where a job can run, with what each one's tokens usually look like. Capitals are for the person to fill in. */
export const sources: Source[] = [
  {
    value: "github_actions",
    label: "GitHub Actions",
    issuer: "https://token.actions.githubusercontent.com",
    audience: API,
    subjects: "repo:ORG/REPO:*",
  },
  {
    value: "gitlab_ci",
    label: "GitLab CI",
    issuer: "https://gitlab.com",
    audience: API,
    subjects: "project_path:GROUP/PROJECT:ref_type:branch:ref:main",
  },
  {
    value: "kubernetes",
    label: "Kubernetes",
    issuer: "",
    audience: API,
    subjects: "system:serviceaccount:NAMESPACE:NAME",
  },
  {
    value: "vercel",
    label: "Vercel",
    issuer: "https://oidc.vercel.com/TEAM",
    audience: "https://vercel.com/TEAM",
    subjects: "owner:TEAM:project:PROJECT:environment:production",
  },
  {
    value: "circleci",
    label: "CircleCI",
    issuer: "https://oidc.circleci.com/org/ORGANIZATION_ID",
    audience: "ORGANIZATION_ID",
    subjects: "org/ORGANIZATION_ID/project/PROJECT_ID/*",
  },
  {
    value: "buildkite",
    label: "Buildkite",
    issuer: "https://agent.buildkite.com",
    audience: "https://buildkite.com/ORG",
    subjects: "organization:ORG:pipeline:PIPELINE:ref:refs/heads/main:commit:*:step:*",
  },
  {
    value: "bitbucket_pipelines",
    label: "Bitbucket Pipelines",
    issuer: "https://api.bitbucket.org/2.0/workspaces/WORKSPACE/pipelines-config/identity/oidc",
    audience: "ari:cloud:bitbucket::workspace/WORKSPACE_UUID",
    subjects: "{REPOSITORY_UUID}:*",
  },
  {
    value: "azure_pipelines",
    label: "Azure Pipelines",
    issuer: "https://vstoken.dev.azure.com/ORGANIZATION_ID",
    audience: "api://AzureADTokenExchange",
    subjects: "sc://ORG/PROJECT/SERVICE_CONNECTION",
  },
  {
    value: "terraform_cloud",
    label: "HCP Terraform",
    issuer: "https://app.terraform.io",
    audience: API,
    subjects: "organization:ORG:project:PROJECT:workspace:WORKSPACE:run_phase:apply",
  },
  {
    value: "spacelift",
    label: "Spacelift",
    issuer: "https://ACCOUNT.app.spacelift.io",
    audience: "ACCOUNT.app.spacelift.io",
    subjects: "space:SPACE_ID:stack:STACK_ID:run_type:TRACKED:scope:read",
  },
  {
    value: "pulumi",
    label: "Pulumi",
    issuer: "https://api.pulumi.com/oidc",
    audience: "ORG",
    subjects: "pulumi:deploy:org:ORG:project:PROJECT:stack:STACK:operation:update:scope:write",
  },
  { value: "generic", label: "Another one", issuer: "", audience: API, subjects: "" },
];

export const sourceLabel = (type: string) => sources.find((source) => source.value === type)?.label ?? type;

export const defaultsFor = (type: string) => {
  const { issuer = "", audience = "", subjects = "" } = sources.find((source) => source.value === type) ?? {};
  return { issuer, audience, subjects };
};

export const linesOf = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

const TO_FILL_IN =
  /\b(ORG|REPO|GROUP|NAMESPACE|NAME|TEAM|PROJECT|WORKSPACE|ACCOUNT|PIPELINE|STACK|[A-Z]+_(ID|UUID|CONNECTION))\b/;
const FILL_IN = "Put your own names in place of the capital letters.";

const leftover = (text: string) => (TO_FILL_IN.test(text) ? FILL_IN : null);

export function subjectsProblem(text: string) {
  const subjects = linesOf(text);
  if (!subjects.length) return "Say who may sign in. With none, nobody gets in.";
  if (subjects.some((subject) => /^\*+$/.test(subject))) {
    return "That would let anyone in. Name a repository or an account.";
  }
  return subjects.map(leftover).find(Boolean) ?? null;
}

export function audienceProblem(text: string) {
  return text.trim() ? leftover(text) : "Your job asks for a token meant for this.";
}

export const issuerProblem = leftover;

/** The API reads an issuer with and without a slash at the end as the same one. */
export const sameIssuer = (a: string, b: string) =>
  a.trim().replace(/\/+$/, "") === b.trim().replace(/\/+$/, "");
