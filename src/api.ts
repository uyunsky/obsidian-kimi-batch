import type { BatchObject, BatchStatus } from "./types";
import { KimiApiError } from "./types";
import { errorMessage, isHttpsUrl, isRecord, normalizeBaseUrl } from "./utils";

export interface ApiConfig {
  apiKey: string;
  baseUrl: string;
}

export interface CreateBatchInput {
  inputFileId: string;
  completionWindow: string;
}

export interface ConnectionTestResult {
  modelCount: number;
  firstModel: string;
}

const REQUEST_TIMEOUT_MS = 60_000;

export class KimiBatchApi {
  constructor(private readonly getConfig: () => ApiConfig) {}

  async uploadFile(content: string, purpose: "batch" = "batch"): Promise<string> {
    this.requireApiKey();
    const formData = new FormData();
    formData.append("purpose", purpose);
    formData.append("file", new Blob([content], { type: "application/jsonl" }), "batch_requests.jsonl");
    const response = await this.request("/files", {
      method: "POST",
      body: formData
    });
    const data = await readJsonResponse(response);
    if (!isRecord(data) || typeof data.id !== "string") {
      throw new KimiApiError("文件上传成功，但响应中缺少 file id。", response.status);
    }
    return data.id;
  }

  async createBatch(input: CreateBatchInput): Promise<BatchObject> {
    this.requireApiKey();
    const response = await this.request("/batches", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        input_file_id: input.inputFileId,
        endpoint: "/v1/chat/completions",
        completion_window: input.completionWindow
      })
    });
    return parseBatch(await readJsonResponse(response), response.status);
  }

  async retrieveBatch(batchId: string): Promise<BatchObject> {
    this.requireApiKey();
    const response = await this.request(`/batches/${encodeURIComponent(batchId)}`, {
      method: "GET"
    });
    return parseBatch(await readJsonResponse(response), response.status);
  }

  async downloadFile(fileId: string): Promise<string> {
    this.requireApiKey();
    const response = await this.request(`/files/${encodeURIComponent(fileId)}/content`, {
      method: "GET"
    });
    return response.text();
  }

  async testConnection(): Promise<ConnectionTestResult> {
    this.requireApiKey();
    const response = await this.request("/models", { method: "GET" });
    const models = extractModelIds(await readJsonResponse(response));
    if (!models) {
      throw new KimiApiError("连接成功，但 /models 响应格式不正确。", response.status);
    }
    return {
      modelCount: models.length,
      firstModel: models[0] ?? ""
    };
  }

  private requireApiKey(): void {
    if (!this.getConfig().apiKey.trim()) {
      throw new KimiApiError("尚未配置 Kimi API Key。请打开插件设置或设置环境变量 MOONSHOT_API_KEY。");
    }
  }

  private async request(path: string, init: RequestInit): Promise<Response> {
    const config = this.getConfig();
    const baseUrl = normalizeBaseUrl(config.baseUrl);
    if (!isHttpsUrl(baseUrl)) {
      throw new KimiApiError("Base URL 必须使用 HTTPS。");
    }
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${config.apiKey.trim()}`);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        ...init,
        headers,
        signal: controller.signal
      });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new KimiApiError(`网络请求超时（${REQUEST_TIMEOUT_MS / 1000} 秒）。`);
      }
      throw new KimiApiError(`网络请求失败：${errorMessage(error)}`);
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok) {
      throw new KimiApiError(await readApiError(response), response.status);
    }
    return response;
  }
}

export function extractModelIds(data: unknown): string[] | null {
  if (!isRecord(data) || !Array.isArray(data.data)) {
    return null;
  }
  return data.data
    .map((item) => (isRecord(item) && typeof item.id === "string" ? item.id : ""))
    .filter((id) => id.length > 0);
}

export function buildBatchJsonl(model: string, prompt: string, customId: string): string {
  return `${JSON.stringify({
    custom_id: customId,
    method: "POST",
    url: "/v1/chat/completions",
    body: {
      model,
      messages: [{ role: "user", content: prompt }]
    }
  })}\n`;
}

export function extractBatchResultText(jsonl: string): string {
  const lines = jsonl
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) {
    throw new KimiApiError("结果文件为空。");
  }
  if (lines.length > 1) {
    throw new KimiApiError("当前版本仅支持单请求 Batch，结果文件包含多行。");
  }
  let record: unknown;
  try {
    record = JSON.parse(lines[0]);
  } catch (error) {
    throw new KimiApiError(`结果 JSONL 解析失败：${errorMessage(error)}`);
  }
  if (!isRecord(record)) {
    throw new KimiApiError("结果文件格式不是对象。");
  }
  if (record.error) {
    throw new KimiApiError(`Batch 请求返回错误：${describeApiError(record.error)}`);
  }
  const response = record.response;
  if (!isRecord(response)) {
    throw new KimiApiError("结果文件缺少 response 字段。");
  }
  if (typeof response.status_code === "number" && response.status_code >= 400) {
    throw new KimiApiError(`Batch 请求失败，HTTP ${response.status_code}：${describeApiError(response.body)}`);
  }
  const body = response.body;
  if (!isRecord(body) || !Array.isArray(body.choices) || body.choices.length === 0) {
    throw new KimiApiError("结果文件缺少 choices。");
  }
  const firstChoice = body.choices[0];
  if (!isRecord(firstChoice) || !isRecord(firstChoice.message)) {
    throw new KimiApiError("结果文件缺少 message。");
  }
  const content = firstChoice.message.content;
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    const text = content
      .map((part) => (isRecord(part) && typeof part.text === "string" ? part.text : ""))
      .join("");
    if (text.trim()) {
      return text;
    }
  }
  throw new KimiApiError("结果消息中没有文本内容。");
}

async function readJsonResponse(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new KimiApiError(`API 响应不是合法 JSON：${errorMessage(error)}`, response.status);
  }
}

async function readApiError(response: Response): Promise<string> {
  const text = await response.text();
  try {
    const data = JSON.parse(text);
    return describeApiError(data) || `Kimi API 请求失败（HTTP ${response.status}）。`;
  } catch {
    return text.trim() || `Kimi API 请求失败（HTTP ${response.status}）。`;
  }
}

function parseBatch(data: unknown, status: number): BatchObject {
  if (!isRecord(data) || typeof data.id !== "string" || typeof data.status !== "string") {
    throw new KimiApiError("Batch 响应格式不正确。", status);
  }
  return {
    ...(data as unknown as BatchObject),
    id: data.id,
    status: data.status as BatchStatus
  };
}

function describeApiError(value: unknown): string {
  if (!value) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (isRecord(value)) {
    if (typeof value.message === "string") {
      return value.message;
    }
    if (isRecord(value.error) && typeof value.error.message === "string") {
      return value.error.message;
    }
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
