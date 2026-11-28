import { describe, expect, it } from "vitest";
import { buildBatchJsonl, extractBatchResultText, extractModelIds } from "../src/api";

describe("connection test response", () => {
  it("extracts model ids from an OpenAI-compatible response", () => {
    expect(extractModelIds({ object: "list", data: [{ id: "kimi-k3.1-pro" }, { id: "kimi-k2" }] })).toEqual([
      "kimi-k3.1-pro",
      "kimi-k2"
    ]);
  });

  it("rejects an unexpected response shape", () => {
    expect(extractModelIds({ models: [] })).toBeNull();
  });
});

describe("batch request JSONL", () => {
  it("builds one valid request line", () => {
    const jsonl = buildBatchJsonl("kimi-k3.1-pro", "Design this module.", "request-1");
    const record = JSON.parse(jsonl.trim());
    expect(record.custom_id).toBe("request-1");
    expect(record.method).toBe("POST");
    expect(record.url).toBe("/v1/chat/completions");
    expect(record.body.model).toBe("kimi-k3.1-pro");
    expect(record.body.messages[0].content).toBe("Design this module.");
    expect(jsonl.endsWith("\n")).toBe(true);
  });
});

describe("batch result extraction", () => {
  it("extracts string content", () => {
    const jsonl = JSON.stringify({
      custom_id: "request-1",
      response: {
        status_code: 200,
        body: {
          choices: [{ message: { content: "Result text" } }]
        }
      }
    });
    expect(extractBatchResultText(jsonl)).toBe("Result text");
  });

  it("joins array content parts", () => {
    const jsonl = JSON.stringify({
      custom_id: "request-1",
      response: {
        status_code: 200,
        body: {
          choices: [{ message: { content: [{ type: "text", text: "Hello " }, { type: "text", text: "world" }] } }]
        }
      }
    });
    expect(extractBatchResultText(jsonl)).toBe("Hello world");
  });

  it("rejects multiple result lines", () => {
    const line = JSON.stringify({
      custom_id: "request-1",
      response: { status_code: 200, body: { choices: [{ message: { content: "ok" } }] } }
    });
    expect(() => extractBatchResultText(`${line}\n${line}`)).toThrow("多行");
  });

  it("rejects request-level errors", () => {
    const jsonl = JSON.stringify({
      custom_id: "request-1",
      error: { message: "quota exceeded" }
    });
    expect(() => extractBatchResultText(jsonl)).toThrow("quota exceeded");
  });

  it("rejects HTTP error responses inside the JSONL", () => {
    const jsonl = JSON.stringify({
      custom_id: "request-1",
      response: {
        status_code: 500,
        body: { error: { message: "server error" } }
      }
    });
    expect(() => extractBatchResultText(jsonl)).toThrow("server error");
  });
});
