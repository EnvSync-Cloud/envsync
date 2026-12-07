/**
 * MCP root host process. Same image as the API; different command.
 *
 *   bun run src/entrypoint.mcp.ts
 *
 * Serves main MCP at `/` and `/mcp`, and Token Vault MCP at `/token_vault`
 * and `/token_vault/mcp`. Point mcp.<domain> at this process from deploy config.
 * The API process keeps `/api/mcp` and `/api/token_vault/mcp` unless
 * MCP_API_ALIASES=false.
 */
import "./instrumentation";
import { serveMcp } from "@/app/mcp-server";

const server = await serveMcp();

export default server;
