import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { pathToFileURL } from "node:url";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { buildMcpServer } from "./server.js";

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function isAllowedLocalHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const hostname = hostHeader.replace(/:\d+$/, "").toLowerCase();
  return LOCAL_HOSTS.has(hostname);
}

export function isAllowedLocalOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return true;
  try {
    const parsed = new URL(originHeader);
    return LOCAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function createGatewayHttpServer() {
  const mcpHandler = createMcpHandler(buildMcpServer);
  const nodeHandler = toNodeHandler(mcpHandler);

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (!isAllowedLocalHost(req.headers.host)) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Forbidden: invalid Host header" }));
      return;
    }

    if (!isAllowedLocalOrigin(req.headers.origin)) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Forbidden: invalid Origin header" }));
      return;
    }

    const path = (req.url ?? "").split("?")[0];
    if (path === "/mcp") {
      void nodeHandler(req, res);
      return;
    }

    if (path === "/health" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", server: "omni-mcp-gateway" }));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not Found" }));
  });

  return { server, mcpHandler };
}

const entryArg = process.argv[1];
if (
  entryArg &&
  pathToFileURL(entryArg).href.toLowerCase() === import.meta.url.toLowerCase()
) {
  const port = Number(process.env.PORT ?? 8787);
  const { server, mcpHandler } = createGatewayHttpServer();

  server.listen(port, "127.0.0.1", () => {
    console.error(
      `omni-mcp-gateway HTTP listening on http://127.0.0.1:${port}/mcp`
    );
  });

  process.on("SIGINT", () => {
    server.close();
    void mcpHandler.close();
  });
}