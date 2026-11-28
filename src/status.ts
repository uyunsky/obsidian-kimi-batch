import type { BatchNoteMeta } from "./types";
import { hasFetchedResult, isActiveStatus, isTerminalStatus } from "./utils";

export type DisplayState =
  | "draft"
  | "submitting"
  | "validating"
  | "pending"
  | "in-progress"
  | "finalizing"
  | "ready"
  | "complete"
  | "fetch-error"
  | "failed"
  | "expired"
  | "cancelling"
  | "cancelled"
  | "invalid";

export interface StatusPresentation {
  state: DisplayState;
  label: string;
  shortLabel: string;
  icon: string;
  tone: "neutral" | "info" | "warning" | "success" | "danger";
  primaryAction: "submit" | "fetch" | "retry-fetch" | "resubmit" | "open" | "none";
}

export function deriveDisplayState(meta: BatchNoteMeta, resultContent: string, invalid = false): DisplayState {
  if (invalid) {
    return "invalid";
  }
  if (!meta.batchId) {
    return "draft";
  }
  if (meta.status === "completed") {
    if (hasFetchedResult(meta, resultContent)) {
      return "complete";
    }
    if (meta.error.trim()) {
      return "fetch-error";
    }
    return "ready";
  }
  if (meta.status === "validating") {
    return "validating";
  }
  if (meta.status === "pending") {
    return "pending";
  }
  if (meta.status === "in_progress") {
    return "in-progress";
  }
  if (meta.status === "finalizing") {
    return "finalizing";
  }
  if (meta.status === "failed") {
    return "failed";
  }
  if (meta.status === "expired") {
    return "expired";
  }
  if (meta.status === "cancelling") {
    return "cancelling";
  }
  if (meta.status === "cancelled") {
    return "cancelled";
  }
  if (isActiveStatus(meta.status)) {
    return "in-progress";
  }
  if (isTerminalStatus(meta.status)) {
    return "failed";
  }
  return "draft";
}

export function presentStatus(meta: BatchNoteMeta, resultContent: string, invalid = false): StatusPresentation {
  const state = deriveDisplayState(meta, resultContent, invalid);
  switch (state) {
    case "draft":
      return presentation(state, "未提交", "未提交", "cloud-upload", "neutral", "submit");
    case "submitting":
      return presentation(state, "提交中", "提交中", "loader", "info", "none");
    case "validating":
      return presentation(state, "校验中", "校验中", "loader", "info", "fetch");
    case "pending":
      return presentation(state, "排队中", "排队中", "clock", "info", "fetch");
    case "in-progress":
      return presentation(state, "处理中", "处理中", "loader", "info", "fetch");
    case "finalizing":
      return presentation(state, "整理结果中", "整理中", "loader", "warning", "fetch");
    case "ready":
      return presentation(state, "结果可获取", "可获取", "download", "warning", "fetch");
    case "complete":
      return presentation(state, "已完成", "已完成", "check", "success", "fetch");
    case "fetch-error":
      return presentation(state, "获取失败", "获取失败", "rotate-cw", "danger", "retry-fetch");
    case "failed":
      return presentation(state, "任务失败", "失败", "x-circle", "danger", "resubmit");
    case "expired":
      return presentation(state, "已过期", "已过期", "clock-alert", "danger", "resubmit");
    case "cancelling":
      return presentation(state, "取消中", "取消中", "loader", "warning", "fetch");
    case "cancelled":
      return presentation(state, "已取消", "已取消", "ban", "neutral", "resubmit");
    case "invalid":
      return presentation(state, "需处理", "需处理", "alert-triangle", "danger", "open");
  }
}

function presentation(
  state: DisplayState,
  label: string,
  shortLabel: string,
  icon: string,
  tone: StatusPresentation["tone"],
  primaryAction: StatusPresentation["primaryAction"]
): StatusPresentation {
  return { state, label, shortLabel, icon, tone, primaryAction };
}

export function statusBarText(meta: BatchNoteMeta, resultContent: string): string {
  const status = presentStatus(meta, resultContent);
  return `Kimi · ${status.shortLabel}`;
}
