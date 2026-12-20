import type { ProviderName } from "./types.js";

export interface LiveStreamRequest {
  provider: ProviderName;
  apiKey: string;
  prompt: string;
  model?: string;
}

const DEFAULT_MODELS: Record<ProviderName, string> = {
  gemini: "gemini-2.5-flash",
  openai: "gpt-4o-mini",
  anthropic: "claude-sonnet-4-20250514",
};

async function* readResponseStream(
  body: ReadableStream<Uint8Array>
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      if (chunk) yield chunk;
    }
    const tail = decoder.decode();
    if (tail) yield tail;
  } finally {
    reader.releaseLock();
  }
}

/**
 * Sends a real streaming tool-call request to OpenAI, Anthropic, or Google Gemini
 * and yields raw SSE text chunks directly from the upstream HTTP stream.
 */
export async function* streamLiveProvider(
  req: LiveStreamRequest
): AsyncGenerator<string> {
  const model = req.model?.trim() || DEFAULT_MODELS[req.provider];
  let response: Response;

  if (req.provider === "gemini") {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:streamGenerateContent?alt=sse&key=${encodeURIComponent(req.apiKey)}`;
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: req.prompt }] }],
        tools: [
          {
            functionDeclarations: [
              {
                name: "get_weather",
                description: "Get current weather conditions for a city.",
                parameters: {
                  type: "OBJECT",
                  properties: {
                    city: { type: "STRING" },
                    units: { type: "STRING", enum: ["metric", "imperial"] },
                  },
                  required: ["city"],
                },
              },
              {
                name: "convert_currency",
                description: "Convert an amount from one currency to another.",
                parameters: {
                  type: "OBJECT",
                  properties: {
                    amount: { type: "NUMBER" },
                    from: { type: "STRING" },
                    to: { type: "STRING" },
                  },
                  required: ["amount", "from", "to"],
                },
              },
            ],
          },
        ],
      }),
    });
  } else if (req.provider === "openai") {
    response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${req.apiKey}`,
      },
      body: JSON.stringify({
        model,
        stream: true,
        messages: [{ role: "user", content: req.prompt }],
        tools: [
          {
            type: "function",
            function: {
              name: "get_weather",
              description: "Get current weather conditions for a city.",
              parameters: {
                type: "object",
                properties: {
                  city: { type: "string" },
                  units: { type: "string", enum: ["metric", "imperial"] },
                },
                required: ["city"],
              },
            },
          },
          {
            type: "function",
            function: {
              name: "convert_currency",
              description: "Convert an amount from one currency to another.",
              parameters: {
                type: "object",
                properties: {
                  amount: { type: "number" },
                  from: { type: "string" },
                  to: { type: "string" },
                },
                required: ["amount", "from", "to"],
              },
            },
          },
        ],
      }),
    });
  } else {
    response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": req.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        stream: true,
        messages: [{ role: "user", content: req.prompt }],
        tools: [
          {
            name: "get_weather",
            description: "Get current weather conditions for a city.",
            input_schema: {
              type: "object",
              properties: {
                city: { type: "string" },
                units: { type: "string", enum: ["metric", "imperial"] },
              },
              required: ["city"],
            },
          },
          {
            name: "convert_currency",
            description: "Convert an amount from one currency to another.",
            input_schema: {
              type: "object",
              properties: {
                amount: { type: "number" },
                from: { type: "string" },
                to: { type: "string" },
              },
              required: ["amount", "from", "to"],
            },
          },
        ],
      }),
    });
  }

  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => "");
    throw new Error(
      `${req.provider} API HTTP ${response.status}: ${errText.slice(0, 240)}`
    );
  }

  yield* readResponseStream(response.body);
}