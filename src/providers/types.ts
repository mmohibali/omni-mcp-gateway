export type ProviderName = "openai" | "anthropic" | "gemini";

export type UnifiedStreamEvent =
  | { type: "thinking_delta"; provider: ProviderName; delta: string }
  | { type: "text_delta"; provider: ProviderName; delta: string }
  | { type: "tool_call_start"; provider: ProviderName; id: string; name: string }
  | { type: "tool_call_delta"; provider: ProviderName; id: string; argsDelta: string }
  | {
      type: "tool_call_end";
      provider: ProviderName;
      id: string;
      name: string;
      arguments: Record<string, unknown>;
    }
  | { type: "done"; provider: ProviderName; finishReason: string };

export interface AssembledTurn {
  provider: ProviderName | null;
  thinking: string;
  text: string;
  toolCalls: Array<{
    id: string;
    name: string;
    arguments: Record<string, unknown>;
  }>;
  finishReason: string | null;
}

/**
 * Parses arbitrary UTF-8 network chunks into SSE `data:` payloads.
 * Handles mid-line TCP splits, CRLF endings, keep-alive comments, and `[DONE]`.
 */
export async function* parseSseStream(
  chunks: AsyncIterable<string>
): AsyncGenerator<string> {
  let buffer = "";

  for await (const chunk of chunks) {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(":") || !trimmed.startsWith("data:")) {
        continue;
      }
      const payload = trimmed.slice(5).trim();
      if (payload === "" || payload === "[DONE]") {
        continue;
      }
      yield payload;
    }
  }

  const trailing = buffer.trim();
  if (trailing.startsWith("data:")) {
    const payload = trailing.slice(5).trim();
    if (payload !== "" && payload !== "[DONE]") {
      yield payload;
    }
  }
}

/** Collects a UnifiedStreamEvent generator into a single structured assistant turn. */
export async function assembleTurn(
  stream: AsyncIterable<UnifiedStreamEvent>
): Promise<AssembledTurn> {
  const result: AssembledTurn = {
    provider: null,
    thinking: "",
    text: "",
    toolCalls: [],
    finishReason: null,
  };

  for await (const evt of stream) {
    result.provider = evt.provider;
    if (evt.type === "thinking_delta") {
      result.thinking += evt.delta;
    } else if (evt.type === "text_delta") {
      result.text += evt.delta;
    } else if (evt.type === "tool_call_end") {
      result.toolCalls.push({
        id: evt.id,
        name: evt.name,
        arguments: evt.arguments,
      });
    } else if (evt.type === "done") {
      result.finishReason = evt.finishReason;
    }
  }

  return result;
}