import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./server.js";

/**
 * Entry point: serve the order-management MCP server over stdio.
 *
 * serveStdio reads JSON-RPC requests from stdin and writes responses to
 * stdout. stdout belongs to the protocol, so this server never uses
 * console.log - the banner below goes to stderr instead.
 *
 * Run in a terminal it looks idle after the banner: that is correct, it is
 * waiting for a client (MCP Inspector, Claude Code, ...) to talk to it.
 */
void serveStdio(createServer);
console.error("[order-management-mcp] running on stdio - waiting for a client");
