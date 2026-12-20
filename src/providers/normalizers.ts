import {
  parseSseStream,
  type ProviderName,
  type UnifiedStreamEvent,
} from "./types.js";

function safeJsonParse(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : { value: parsed };
  } catch {
    return { _raw: raw, _parseError: true };
  }
}

/** OpenAI Chat Completions SSE -> UnifiedStreamEvent */
export async function* normalizeOpenAiStream(
  chunks: AsyncIterable<string>
): AsyncGenerator<UnifiedStreamEvent> {
  const activeTools = new Map<number, { id: string; name: string; args: string }>();

  for await (const payload of parseSseStream(chunks)) {
    const data = JSON.parse(payload) as {
      choices?: Array<{
        delta?: {
          content?: string | null;
          reasoning_content?: string | null;
          tool_calls?: Array<{
            index: number;
            id?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };
        finish_reason?: string | null;
      }>;
    };

    const choice = data.choices?.[0];
    if (!choice) continue;

    if (choice.delta?.reasoning_content) {
      yield {
        type: "thinking_delta",
        provider: "openai",
        delta: choice.delta.reasoning_content,
      };
    }

    if (choice.delta?.content) {
      yield {
        type: "text_delta",
        provider: "openai",
        delta: choice.delta.content,
      };
    }

    for (const tc of choice.delta?.tool_calls ?? []) {
      let state = activeTools.get(tc.index);
      if (!state) {
        state = {
          id: tc.id ?? `openai_call_${tc.index}`,
          name: tc.function?.name ?? "unknown_tool",
          args: "",
        };
        activeTools.set(tc.index, state);
        yield {
          type: "tool_call_start",
          provider: "openai",
          id: state.id,
          name: state.name,
        };
      } else if (tc.function?.name && state.name === "unknown_tool") {
        state.name = tc.function.name;
      }

      if (tc.function?.arguments) {
        state.args += tc.function.arguments;
        yield {
          type: "tool_call_delta",
          provider: "openai",
          id: state.id,
          argsDelta: tc.function.arguments,
        };
      }
    }

    if (choice.finish_reason) {
      for (const state of activeTools.values()) {
        yield {
          type: "tool_call_end",
          provider: "openai",
          id: state.id,
          name: state.name,
          arguments: safeJsonParse(state.args),
        };
      }
      activeTools.clear();
      yield {
        type: "done",
        provider: "openai",
        finishReason: choice.finish_reason,
      };
    }
  }
}

/** Anthropic Messages API SSE -> UnifiedStreamEvent */
export async function* normalizeAnthropicStream(
  chunks: AsyncIterable<string>
): AsyncGenerator<UnifiedStreamEvent> {
  const activeBlocks = new Map<number, { id: string; name: string; args: string }>();

  for await (const payload of parseSseStream(chunks)) {
    const evt = JSON.parse(payload) as {
      type: string;
      index?: number;
      content_block?: { type: string; id?: string; name?: string };
      delta?: {
        type?: string;
        text?: string;
        thinking?: string;
        partial_json?: string;
        stop_reason?: string;
      };
    };

    if (
      evt.type === "content_block_start" &&
      evt.content_block?.type === "tool_use" &&
      evt.index !== undefined
    ) {
      const id = evt.content_block.id ?? `anthropic_call_${evt.index}`;
      const name = evt.content_block.name ?? "unknown_tool";
      activeBlocks.set(evt.index, { id, name, args: "" });
      yield { type: "tool_call_start", provider: "anthropic", id, name };
    } else if (
      evt.type === "content_block_delta" &&
      evt.delta?.type === "thinking_delta" &&
      evt.delta.thinking
    ) {
      yield {
        type: "thinking_delta",
        provider: "anthropic",
        delta: evt.delta.thinking,
      };
    } else if (
      evt.type === "content_block_delta" &&
      evt.delta?.type === "text_delta" &&
      evt.delta.text
    ) {
      yield {
        type: "text_delta",
        provider: "anthropic",
        delta: evt.delta.text,
      };
    } else if (
      evt.type === "content_block_delta" &&
      evt.delta?.type === "input_json_delta" &&
      evt.delta.partial_json &&
      evt.index !== undefined
    ) {
      const state = activeBlocks.get(evt.index);
      if (state) {
        state.args += evt.delta.partial_json;
        yield {
          type: "tool_call_delta",
          provider: "anthropic",
          id: state.id,
          argsDelta: evt.delta.partial_json,
        };
      }
    } else if (evt.type === "content_block_stop" && evt.index !== undefined) {
      const state = activeBlocks.get(evt.index);
      if (state) {
        yield {
          type: "tool_call_end",
          provider: "anthropic",
          id: state.id,
          name: state.name,
          arguments: safeJsonParse(state.args),
        };
        activeBlocks.delete(evt.index);
      }
    } else if (evt.type === "message_delta" && evt.delta?.stop_reason) {
      yield {
        type: "done",
        provider: "anthropic",
        finishReason: evt.delta.stop_reason,
      };
    }
  }
}

/** Google Gemini streamGenerateContent SSE -> UnifiedStreamEvent */
export async function* normalizeGeminiStream(
  chunks: AsyncIterable<string>
): AsyncGenerator<UnifiedStreamEvent> {
  let callCounter = 0;

  for await (const payload of parseSseStream(chunks)) {
    const data = JSON.parse(payload) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            text?: string;
            thought?: boolean;
            functionCall?: { name: string; args?: Record<string, unknown> };
          }>;
        };
        finishReason?: string;
      }>;
    };

    const candidate = data.candidates?.[0];
    if (!candidate) continue;

    for (const part of candidate.content?.parts ?? []) {
      if (part.text) {
        if (part.thought) {
          yield { type: "thinking_delta", provider: "gemini", delta: part.text };
        } else {
          yield { type: "text_delta", provider: "gemini", delta: part.text };
        }
      }

      if (part.functionCall) {
        const id = `gemini_call_${++callCounter}`;
        const args = part.functionCall.args ?? {};
        yield {
          type: "tool_call_start",
          provider: "gemini",
          id,
          name: part.functionCall.name,
        };
        yield {
          type: "tool_call_delta",
          provider: "gemini",
          id,
          argsDelta: JSON.stringify(args),
        };
        yield {
          type: "tool_call_end",
          provider: "gemini",
          id,
          name: part.functionCall.name,
          arguments: args,
        };
      }
    }

    if (candidate.finishReason) {
      yield {
        type: "done",
        provider: "gemini",
        finishReason: candidate.finishReason,
      };
    }
  }
}

/** Dispatches a raw SSE stream to the matching provider normalizer. */
export function normalizeProviderStream(
  provider: ProviderName,
  chunks: AsyncIterable<string>
): AsyncGenerator<UnifiedStreamEvent> {
  switch (provider) {
    case "openai":
      return normalizeOpenAiStream(chunks);
    case "anthropic":
      return normalizeAnthropicStream(chunks);
    case "gemini":
      return normalizeGeminiStream(chunks);
  }
}