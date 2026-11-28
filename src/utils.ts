import type { BatchNoteMeta, BatchStatus, CompletionWindow } from "./types";

export const ACTIVE_STATUSES: ReadonlySet<BatchStatus> = new Set<BatchStatus>([
  "validating",
  "pending",
  "in_progress",
  "finalizing",
  "cancelling"
]);

export const TERMINAL_STATUSES: ReadonlySet<BatchStatus> = new Set<BatchStatus>([
  "completed",
  "failed",
  "expired",
  "cancelled"
]);

export const COMPLETION_WINDOWS: readonly CompletionWindow[] = ["12h", "24h", "7d"];

export function isActiveStatus(status: string): status is BatchStatus {
  return ACTIVE_STATUSES.has(status as BatchStatus);
}

export function isTerminalStatus(status: string): status is BatchStatus {
  return TERMINAL_STATUSES.has(status as BatchStatus);
}

export function completionWindowToMs(window: CompletionWindow): number {
  if (window === "12h") {
    return 12 * 60 * 60 * 1000;
  }
  if (window === "7d") {
    return 7 * 24 * 60 * 60 * 1000;
  }
  return 24 * 60 * 60 * 1000;
}

export function isCompletionWindow(value: unknown): value is CompletionWindow {
  return value === "12h" || value === "24h" || value === "7d";
}

export function parseDateValue(value: string | undefined | null): Date | null {
  if (!value) {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatLocalDateTime(value: string | Date | null | undefined): string {
  if (!value) {
    return "—";
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }
  const pad = (part: number): string => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes()
  )}`;
}

export function formatCountdown(target: Date, now = new Date()): string {
  const remaining = target.getTime() - now.getTime();
  if (remaining <= 0) {
    return "已到计划时间";
  }
  const totalMinutes = Math.ceil(remaining / 60000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return `${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes}m`;
}

export function computeScheduledFetch(
  completionWindow: CompletionWindow,
  bufferMinutes: number,
  from = new Date()
): string {
  const due = new Date(from.getTime() + completionWindowToMs(completionWindow) + bufferMinutes * 60 * 1000);
  return due.toISOString();
}

export function resultIsPlaceholder(content: string): boolean {
  const trimmed = content.trim();
  return trimmed.length === 0 || trimmed.startsWith("> 提交后");
}

export function hasFetchedResult(meta: BatchNoteMeta, resultContent: string): boolean {
  if (meta.resultFetchedAt.trim().length > 0) {
    return true;
  }
  if (meta.resultBatchId && meta.resultBatchId !== meta.batchId) {
    return false;
  }
  return !resultIsPlaceholder(resultContent);
}

export function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  return `${value.slice(0, Math.max(0, maxLength - 1))}…`;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
