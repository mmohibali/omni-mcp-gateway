import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { pathToFileURL } from "node:url";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { buildMcpServer } from "./server.js";
import { CONSOLE_HTML } from "./consoleHtml.js";
import { PROVIDER_SSE_SAMPLES, SECURITY_PRESETS } from "./samples.js";
import { normalizeProviderStream } from "../providers/normalizers.js";
import { streamLiveProvider } from "../providers/liveClient.js";
import {
  assembleTurn,
  type ProviderName,
  type UnifiedStreamEvent,
} from "../providers/types.js";
import { scanToolOutput } from "../security/injectionGuard.js";
import {
  evaluateInjectionGuard,
  INJECTION_EVAL_DATASET,
} from "../security/evalDataset.js";

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const VALID_PROVIDERS = new Set<ProviderName>(["openai", "anthropic", "gemini"]);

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

async function readJsonBody(
  req: IncomingMessage
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    totalBytes += buf.length;
    if (totalBytes > 1_048_576) {
      throw new Error("Request body exceeds 1MB limit");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return {};
  const parsed: unknown = JSON.parse(raw);
  return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {};
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

async function* iterateStrings(items: string[]): AsyncGenerator<string> {
  for (const item of items) yield item;
}

async function* tapChunks(
  source: AsyncIterable<string>,
  onChunk: (chunk: string) => void
): AsyncGenerator<string> {
  for await (const chunk of source) {
    onChunk(chunk);
    yield chunk;
  }
}

export function createGatewayHttpServer() {
  const mcpHandler = createMcpHandler(buildMcpServer);
  const nodeHandler = toNodeHandler(mcpHandler);

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (!isAllowedLocalHost(req.headers.host)) {
      sendJson(res, 403, { error: "Forbidden: invalid Host header" });
      return;
    }

    if (!isAllowedLocalOrigin(req.headers.origin)) {
      sendJson(res, 403, { error: "Forbidden: invalid Origin header" });
      return;
    }

    const path = (req.url ?? "").split("?")[0];

    if (path === "/mcp") {
      void nodeHandler(req, res);
      return;
    }

    if (path === "/" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(CONSOLE_HTML);
      return;
    }

    if (path === "/health" && req.method === "GET") {
      sendJson(res, 200, { status: "ok", server: "omni-mcp-gateway" });
      return;
    }

    if (path === "/api/samples" && req.method === "GET") {
      sendJson(res, 200, {
        providers: PROVIDER_SSE_SAMPLES,
        securityPresets: SECURITY_PRESETS,
      });
      return;
    }

    if (path === "/api/eval" && req.method === "GET") {
      const metrics = evaluateInjectionGuard();
      const cases = INJECTION_EVAL_DATASET.map((c) => {
        const scan = scanToolOutput(c.payload);
        const predicted = scan.safe ? "benign" : "malicious";
        return {
          id: c.id,
          label: c.label,
          category: c.category,
          payload: c.payload,
          riskScore: scan.riskScore,
          passed: predicted === c.label,
        };
      });
      sendJson(res, 200, { metrics, cases });
      return;
    }

    if (path === "/api/scan" && req.method === "POST") {
      void readJsonBody(req)
        .then((body) => {
          const text = typeof body["text"] === "string" ? body["text"] : "";
          if (!text.trim()) {
            sendJson(res, 400, { error: "Field 'text' is required." });
            return;
          }
          sendJson(res, 200, scanToolOutput(text));
        })
        .catch((err: unknown) => {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : "Invalid JSON",
          });
        });
      return;
    }

    if (path === "/api/normalize" && req.method === "POST") {
      void readJsonBody(req)
        .then(async (body) => {
          const provider = body["provider"];
          const chunks = body["chunks"];
          if (
            typeof provider !== "string" ||
            !VALID_PROVIDERS.has(provider as ProviderName)
          ) {
            sendJson(res, 400, {
              error: "provider must be openai, anthropic, or gemini",
            });
            return;
          }
          if (
            !Array.isArray(chunks) ||
            !chunks.every((c) => typeof c === "string")
          ) {
            sendJson(res, 400, { error: "chunks must be a string array" });
            return;
          }
          const events: UnifiedStreamEvent[] = [];
          for await (const evt of normalizeProviderStream(
            provider as ProviderName,
            iterateStrings(chunks)
          )) {
            events.push(evt);
          }
          const turn = await assembleTurn(
            (async function* () {
              for (const evt of events) yield evt;
            })()
          );
          sendJson(res, 200, { events, turn });
        })
        .catch((err: unknown) => {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : "Failed to normalize SSE",
          });
        });
      return;
    }

    if (path === "/api/live-stream" && req.method === "POST") {
      void readJsonBody(req)
        .then(async (body) => {
          const provider = body["provider"];
          const apiKey = typeof body["apiKey"] === "string" ? body["apiKey"].trim() : "";
          const prompt = typeof body["prompt"] === "string" ? body["prompt"].trim() : "";
          const model = typeof body["model"] === "string" ? body["model"].trim() : undefined;

          if (
            typeof provider !== "string" ||
            !VALID_PROVIDERS.has(provider as ProviderName)
          ) {
            sendJson(res, 400, {
              error: "provider must be openai, anthropic, or gemini",
            });
            return;
          }
          if (!apiKey) {
            sendJson(res, 400, { error: "apiKey is required for live streaming." });
            return;
          }
          if (!prompt) {
            sendJson(res, 400, { error: "prompt is required for live streaming." });
            return;
          }

          res.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
          });

          const emit = (payload: unknown) => {
            res.write(`data: ${JSON.stringify(payload)}\n\n`);
          };

          try {
            const rawStream = streamLiveProvider({
              provider: provider as ProviderName,
              apiKey,
              prompt,
              model,
            });
            const tapped = tapChunks(rawStream, (chunk) => {
              emit({ kind: "raw", chunk });
            });

            const collected: UnifiedStreamEvent[] = [];
            for await (const evt of normalizeProviderStream(
              provider as ProviderName,
              tapped
            )) {
              collected.push(evt);
              emit({ kind: "event", event: evt });
            }

            const turn = await assembleTurn(
              (async function* () {
                for (const evt of collected) yield evt;
              })()
            );
            emit({ kind: "turn", turn });
          } catch (err: unknown) {
            emit({
              kind: "error",
              message: err instanceof Error ? err.message : "Live stream failed",
            });
          } finally {
            res.end();
          }
        })
        .catch((err: unknown) => {
          sendJson(res, 400, {
            error: err instanceof Error ? err.message : "Invalid JSON",
          });
        });
      return;
    }

    sendJson(res, 404, { error: "Not Found" });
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
    console.error(`omni-mcp-gateway Workbench : http://127.0.0.1:${port}/`);
    console.error(`omni-mcp-gateway MCP (HTTP): http://127.0.0.1:${port}/mcp`);
  });

  process.on("SIGINT", () => {
    server.close();
    void mcpHandler.close();
  });
}