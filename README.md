# omni-mcp-gateway

![TypeScript](https://img.shields.io/badge/TypeScript-7.1-3178C6?logo=typescript&logoColor=white)
![MCP SDK](https://img.shields.io/badge/MCP_SDK-v2.6_(2026--07--28)-111827)
![Vitest](https://img.shields.io/badge/Vitest-23%2F23_Passing-6E9F18?logo=vitest&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-blue)

A TypeScript **MCP v2 Server**, **Multi-Provider Streaming Tool-Call Normalizer** (OpenAI, Anthropic, Google Gemini), **Indirect Prompt-Injection Firewall & 24-Case Eval Harness**, and built-in **Live Web Workbench**.

Built with strict TypeScript (`NodeNext`), Zod v4 schemas, `@modelcontextprotocol/server` v2, zero external frontend dependencies, and 23 automated Vitest tests.

---

## Architecture

```mermaid
flowchart LR
    subgraph Providers["Upstream Provider SSE Streams"]
        OAI["OpenAI Chat Completions<br/>delta.tool_calls + partial JSON"]
        ANT["Anthropic Messages API<br/>content_block_start + input_json_delta"]
        GEM["Google Gemini<br/>streamGenerateContent functionCall"]
    end

    subgraph Core["omni-mcp-gateway (TypeScript)"]
        SSE["SSE Chunk Buffer Parser<br/>(TCP splits, CRLF, keep-alives)"]
        NORM["UnifiedStreamEvent Normalizer<br/>thinking | text | tool_call_* | done"]
        GUARD["Prompt-Injection Firewall<br/>(ZWSP de-obfuscation + redaction)"]
        EVAL["24-Case Eval Benchmark<br/>(Precision / Recall / F1)"]
    end

    subgraph Surfaces["MCP v2 Transports & Workbench"]
        STDIO["stdio Transport<br/>(Claude Desktop / Cursor)"]
        HTTP["Streamable HTTP (/mcp)<br/>127.0.0.1 + DNS-rebinding guard"]
        UI["Live Web Workbench (/)<br/>Replay, Live API, Firewall, MCP RPC"]
    end

    OAI --> SSE
    ANT --> SSE
    GEM --> SSE
    SSE --> NORM
    NORM --> STDIO
    NORM --> HTTP
    NORM --> UI
    GUARD --> HTTP
    GUARD --> UI
    EVAL --> HTTP
    EVAL --> UI
```

---

## Live Web Workbench (`http://127.0.0.1:8787/`)

Launch the gateway (`npm run dev:http`) to open the built-in Workbench:

1. **Multi-Provider Stream Normalizer:** Switch between **Wire Replay** (zero-key), **Live API** (stream real tool calls from Gemini, OpenAI, or Anthropic through a localhost SSE proxy), and **Paste Raw SSE** to debug raw provider traces.
2. **Indirect Prompt-Injection Firewall & Eval:** Inspect untrusted tool outputs for zero-width Unicode obfuscation and injection patterns, view redacted output, and filter the 24-case labeled benchmark.
3. **Live MCP v2 Protocol Inspector:** Send live `POST /mcp` JSON-RPC 2.0 requests (`tools/list`, `tools/call`, `resources/read`, `prompts/get`) with `MCP-Protocol-Version: 2026-07-28` headers and latency readouts.

### Stream Normalizer
![Stream Normalizer](docs/screenshots/stream-normalizer.png)

### Prompt-Injection Firewall & 24-Case Eval
![Prompt-Injection Firewall](docs/screenshots/injection-firewall.png)

### Live MCP v2 Protocol Inspector
![MCP v2 Inspector](docs/screenshots/mcp-inspector.png)

---

## Key Capabilities

- **Unified Streaming & Tool-Call Normalizer (`src/providers/`):** Translates OpenAI parallel indexed `tool_calls`, Anthropic `content_block_start`/`input_json_delta`, and Gemini `functionCall`/`thought` parts into one typed `AsyncGenerator<UnifiedStreamEvent>`. Handles mid-JSON TCP chunk splits, CRLF endings, and malformed JSON safely.
- **Prompt-Injection Guard & 24-Case Eval Suite (`src/security/`):** Strips and flags invisible zero-width Unicode obfuscation (`\u200B-\u200D`, `\uFEFF`), detects instruction overrides, secret exfiltration, delimiter spoofing, and stealth tool calls, and verifies **100% precision / 100% recall / 100% F1** on 12 indirect attacks + 12 benign tool outputs (including security-adjacent OAuth tickets).
- **MCP v2 Server (`src/mcp/`):** Shared `buildMcpServer()` factory serving both `stdio` and Streamable HTTP (`/mcp`) with loopback `Host`/`Origin` DNS-rebinding protection:
  - Tool `scan_tool_output` (typed `outputSchema` + `structuredContent`, `readOnlyHint: true`)
  - Tool `normalize_provider_sse` (typed `outputSchema`, `isError` on malformed SSE JSON)
  - Resource `gateway://security/eval-summary` (live JSON confusion matrix & F1 metrics)
  - Prompt `audit-tool-response` (reusable untrusted tool-output audit workflow)

---

## Quick Start

```bash
git clone [https://github.com/mmohibali/omni-mcp-gateway.git](https://github.com/mmohibali/omni-mcp-gateway.git)
cd omni-mcp-gateway
npm install
```

### Start the Web Workbench & MCP HTTP Server
```bash
npm run dev:http
# Workbench : [http://127.0.0.1:8787/](http://127.0.0.1:8787/)
# MCP HTTP  : [http://127.0.0.1:8787/mcp](http://127.0.0.1:8787/mcp)
# Health    : [http://127.0.0.1:8787/health](http://127.0.0.1:8787/health)
```

### Run the Terminal Demo (Zero-Key or Live API)
```bash
npm run demo

# Optional live API streaming tool call (Windows cmd):
set GEMINI_API_KEY=your_key_here
npm run demo -- --live
```

### Run Typecheck, Tests & Build
```bash
npm run typecheck
npm test
npm run build
```

---

## Connecting an MCP Client

### `stdio` (Claude Desktop / Cursor / MCP Inspector)
Build first (`npm run build`), then register:

```json
{
  "mcpServers": {
    "omni-mcp-gateway": {
      "command": "node",
      "args": ["/absolute/path/to/omni-mcp-gateway/dist/mcp/stdio.js"]
    }
  }
}
```

### Streamable HTTP (MCP Inspector)
Run `npm run dev:http`, open `npx @modelcontextprotocol/inspector`, and add `http://127.0.0.1:8787/mcp` as a **Streamable HTTP** server.

---

## Test Suite Coverage (23/23 Passing)

| Test File | Tests | Scope |
| :--- | :---: | :--- |
| `tests/normalizers.test.ts` | 5 | OpenAI parallel tools, mid-JSON TCP splits, malformed JSON safety, Anthropic `input_json_delta`, Gemini `functionCall` + `thought` parts |
| `tests/injectionGuard.test.ts` | 4 | Multi-rule redaction, zero-width Unicode de-obfuscation, security-adjacent false-positive checks, 24-case eval benchmark |
| `tests/mcpServer.test.ts` | 8 | Full MCP v2 client-server E2E (`@modelcontextprotocol/client` + `StreamableHTTPClientTransport`), `structuredContent`, `isError`, resources/prompts, DNS-rebinding guards |
| `tests/workbench.test.ts` | 5 | Live HTTP server, Workbench HTML, `/api/samples`, `/api/eval`, `/api/scan`, `/api/normalize`, `/api/live-stream` validation, browser-style `POST /mcp` |
| `tests/smoke.test.ts` | 1 | ESM + TypeScript module loading sanity check |

---

## Project Structure

```text
src/
├── index.ts                     # Public library exports
├── providers/
│   ├── types.ts                 # UnifiedStreamEvent types, SSE buffer parser, turn assembler
│   ├── normalizers.ts           # OpenAI, Anthropic, and Gemini SSE normalizers
│   └── liveClient.ts            # Zero-dependency live streaming callers (OpenAI, Anthropic, Gemini)
├── security/
│   ├── injectionGuard.ts        # Prompt-injection scanner + Unicode sanitizer
│   └── evalDataset.ts           # 24-case labeled benchmark + precision/recall/F1 runner
├── mcp/
│   ├── server.ts                # Shared MCP v2 server factory (tools, resource, prompt)
│   ├── stdio.ts                 # stdio transport entrypoint
│   ├── http.ts                  # Streamable HTTP transport, Workbench routes, rebinding guards
│   ├── samples.ts               # Provider SSE wire captures & security test presets
│   └── consoleHtml.ts           # Built-in Carbon Web Workbench UI
└── demo/
    └── cli.ts                   # Zero-key replay demo & optional --live API runner
```

## License

MIT