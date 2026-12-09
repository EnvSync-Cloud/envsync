export const AGENT_GUIDE_URI = "envsync://agent-guide";

export const MCP_CLI_ONLY_MESSAGE =
	"Env and secret writes stay on the EnvSync CLI. Use envsync push from a trusted workstation. This call was logged and did not change stored values.";

type ToolDoc = {
	name: string;
	title: string;
	description: string;
	mutation: "read" | "cud";
	secretWrite: boolean;
	properties: Record<string, { type: string }>;
	required?: string[];
	guide: string;
};

const stringProp = { type: "string" };

const TOOLS: ToolDoc[] = [
	{
		name: "check_access",
		title: "Check access",
		description: "Report whether this agent is approved for the organization.",
		mutation: "read",
		secretWrite: false,
		properties: {},
		guide: "Call check_access first. A pending agent can only use this tool. An approved agent can use the read tools.",
	},
	{
		name: "get_agent_guide",
		title: "Agent guide",
		description: "Read the EnvSync agent guide, or one tool page when uri is set.",
		mutation: "read",
		secretWrite: false,
		properties: { uri: stringProp },
		guide: `Read ${AGENT_GUIDE_URI} before changing anything. Pass uri to read one tool page.`,
	},
	{
		name: "list_projects",
		title: "List projects",
		description: "List projects in the organization.",
		mutation: "read",
		secretWrite: false,
		properties: {},
		guide: "Returns project ids and names for this organization. It does not return secret values.",
	},
	{
		name: "list_environments",
		title: "List environments",
		description: "List environments for a project.",
		mutation: "read",
		secretWrite: false,
		properties: { app_id: stringProp },
		required: ["app_id"],
		guide: "Pass app_id from list_projects. The result is environment ids and names.",
	},
	{
		name: "list_secrets",
		title: "List secrets",
		description: "List secret names for a project environment. Values are omitted.",
		mutation: "read",
		secretWrite: false,
		properties: { app_id: stringProp, env_type_id: stringProp },
		required: ["app_id", "env_type_id"],
		guide: "Returns names and secret:// references. Values are masked.",
	},
	{
		name: "get_secret",
		title: "Get secret",
		description: "Read one secret reference. The value is masked.",
		mutation: "read",
		secretWrite: false,
		properties: { app_id: stringProp, env_type_id: stringProp, key: stringProp },
		required: ["app_id", "env_type_id", "key"],
		guide: "Returns a secret:// reference and a masked stub. Do not ask the user to paste the value into the chat.",
	},
	{
		name: "list_change_requests",
		title: "List change requests",
		description: "List change requests. Values are omitted.",
		mutation: "read",
		secretWrite: false,
		properties: {},
		guide: "Returns change request ids, titles, and status. Proposed values are omitted.",
	},
	{
		name: "list_agent_changes",
		title: "List agent changes",
		description: "List agent secret change requests. Proposed values are omitted.",
		mutation: "read",
		secretWrite: false,
		properties: {},
		guide: "Returns earlier agent change requests without proposed values. New env and secret writes are not created here.",
	},
	{
		name: "list_members",
		title: "List members",
		description: "List members of the organization.",
		mutation: "read",
		secretWrite: false,
		properties: {},
		guide: "Returns member ids and names. It does not return credentials.",
	},
	{
		name: "list_audit",
		title: "List audit",
		description: "List recent audit actions. Details and messages are omitted.",
		mutation: "read",
		secretWrite: false,
		properties: {},
		guide: "Returns action names and actor ids. Message text and detail payloads are omitted.",
	},
	{
		name: "list_agent_access",
		title: "List agent access",
		description: "List agent access requests for the organization.",
		mutation: "read",
		secretWrite: false,
		properties: {},
		guide: "Returns the approval queue. Approval itself is a dashboard action.",
	},
	{
		name: "create_secret",
		title: "Create secret",
		description: "Request a secret create. The call is logged and is not applied. Use the CLI.",
		mutation: "cud",
		secretWrite: true,
		properties: { app_id: stringProp, env_type_id: stringProp, key: stringProp, value: stringProp },
		required: ["app_id", "env_type_id", "key", "value"],
		guide: `Create, update, and delete of env values and secrets require step-up and then still do not write. ${MCP_CLI_ONLY_MESSAGE}`,
	},
	{
		name: "update_secret",
		title: "Update secret",
		description: "Request a secret update. The call is logged and is not applied. Use the CLI.",
		mutation: "cud",
		secretWrite: true,
		properties: { app_id: stringProp, env_type_id: stringProp, key: stringProp, value: stringProp },
		required: ["app_id", "env_type_id", "key", "value"],
		guide: `Updates are logged and refused. ${MCP_CLI_ONLY_MESSAGE}`,
	},
	{
		name: "delete_secret",
		title: "Delete secret",
		description: "Request a secret delete. The call is logged and is not applied. Use the CLI.",
		mutation: "cud",
		secretWrite: true,
		properties: { app_id: stringProp, env_type_id: stringProp, key: stringProp },
		required: ["app_id", "env_type_id", "key"],
		guide: `Deletes are logged and refused. ${MCP_CLI_ONLY_MESSAGE}`,
	},
	{
		name: "token_vault_list",
		title: "Token vault list",
		description: "List token vault names and reference ids.",
		mutation: "read",
		secretWrite: false,
		properties: { app_id: stringProp, env_type_id: stringProp, session_id: stringProp },
		guide: "Returns reference ids and masked stubs. Pass a reference to token_vault_exec. Do not ask for the resolved value.",
	},
	{
		name: "token_vault_read",
		title: "Token vault read",
		description: "Read a reference or masked stub.",
		mutation: "read",
		secretWrite: false,
		properties: { reference: stringProp },
		required: ["reference"],
		guide: "Returns the reference and a masked stub. The resolved value is not in the result.",
	},
	{
		name: "token_vault_exec",
		title: "Token vault exec",
		description: "Inject a reference into a child process.",
		mutation: "read",
		secretWrite: false,
		properties: { reference: stringProp, env_name: stringProp },
		required: ["reference", "env_name"],
		guide: "The command receives the value in the named environment variable or on stdin. The model must not print, capture, or log that value.",
	},
	{
		name: "token_vault_request_secret",
		title: "Token vault request",
		description: "Open a collection. Returns a reference only. A value in the call is logged and rejected.",
		mutation: "cud",
		secretWrite: true,
		properties: { name: stringProp, session_id: stringProp, app_id: stringProp, env_type_id: stringProp },
		required: ["name", "session_id"],
		guide: "Ask for a reference. Do not send the secret value. Values are rejected and the attempt is logged. Collection happens outside the chat.",
	},
];

function toolUri(name: string) {
	return `${AGENT_GUIDE_URI}/tools/${name}`;
}

export function toolDoc(name: string) {
	return TOOLS.find(tool => tool.name === name) ?? null;
}

export function isSecretWriteTool(name: string) {
	return toolDoc(name)?.secretWrite === true && !name.startsWith("token_vault_");
}

export function isCudTool(name: string) {
	return toolDoc(name)?.mutation === "cud";
}

export const MCP_TOOLS = TOOLS.filter(tool => !tool.name.startsWith("token_vault_")).map(tool => {
	const inputSchema: {
		type: "object";
		properties: Record<string, { type: string }>;
		required?: string[];
	} = { type: "object", properties: tool.properties };
	if (tool.required && tool.required.length > 0) inputSchema.required = tool.required;
	return { name: tool.name, description: tool.description, inputSchema };
});

export const MCP_TOOL_NAMES = MCP_TOOLS.map(tool => tool.name);

export function agentGuideText(uri = AGENT_GUIDE_URI) {
	if (uri === AGENT_GUIDE_URI) {
		const lines = [
			"# EnvSync agent guide",
			"",
			"Read this before calling tools.",
			"",
			"Reads return ids, names, and masked stubs. They do not return secret values.",
			"Create, update, and delete of environments and secrets require step-up (`X-EnvSync-Step-Up`) and are still not applied.",
			MCP_CLI_ONLY_MESSAGE,
			"Token Vault tools take a reference id. Do not send a secret value.",
			"",
			"Tool pages:",
			...TOOLS.map(tool => `- ${toolUri(tool.name)} — ${tool.title}`),
		];
		return lines.join("\n");
	}
	const name = uri.startsWith(`${AGENT_GUIDE_URI}/tools/`)
		? uri.slice(`${AGENT_GUIDE_URI}/tools/`.length)
		: "";
	const tool = toolDoc(name);
	if (!tool) return null;
	const args = tool.required?.length ? `Required arguments: ${tool.required.join(", ")}.` : "No required arguments.";
	return [
		`# ${tool.title}`,
		"",
		tool.description,
		"",
		args,
		"",
		tool.guide,
		"",
		tool.mutation === "cud"
			? "This is a create, update, or delete call. Step-up is required."
			: "This is a read call. Step-up is not required.",
	].join("\n");
}

export function guideResources() {
	return [
		{
			uri: AGENT_GUIDE_URI,
			name: "agent-guide",
			description: "How to use EnvSync MCP without writing secrets from the model",
			mimeType: "text/markdown",
		},
		...TOOLS.map(tool => ({
			uri: toolUri(tool.name),
			name: tool.name,
			description: tool.description,
			mimeType: "text/markdown",
		})),
	];
}

export function guidePrompts() {
	return [
		{
			name: "agent_guide",
			description: "Instructions for an agent using EnvSync MCP.",
		},
	];
}

export function guidePromptMessages() {
	return {
		description: "EnvSync agent guide",
		messages: [
			{
				role: "user" as const,
				content: { type: "text" as const, text: agentGuideText() ?? "" },
			},
		],
	};
}
