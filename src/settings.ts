import type { CompletionWindow } from "./types";

export interface KimiBatchSettings {
  apiKey: string;
  baseUrl: string;
  defaultModel: string;
  defaultCompletionWindow: CompletionWindow;
  confirmBeforeSubmit: boolean;
  autoFetch: boolean;
  fetchBufferMinutes: number;
  diagnostics: boolean;
  allowExternalReferences: boolean;
  followSymlinks: boolean;
  respectGitignore: boolean;
  allowSensitiveFiles: boolean;
  maxReferenceFiles: number;
  maxReferenceBytes: number;
  maxReferenceDepth: number;
  maxPromptChars: number;
}

export const DEFAULT_SETTINGS: KimiBatchSettings = {
  apiKey: "",
  baseUrl: "https://api.moonshot.cn/v1",
  defaultModel: "kimi-k3.1-pro",
  defaultCompletionWindow: "24h",
  confirmBeforeSubmit: true,
  autoFetch: true,
  fetchBufferMinutes: 5,
  diagnostics: true,
  allowExternalReferences: true,
  followSymlinks: false,
  respectGitignore: true,
  allowSensitiveFiles: false,
  maxReferenceFiles: 100,
  maxReferenceBytes: 1024 * 1024,
  maxReferenceDepth: 6,
  maxPromptChars: 500000
};

const COMPLETION_WINDOWS = new Set<CompletionWindow>(["12h", "24h", "7d"]);

export function normalizeSettings(saved: Partial<KimiBatchSettings> | null): KimiBatchSettings {
  const merged = { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
  if (!COMPLETION_WINDOWS.has(merged.defaultCompletionWindow)) {
    merged.defaultCompletionWindow = DEFAULT_SETTINGS.defaultCompletionWindow;
  }
  merged.baseUrl = merged.baseUrl.trim().replace(/\/+$/, "");
  merged.defaultModel = merged.defaultModel.trim() || DEFAULT_SETTINGS.defaultModel;
  merged.fetchBufferMinutes = clampNumber(merged.fetchBufferMinutes, 0, 24 * 60, DEFAULT_SETTINGS.fetchBufferMinutes);
  merged.maxReferenceFiles = clampNumber(merged.maxReferenceFiles, 1, 1000, DEFAULT_SETTINGS.maxReferenceFiles);
  merged.maxReferenceBytes = clampNumber(
    merged.maxReferenceBytes,
    1024,
    100 * 1024 * 1024,
    DEFAULT_SETTINGS.maxReferenceBytes
  );
  merged.maxReferenceDepth = clampNumber(merged.maxReferenceDepth, 1, 32, DEFAULT_SETTINGS.maxReferenceDepth);
  merged.maxPromptChars = clampNumber(merged.maxPromptChars, 1000, 5000000, DEFAULT_SETTINGS.maxPromptChars);
  return merged;
}

function clampNumber(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}
