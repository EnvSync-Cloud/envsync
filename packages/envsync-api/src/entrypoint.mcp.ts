/**
 * MCP root host process. Same image as the API; different command.
 *
 *   bun run src/entrypoint.mcp.ts
 *
 * One MCP server at `/` and `/mcp`: main tools, plus Token Vault tools when
 * the Atrium access token includes the token_vault scope. `/token_vault` and
 * `/token_vault/mcp` stay as legacy aliases of the Token Vault tools.
 * Point mcp.<domain> at this process from deploy config.
 * The API process keeps `/api/mcp` and `/api/token_vault/mcp` unless
 * MCP_API_ALIASES=false.
 */
import "./instrumentation";
import { serveMcp } from "@/app/mcp-server";

const server = await serveMcp();

export default server;
