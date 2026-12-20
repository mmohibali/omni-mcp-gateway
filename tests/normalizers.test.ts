import { describe, it, expect } from "vitest";
import {
  normalizeOpenAiStream,
  normalizeAnthropicStream,
  normalizeGeminiStream,
  normalizeProviderStream,
  assembleTurn,
  type UnifiedStreamEvent,
} from "../src/index.js";

async function* fromChunks(chunks: string[]): AsyncGenerator<string> {
  for (const c of chunks) yield c;
}

async function collect(
  gen: AsyncIterable<UnifiedStreamEvent>
): Promise<UnifiedStreamEvent[]> {
  const out: UnifiedStreamEvent[] = [];
  for await (const evt of gen) out.push(evt);
  return out;
}

describe("multi-provider stream normalizers", () => {
  it("normalizes OpenAI text + parallel split tool-call JSON chunks", async () => {
    const sse = [
      `: keep-alive\r\n`,
      `data: {"choices":[{"delta":{"reasoning_content":"Need weather and time."},"finish_reason":null}]}\r\n`,
      `data: {"choices":[{"delta":{"content":"Checking "},"finish_reason":null}]}\r\n`,
      `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"get_weather","arguments":"{\\"city\\":"}}]},"finish_reason":null}]}\r\n`,
      `data: {"choices":[{"delta":{"tool_calls":[{"index":1,"id":"call_2","function":{"name":"get_time","arguments":"{\\"tz\\":\\"PKT\\"}"}}]},"finish_reason":null}]}\r\n`,
      `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"Karachi\\"}"}}]},"finish_reason":null}]}\r\n`,
      `data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\r\n`,
      `data: [DONE]\r\n`,
    ];

    const turn = await assembleTurn(normalizeOpenAiStream(fromChunks(sse)));
    expect(turn).toEqual({
      provider: "openai",
      thinking: "Need weather and time.",
      text: "Checking ",
      toolCalls: [
        { id: "call_1", name: "get_weather", arguments: { city: "Karachi" } },
        { id: "call_2", name: "get_time", arguments: { tz: "PKT" } },
      ],
      finishReason: "tool_calls",
    });
  });

  it("handles arbitrary mid-JSON network chunk splits in SSE", async () => {
    const fullLine = `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_split","function":{"name":"lookup","arguments":"{\\"q\\":\\"mcp\\"}"}}]},"finish_reason":"tool_calls"}]}\n`;
    const fragmented = [
      fullLine.slice(0, 27),
      fullLine.slice(27, 81),
      fullLine.slice(81),
    ];

    const turn = await assembleTurn(normalizeOpenAiStream(fromChunks(fragmented)));
    expect(turn.toolCalls).toEqual([
      { id: "call_split", name: "lookup", arguments: { q: "mcp" } },
    ]);
  });

  it("gracefully flags malformed tool-call JSON without crashing the stream", async () => {
    const sse = [
      `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_bad","function":{"name":"broken","arguments":"{not-json"}}]},"finish_reason":"tool_calls"}]}\n`,
    ];

    const events = await collect(normalizeOpenAiStream(fromChunks(sse)));
    const endEvt = events.find((e) => e.type === "tool_call_end");
    expect(endEvt).toEqual({
      type: "tool_call_end",
      provider: "openai",
      id: "call_bad",
      name: "broken",
      arguments: { _raw: "{not-json", _parseError: true },
    });
  });

  it("normalizes Anthropic thinking, text, and split input_json_delta tool_use blocks", async () => {
    const sse = [
      `event: content_block_delta\n`,
      `data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Calling weather tool."}}\n`,
      `data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Fetching..."}}\n`,
      `data: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"toolu_1","name":"get_weather"}}\n`,
      `data: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\\"city\\":"}}\n`,
      `data: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"\\"Karachi\\"}"}}\n`,
      `data: {"type":"content_block_stop","index":2}\n`,
      `data: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}\n`,
    ];

    const turn = await assembleTurn(normalizeAnthropicStream(fromChunks(sse)));
    expect(turn).toEqual({
      provider: "anthropic",
      thinking: "Calling weather tool.",
      text: "Fetching...",
      toolCalls: [
        { id: "toolu_1", name: "get_weather", arguments: { city: "Karachi" } },
      ],
      finishReason: "tool_use",
    });
  });

  it("normalizes Gemini thought parts, text, and functionCall parts via dispatcher", async () => {
    const sse = [
      `data: {"candidates":[{"content":{"parts":[{"text":"Checking Karachi forecast","thought":true}]}}]}\n`,
      `data: {"candidates":[{"content":{"parts":[{"text":"Looking up weather"}]}}]}\n`,
      `data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"get_weather","args":{"city":"Karachi"}}}]},"finishReason":"STOP"}]}\n`,
    ];

    const turn = await assembleTurn(
      normalizeProviderStream("gemini", fromChunks(sse))
    );
    expect(turn).toEqual({
      provider: "gemini",
      thinking: "Checking Karachi forecast",
      text: "Looking up weather",
      toolCalls: [
        { id: "gemini_call_1", name: "get_weather", arguments: { city: "Karachi" } },
      ],
      finishReason: "STOP",
    });
  });
});