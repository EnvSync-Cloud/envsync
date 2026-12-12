export const AGENT_GUIDE_URI_PREFIX = "envsync://agent-guide/tools/";

export type GuideTool = {
	name: string;
	description: string;
	inputSchema: unknown;
	outputSchema?: unknown;
	scope?: string;
	stepUp?: boolean;
	example?: unknown;
};

export function agentGuideResources(tools: readonly GuideTool[]) {
	return tools.map(tool => ({
		uri: `${AGENT_GUIDE_URI_PREFIX}${tool.name}`,
		name: tool.name,
		description: tool.description,
		mimeType: "application/json",
	}));
}

export function readAgentGuide(tools: readonly GuideTool[], uri: string) {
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
