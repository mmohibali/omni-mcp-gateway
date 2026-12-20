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