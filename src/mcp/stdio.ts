#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { buildMcpServer } from "./server.js";

const handle = await serveStdio(buildMcpServer);
console.error("omni-mcp-gateway listening on stdio");

process.on("SIGINT", () => {
  void handle.close();
});