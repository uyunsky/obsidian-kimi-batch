import type { TFile } from "obsidian";

export type BatchStatus =
  | "validating"
  | "pending"
  | "in_progress"
  | "finalizing"
  | "completed"
  | "failed"
  | "expired"
  | "cancelling"
  | "cancelled";

export type CompletionWindow = "12h" | "24h" | "7d";

export interface BatchNoteMeta {
  kimiBatch: boolean;
  model: string;
  completionWindow: CompletionWindow;
  batchId: string;
  outputFileId: string;
  status: BatchStatus | "";
  scheduledFetch: string;
  createdAt: string;
  resultFetchedAt: string;
  resultBatchId: string;
  error: string;
}

export interface BatchNote {
  file: TFile;
  content: string;
  meta: BatchNoteMeta;
  completionWindowRaw: string;
  prompt: string;
  result: string;
  hasPromptMarkers: boolean;
  hasResultMarkers: boolean;
}

export interface BatchObject {
  id: string;
  status: BatchStatus;
  input_file_id?: string;
  output_file_id?: string | null;
  error_file_id?: string | null;
  created_at?: number;
  in_progress_at?: number | null;
  finalizing_at?: number | null;
  completed_at?: number | null;
  failed_at?: number | null;
  expired_at?: number | null;
  cancelled_at?: number | null;
  request_counts?: {
    total: number;
    completed: number;
    failed: number;
  };
  errors?: unknown;
}

export interface ReferenceFileSummary {
  absolutePath: string;
  displayPath: string;
  bytes: number;
  language: string;
  sensitive: boolean;
}

export type ReferenceIssueLevel = "warning" | "error";

export interface ReferenceIssue {
  level: ReferenceIssueLevel;
  code: string;
  path?: string;
  message: string;
}

export interface ReferenceResolution {
  prompt: string;
  files: ReferenceFileSummary[];
  issues: ReferenceIssue[];
  totalBytes: number;
  totalChars: number;
  referenceCount: number;
}

export interface PreparedSubmission {
  note: BatchNote;
  prompt: string;
  resolution: ReferenceResolution;
  createdAt: string;
  scheduledFetch: string;
}

export type FetchMode = "manual" | "auto";

export interface FetchOutcome {
  status: BatchStatus;
  filled: boolean;
  message: string;
}

export class KimiApiError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = "KimiApiError";
    this.status = status;
  }
}

export class ReferenceResolutionError extends Error {
  constructor(readonly resolution: ReferenceResolution) {
    super("引用文件存在阻塞项。");
    this.name = "ReferenceResolutionError";
  }
}
