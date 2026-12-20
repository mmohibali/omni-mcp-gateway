export const GATEWAY_VERSION = "1.0.0";

export {
  parseSseStream,
  assembleTurn,
  type ProviderName,
  type UnifiedStreamEvent,
  type AssembledTurn,
} from "./providers/types.js";

export {
  normalizeOpenAiStream,
  normalizeAnthropicStream,
  normalizeGeminiStream,
  normalizeProviderStream,
} from "./providers/normalizers.js";

export {
  scanToolOutput,
  type FindingSeverity,
  type InjectionFinding,
  type ScanResult,
} from "./security/injectionGuard.js";

export {
  INJECTION_EVAL_DATASET,
  evaluateInjectionGuard,
  type EvalLabel,
  type EvalCase,
  type EvalMetrics,
} from "./security/evalDataset.js";

export { buildMcpServer } from "./mcp/server.js";
export {
  createGatewayHttpServer,
  isAllowedLocalHost,
  isAllowedLocalOrigin,
} from "./mcp/http.js";