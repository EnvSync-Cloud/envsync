export const AGENT_GUIDE_URI_PREFIX = "envsync://agent-guide/tools/";
export const AGENT_GUIDE_ONBOARDING_URI = "envsync://agent-guide/onboarding";

export type GuideTool = {
	name: string;
	description: string;
	inputSchema: unknown;
	outputSchema?: unknown;
	scope?: string;
	stepUp?: boolean;
	example?: unknown;
};

export const ONBOARDING_GUIDE = {
	name: "onboarding",
	description:
		"URL-only MCP at https://mcp.envsync.cloud/mcp. First tool call is OAuth 2.1 + DCR + PKCE in the browser (EnvSync sign-in). Do not copy CLI DPoP tokens. Do not set skip_consent. Values never go through MCP: the user adds secrets on the project's Secrets page in the dashboard, and envsync push saves every line of .env as a variable. Connecting a sync provider is optional; default skip.",
	scope: null,
	step_up: false,
	input_schema: { type: "object" },
	result_schema: { type: "object" },
	example: {
		mcp: { url: "https://mcp.envsync.cloud/mcp" },
		onboard: "envsync onboard --json",
		project_file: "envsyncrc.toml",
		push: "envsync push",
	},
	mcp: {
		url: "https://mcp.envsync.cloud/mcp",
		transport: "streamable-http",
		auth: "oauth_2.1_dcr_pkce",
		config: "URL only. First tool call runs OAuth in the browser and reuses the EnvSync sign-in session.",
		skip_consent: false,
		token_planes: [
			"dashboard DPoP (in-memory access token + HttpOnly refresh cookie)",
			"CLI DPoP device token for envsync push/pull/export",
			"MCP Bearer at+jwt from OAuth 2.1 + DCR",
		],
	},
	secrets: {
		rule: "Plaintext secret and variable values are forbidden on MCP write tools.",
		code: "MCP_SECRET_VALUE_FORBIDDEN",
		add: "Ask the user to add secrets on the project's Secrets page in the dashboard. Its Import takes the lines of a .env file.",
	},
	variables: {
		rule: "envsync push saves every line of .env as a variable, secrets too. Run it only when .env holds no secrets.",
		cli: ["envsync push", "envsync pull"],
	},
	providers: {
		skip_default: true,
		tool: "list_providers",
		credentials: "never",
	},
	workflow: [
		"envsync onboard --json",
		"create_project",
		"write envsyncrc.toml with app_name and env_type_name",
		"if .env holds secrets, ask the user to import it on the dashboard Secrets page; otherwise envsync push",
		"optional: ask to connect a sync provider; default skip; if yes, list_providers then open setup_url",
	],
};

export function agentGuideResources(tools: readonly GuideTool[]) {
	return [
		{
			uri: AGENT_GUIDE_ONBOARDING_URI,
			name: "onboarding",
			description: ONBOARDING_GUIDE.description,
			mimeType: "application/json",
		},
		...tools.map(tool => ({
			uri: `${AGENT_GUIDE_URI_PREFIX}${tool.name}`,
			name: tool.name,
			description: tool.description,
			mimeType: "application/json",
		})),
	];
}

export function readAgentGuide(tools: readonly GuideTool[], uri: string) {
	if (uri === AGENT_GUIDE_ONBOARDING_URI || uri === `${AGENT_GUIDE_URI_PREFIX}onboarding`) {
		return ONBOARDING_GUIDE;
	}
	if (!uri.startsWith(AGENT_GUIDE_URI_PREFIX)) return null;
	const name = decodeURIComponent(uri.slice(AGENT_GUIDE_URI_PREFIX.length));
	const tool = tools.find(item => item.name === name);
	if (!tool) return null;
	return {
		name: tool.name,
		description: tool.description,
		scope: tool.scope ?? null,
		step_up: tool.stepUp ?? false,
		input_schema: tool.inputSchema,
		result_schema: tool.outputSchema ?? { type: "object" },
		example: tool.example ?? {},
	};
}
