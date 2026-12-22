import { createMcpHandler } from "@modelcontextprotocol/server";
import { createMcpExpressApp } from "@modelcontextprotocol/express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createServer } from "./server.js";

/**
 * Optional Streamable HTTP entry point for remote MCP clients such as a
 * claude.ai custom connector.
 *
 *   claude.ai ──HTTPS──► tunnel (ngrok) ──► http://127.0.0.1:3000/mcp
 *
 * The tools, schemas and rules are the same as the stdio server: this file
 * only swaps the transport. Run with:  npm run start:http
 *
 * Environment variables:
 *   PORT           local port to listen on (default 3000, loopback only)
 *   TUNNEL_HOST    public hostname of the tunnel, e.g. ab12-cd34.ngrok-free.app
 *                  (host only; "https://..." is accepted and normalised).
 *                  Required behind a tunnel, otherwise the Express host check
 *                  answers 403 Invalid Host.
 *   MCP_AUTH_TOKEN optional static bearer token. When set, every request must
 *                  send "Authorization: Bearer <token>", otherwise 401.
 */

const PORT = Number(process.env.PORT ?? 3000);

/** "https://abc.ngrok-free.app/path" or "abc.ngrok-free.app" -> "abc.ngrok-free.app" */
function toHostname(raw: string | undefined): string | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  try {
    return new URL(value.includes("://") ? value : `https://${value}`).hostname;
  } catch {
    return undefined;
  }
}

const tunnelHost = toHostname(process.env.TUNNEL_HOST);
const allowedHosts = ["localhost", "127.0.0.1", ...(tunnelHost ? [tunnelHost] : [])];

// Express app with JSON body parsing and Host/Origin validation (DNS-rebinding guard).
const app = createMcpExpressApp({ allowedHosts });

// One handler for the whole process. createMcpHandler calls our createServer()
// factory for every request, and the in-memory orders array is shared, so a
// cancellation made in one call is visible to the next call.
const handler = createMcpHandler(createServer);
const nodeHandler = toNodeHandler(handler);

const authToken = process.env.MCP_AUTH_TOKEN;

// Optional static bearer check in front of the MCP handler.
app.all(
  "/mcp",
  (req, res, next) => {
    if (!authToken) return next();
    if (req.headers.authorization === `Bearer ${authToken}`) return next();
    res
      .set("WWW-Authenticate", 'Bearer realm="order-management-mcp"')
      .status(401)
      .json({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Unauthorized: send Authorization: Bearer <token>." },
        id: null,
      });
    return;
  },
  (req, res) => {
    // createMcpExpressApp already parsed the JSON body; hand it to the adapter.
    void nodeHandler(req, res, req.body);
  },
);

const server = app.listen(PORT, "127.0.0.1", () => {
  console.error(`[order-management-mcp] HTTP MCP endpoint: http://127.0.0.1:${PORT}/mcp`);
  if (tunnelHost) {
    console.error(
      `[order-management-mcp] public URL for a claude.ai custom connector: https://${tunnelHost}/mcp`,
    );
  } else {
    console.error(
      "[order-management-mcp] TUNNEL_HOST is not set: only localhost requests will be accepted",
    );
  }
  if (authToken) {
    console.error("[order-management-mcp] MCP_AUTH_TOKEN is set: requests need Authorization: Bearer <token>");
  }
});

server.on("error", (error: NodeJS.ErrnoException) => {
  console.error(`[order-management-mcp] failed to listen on ${PORT}: ${error.message}`);
  process.exit(1);
});
