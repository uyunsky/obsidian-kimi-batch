import { App, TFile, normalizePath, parseYaml } from "obsidian";
import type { KimiBatchSettings } from "./settings";
import type { BatchNote, BatchNoteMeta, BatchObject, CompletionWindow } from "./types";
import {
  computeScheduledFetch,
  isCompletionWindow,
  isRecord
} from "./utils";

export const PROMPT_START = "<!-- kimi-prompt-start -->";
export const PROMPT_END = "<!-- kimi-prompt-end -->";
export const RESULT_START = "<!-- kimi-result-start -->";
export const RESULT_END = "<!-- kimi-result-end -->";

export interface NoteValidationIssue {
  code: string;
  message: string;
}

interface MarkedSection {
  content: string;
  matched: boolean;
}

interface FrontMatterParse {
  values: Record<string, unknown>;
  raw: string;
  body: string;
}

export async function parseBatchNote(app: App, file: TFile): Promise<BatchNote> {
  const content = await app.vault.cachedRead(file);
  const frontMatter = parseFrontMatter(content);
  const values = frontMatter.values;
  const promptSection = extractMarkedSection(content, PROMPT_START, PROMPT_END);
  const resultSection = extractMarkedSection(content, RESULT_START, RESULT_END);
  const completionWindowRaw = textValue(values.completion_window);
  const completionWindow: CompletionWindow = isCompletionWindow(completionWindowRaw)
    ? completionWindowRaw
    : "24h";
  const meta: BatchNoteMeta = {
    kimiBatch: booleanValue(values.kimi_batch),
    model: textValue(values.model),
    completionWindow,
    batchId: textValue(values.batch_id),
    outputFileId: textValue(values.output_file_id),
    status: textValue(values.status) as BatchNoteMeta["status"],
    scheduledFetch: textValue(values.scheduled_fetch),
    createdAt: textValue(values.created_at),
    resultFetchedAt: textValue(values.result_fetched_at),
    resultBatchId: textValue(values.result_batch_id),
    error: textValue(values.error)
  };
  return {
    file,
    content,
    meta,
    completionWindowRaw,
    prompt: promptSection.content,
    result: resultSection.content,
    hasPromptMarkers: promptSection.matched,
    hasResultMarkers: resultSection.matched
  };
}

export function validateBatchNote(note: BatchNote, settings: KimiBatchSettings): NoteValidationIssue[] {
  const issues: NoteValidationIssue[] = [];
  if (!note.meta.kimiBatch) {
    issues.push({ code: "not-batch-note", message: "当前笔记未设置 kimi_batch: true。" });
  }
  if (!note.hasPromptMarkers) {
    issues.push({ code: "prompt-markers", message: "未找到提示词标记区（kimi-prompt-start/end）。" });
  }
  if (!note.hasResultMarkers) {
    issues.push({ code: "result-markers", message: "未找到结果标记区（kimi-result-start/end）。" });
  }
  if (!note.prompt.trim()) {
    issues.push({ code: "empty-prompt", message: "提示词不能为空。" });
  }
  if (!note.meta.model.trim()) {
    issues.push({ code: "model", message: "frontmatter 中必须填写 model。" });
  }
  if (!isCompletionWindow(note.completionWindowRaw)) {
    issues.push({ code: "completion-window", message: "completion_window 必须是 12h、24h 或 7d。" });
  }
  if (note.prompt.length > settings.maxPromptChars) {
    issues.push({
      code: "prompt-too-large",
      message: `提示词长度 ${note.prompt.length} 超过上限 ${settings.maxPromptChars}。`
    });
  }
  return issues;
}

export function canSubmitNote(note: BatchNote): boolean {
  if (!note.meta.batchId) {
    return true;
  }
  return note.meta.status === "failed" || note.meta.status === "expired" || note.meta.status === "cancelled";
}

export function buildScheduledFetch(
  completionWindow: CompletionWindow,
  settings: KimiBatchSettings,
  from = new Date()
): string {
  return computeScheduledFetch(completionWindow, settings.fetchBufferMinutes, from);
}

export async function writeSubmittedBatch(
  app: App,
  file: TFile,
  batch: BatchObject,
  submittedAt: string,
  scheduledFetch: string
): Promise<void> {
  await updateFrontMatter(app, file, {
    batch_id: batch.id,
    output_file_id: batch.output_file_id ?? "",
    status: batch.status,
    created_at: submittedAt,
    scheduled_fetch: scheduledFetch,
    result_fetched_at: "",
    result_batch_id: "__pending__",
    error: ""
  });
}

export async function writeBatchStatus(
  app: App,
  file: TFile,
  status: string,
  outputFileId?: string | null,
  error?: string
): Promise<void> {
  const updates: Record<string, unknown> = {
    status
  };
  if (outputFileId !== undefined && outputFileId !== null) {
    updates.output_file_id = outputFileId;
  }
  if (error !== undefined) {
    updates.error = error;
  }
  await updateFrontMatter(app, file, updates);
}

export async function writeBatchError(app: App, file: TFile, message: string): Promise<void> {
  await updateFrontMatter(app, file, { error: message });
}

export async function fillBatchResult(
  app: App,
  file: TFile,
  result: string,
  outputFileId: string,
  batchId: string,
  fetchedAt = new Date().toISOString()
): Promise<void> {
  await app.vault.process(file, (content) => replaceMarkedSection(content, RESULT_START, RESULT_END, result));
  await updateFrontMatter(app, file, {
    status: "completed",
    output_file_id: outputFileId,
    result_fetched_at: fetchedAt,
    result_batch_id: batchId,
    error: ""
  });
}

export async function markLegacyResultFetched(app: App, file: TFile, batchId: string): Promise<void> {
  await updateFrontMatter(app, file, {
    result_fetched_at: new Date().toISOString(),
    result_batch_id: batchId,
    error: ""
  });
}

export async function createBatchNote(
  app: App,
  settings: KimiBatchSettings,
  sourcePath?: string
): Promise<TFile> {
  const activeFile = app.workspace.getActiveFile();
  const parent = app.fileManager.getNewFileParent(sourcePath ?? activeFile?.path ?? "");
  const baseName = `Kimi Batch ${formatFileTimestamp(new Date())}`;
  let path = normalizePath(`${parent.path}/${baseName}.md`);
  let suffix = 2;
  while (app.vault.getAbstractFileByPath(path)) {
    path = normalizePath(`${parent.path}/${baseName} ${suffix}.md`);
    suffix += 1;
  }
  const content = buildBatchTemplate(settings);
  const file = await app.vault.create(path, content);
  await app.workspace.getLeaf(false).openFile(file);
  return file;
}

export function buildBatchTemplate(settings: KimiBatchSettings): string {
  const model = JSON.stringify(settings.defaultModel);
  const completionWindow = JSON.stringify(settings.defaultCompletionWindow);
  return `---
kimi_batch: true
model: ${model}
completion_window: ${completionWindow}
batch_id: ""
output_file_id: ""
status: ""
scheduled_fetch: ""
created_at: ""
result_fetched_at: ""
result_batch_id: ""
error: ""
---

# 需求：用户模块设计

> [!info]- Kimi Batch 使用说明
> 在提示词标记之间填写内容，然后执行「Kimi Batch: 提交当前笔记」。
> 提交后可以关闭笔记，插件会在计划时间自动获取结果。
> 可使用 @./docs/spec.md 引用当前笔记相对路径的文本文件（桌面版）；提交前会预览引用清单。
> 结果只会写入下方标记区域，不会修改其他正文。

${PROMPT_START}
请根据以下需求生成详细的软件设计，包括：
- 模块划分
- 数据库表结构（DDL）
- 接口定义（OpenAPI）
- 关键时序说明

需求描述：
...
${PROMPT_END}

## Kimi 结果

${RESULT_START}
> 提交后，结果将自动写入此处。
${RESULT_END}
`;
}

export function replaceMarkedSection(
  content: string,
  startMarker: string,
  endMarker: string,
  replacement: string
): string {
  const pattern = markedSectionPattern(startMarker, endMarker);
  const match = pattern.exec(content);
  if (!match || match.index === undefined) {
    throw new Error(`未找到 ${startMarker} / ${endMarker} 标记。`);
  }
  const before = content.slice(0, match.index + startMarker.length);
  const after = content.slice(match.index + match[0].length - endMarker.length);
  return `${before}\n${replacement.trim()}\n${after}`;
}

function extractMarkedSection(content: string, startMarker: string, endMarker: string): MarkedSection {
  const match = markedSectionPattern(startMarker, endMarker).exec(content);
  if (!match) {
    return { content: "", matched: false };
  }
  return { content: match[1] ?? "", matched: true };
}

function markedSectionPattern(startMarker: string, endMarker: string): RegExp {
  return new RegExp(`${escapeRegExp(startMarker)}([\\s\\S]*?)${escapeRegExp(endMarker)}`);
}

function parseFrontMatter(content: string): FrontMatterParse {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    return { values: {}, raw: "", body: content };
  }
  let values: Record<string, unknown> = {};
  try {
    const parsed = parseYaml(match[1]);
    if (isRecord(parsed)) {
      values = parsed;
    }
  } catch {
    values = {};
  }
  return { values, raw: match[1], body: content.slice(match[0].length) };
}

async function updateFrontMatter(app: App, file: TFile, updates: Record<string, unknown>): Promise<void> {
  await app.fileManager.processFrontMatter(file, (frontMatter) => {
    for (const [key, value] of Object.entries(updates)) {
      if (value === undefined) {
        delete frontMatter[key];
      } else {
        frontMatter[key] = value;
      }
    }
  });
}

function booleanValue(value: unknown): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    return value.toLowerCase() === "true";
  }
  return false;
}

function textValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return String(value);
}

function formatFileTimestamp(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}${pad(
    date.getMinutes()
  )}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
