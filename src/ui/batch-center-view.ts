import { ItemView, Notice, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import type KimiBatchPlugin from "../main";
import { presentStatus, type StatusPresentation } from "../status";
import type { BatchNote } from "../types";
import { formatCountdown, formatLocalDateTime, parseDateValue } from "../utils";

export const VIEW_TYPE_KIMI_BATCH = "kimi-batch-view";

const STAGES = ["提交", "处理", "可获取", "已回填"];

export class BatchCenterView extends ItemView {
  private refreshing = false;
  private refreshQueued = false;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: KimiBatchPlugin
  ) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_KIMI_BATCH;
  }

  getDisplayText(): string {
    return "Kimi Batch";
  }

  getIcon(): string {
    return "cloud-upload";
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("kimi-batch-view");
    await this.refresh();
  }

  async onClose(): Promise<void> {
    this.contentEl.empty();
  }

  async refresh(): Promise<void> {
    if (this.refreshing) {
      this.refreshQueued = true;
      return;
    }
    this.refreshing = true;
    try {
      const notes = await this.plugin.getBatchNotes();
      const activeFile = this.app.workspace.getActiveFile();
      const current = activeFile ? notes.find((note) => note.file.path === activeFile.path) ?? null : null;
      this.render(notes, current);
    } catch (error) {
      this.contentEl.empty();
      this.contentEl.createEl("h4", { text: "Kimi Batch" });
      this.contentEl.createDiv({ cls: "kimi-batch-error", text: String(error) });
    } finally {
      this.refreshing = false;
      if (this.refreshQueued) {
        this.refreshQueued = false;
        void this.refresh();
      }
    }
  }

  private render(notes: BatchNote[], current: BatchNote | null): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("kimi-batch-view");

    const header = contentEl.createDiv({ cls: "kimi-batch-view-header" });
    header.createEl("h4", { text: "Kimi Batch" });
    const headerActions = header.createDiv({ cls: "kimi-batch-header-actions" });
    this.iconButton(headerActions, "refresh-cw", "刷新任务", () => {
      void this.plugin.refreshAll(true);
    });
    this.iconButton(headerActions, "settings", "打开设置", () => this.plugin.openSettings());

    contentEl.createEl("h5", { text: "当前笔记" });
    if (current) {
      this.renderCurrentCard(current);
    } else {
      const empty = contentEl.createDiv({ cls: "kimi-batch-empty-card" });
      empty.createDiv({ text: "当前笔记未启用 Kimi Batch。" });
      empty.createDiv({ cls: "kimi-batch-muted", text: "创建一篇带模板的笔记后即可提交任务。" });
      const createButton = empty.createEl("button", { text: "创建 Batch 笔记", cls: "mod-cta" });
      createButton.addEventListener("click", () => void this.plugin.createNoteCommand());
    }

    const currentPath = current?.file.path;
    const pending = notes
      .filter((note) => note.file.path !== currentPath)
      .map((note) => ({ note, status: presentStatus(note.meta, note.result) }))
      .filter(({ status }) => status.state !== "complete")
      .sort((left, right) => statePriority(left.status.state) - statePriority(right.status.state));

    const pendingHeader = contentEl.createDiv({ cls: "kimi-batch-section-header" });
    pendingHeader.createEl("h5", { text: "待处理" });
    pendingHeader.createSpan({ cls: "kimi-batch-count", text: String(pending.length) });
    if (pending.length === 0) {
      contentEl.createDiv({ cls: "kimi-batch-empty-inline", text: "当前没有待处理任务。" });
    } else {
      const list = contentEl.createDiv({ cls: "kimi-batch-task-list" });
      for (const item of pending) {
        this.renderTaskRow(list, item.note, item.status);
      }
    }

    const completed = notes
      .filter((note) => presentStatus(note.meta, note.result).state === "complete")
      .sort((left, right) => completionTime(right) - completionTime(left))
      .slice(0, 5);
    if (completed.length > 0) {
      const details = contentEl.createEl("details", { cls: "kimi-batch-completed" });
      details.createEl("summary", { text: `最近完成（${completed.length}）` });
      const list = details.createDiv({ cls: "kimi-batch-task-list" });
      for (const note of completed) {
        const row = list.createDiv({ cls: "kimi-batch-task-row" });
        row.addEventListener("click", () => void this.openNote(note.file));
        const body = row.createDiv({ cls: "kimi-batch-task-body" });
        body.createDiv({ cls: "kimi-batch-task-title", text: note.file.basename });
        body.createDiv({
          cls: "kimi-batch-task-meta",
          text: formatLocalDateTime(note.meta.resultFetchedAt || note.meta.createdAt)
        });
        this.statusBadge(row, presentStatus(note.meta, note.result));
      }
    }

    const footer = contentEl.createDiv({ cls: "kimi-batch-footer" });
    const source = this.plugin.getApiKeySource();
    const sourceLabel = source === "environment" ? "环境变量" : source === "settings" ? "插件设置" : "未配置";
    const sourceRow = footer.createDiv({ cls: "kimi-batch-api-status" });
    const dot = sourceRow.createSpan({ cls: `kimi-batch-api-dot is-${source}` });
    sourceRow.createSpan({ text: `API：${sourceLabel}` });
    if (source === "none") {
      dot.addClass("is-error");
    }
    const settingsButton = footer.createEl("button", { text: "设置", cls: "clickable-icon kimi-batch-footer-settings" });
    settingsButton.addEventListener("click", () => this.plugin.openSettings());
  }

  private renderCurrentCard(note: BatchNote): void {
    const card = this.contentEl.createDiv({ cls: "kimi-batch-current-card" });
    const status = presentStatus(note.meta, note.result);
    const titleRow = card.createDiv({ cls: "kimi-batch-card-title-row" });
    titleRow.createDiv({ cls: "kimi-batch-card-title", text: note.file.basename });
    this.statusBadge(titleRow, status);

    const meta = card.createDiv({ cls: "kimi-batch-card-meta" });
    meta.createSpan({ text: note.meta.model || "未设置模型" });
    meta.createSpan({ text: "·" });
    meta.createSpan({ text: note.completionWindowRaw || "24h" });

    const stage = card.createDiv({ cls: "kimi-batch-stage" });
    const stageIndex = stageIndexForStatus(status);
    STAGES.forEach((label, index) => {
      const segment = stage.createDiv({ cls: "kimi-batch-stage-segment" });
      const dot = segment.createSpan({ cls: "kimi-batch-stage-dot" });
      if (index < stageIndex) {
        dot.addClass("is-complete");
      } else if (index === stageIndex) {
        dot.addClass("is-current");
      }
      segment.createSpan({ text: label });
    });

    if (note.meta.batchId) {
      const idRow = card.createDiv({ cls: "kimi-batch-detail-row" });
      idRow.createSpan({ cls: "kimi-batch-detail-label", text: "Batch ID" });
      idRow.createSpan({ cls: "kimi-batch-detail-value", text: shortBatchId(note.meta.batchId) });
      const copyButton = idRow.createEl("button", { text: "复制", cls: "kimi-batch-inline-button" });
      copyButton.addEventListener("click", () => void this.copyText(note.meta.batchId));
    }

    const scheduled = parseDateValue(note.meta.scheduledFetch);
    if (scheduled) {
      const scheduledRow = card.createDiv({ cls: "kimi-batch-detail-row" });
      scheduledRow.createSpan({ cls: "kimi-batch-detail-label", text: "计划获取" });
      const remaining = scheduled.getTime() > Date.now() ? `（${formatCountdown(scheduled)}）` : "";
      scheduledRow.createSpan({
        cls: "kimi-batch-detail-value",
        text: `${formatLocalDateTime(scheduled)}${remaining}`
      });
    }

    if (note.meta.resultFetchedAt) {
      const fetchedRow = card.createDiv({ cls: "kimi-batch-detail-row" });
      fetchedRow.createSpan({ cls: "kimi-batch-detail-label", text: "回填时间" });
      fetchedRow.createSpan({ cls: "kimi-batch-detail-value", text: formatLocalDateTime(note.meta.resultFetchedAt) });
    }

    if (note.meta.error) {
      card.createDiv({ cls: "kimi-batch-error", text: note.meta.error });
    }

    const actions = card.createDiv({ cls: "kimi-batch-card-actions" });
    const primary = actions.createEl("button", {
      text: primaryActionLabel(status),
      cls: status.primaryAction === "submit" || status.primaryAction === "resubmit" ? "mod-cta" : ""
    });
    primary.disabled = status.primaryAction === "none";
    primary.addEventListener("click", () => void this.runPrimaryAction(note, status));
    const openButton = actions.createEl("button", { text: "打开笔记" });
    openButton.addEventListener("click", () => void this.openNote(note.file));
  }

  private renderTaskRow(parent: HTMLElement, note: BatchNote, status: StatusPresentation): void {
    const row = parent.createDiv({ cls: "kimi-batch-task-row" });
    row.addEventListener("click", () => void this.openNote(note.file));
    const body = row.createDiv({ cls: "kimi-batch-task-body" });
    body.createDiv({ cls: "kimi-batch-task-title", text: note.file.basename });
    body.createDiv({ cls: "kimi-batch-task-meta", text: taskMeta(note) });
    this.statusBadge(row, status);
    const quickLabel = quickActionLabel(status);
    if (quickLabel) {
      const button = row.createEl("button", { text: quickLabel, cls: "kimi-batch-quick-action" });
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        void this.runPrimaryAction(note, status);
      });
    }
  }

  private statusBadge(parent: HTMLElement, status: StatusPresentation): void {
    const badge = parent.createSpan({ cls: `kimi-batch-status kimi-batch-status-${status.tone}` });
    const icon = badge.createSpan({ cls: "kimi-batch-status-icon" });
    setIcon(icon, status.icon);
    badge.createSpan({ text: status.label });
  }

  private iconButton(parent: HTMLElement, iconName: string, label: string, onClick: () => void): void {
    const button = parent.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
    setIcon(button, iconName);
    button.addEventListener("click", onClick);
  }

  private async runPrimaryAction(note: BatchNote, status: StatusPresentation): Promise<void> {
    switch (status.primaryAction) {
      case "submit":
      case "resubmit":
        await this.plugin.openSubmitModal(note.file);
        break;
      case "fetch":
      case "retry-fetch":
        await this.plugin.manualFetch(note.file);
        break;
      case "open":
        await this.openNote(note.file);
        break;
      case "none":
        break;
    }
  }

  private async openNote(file: TFile): Promise<void> {
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(file);
  }

  private async copyText(value: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      new Notice("已复制。");
    } catch {
      new Notice("无法访问剪贴板。");
    }
  }
}

function shortBatchId(value: string): string {
  return value.length > 16 ? `${value.slice(0, 12)}…` : value;
}

function primaryActionLabel(status: StatusPresentation): string {
  switch (status.primaryAction) {
    case "submit":
      return "提交任务";
    case "resubmit":
      return "重新提交";
    case "fetch":
      return status.state === "ready" ? "获取结果" : status.state === "complete" ? "重新获取" : "查询状态";
    case "retry-fetch":
      return "重试获取";
    case "open":
      return "查看问题";
    case "none":
      return "处理中";
  }
}

function quickActionLabel(status: StatusPresentation): string {
  switch (status.primaryAction) {
    case "submit":
      return "提交";
    case "resubmit":
      return "重新提交";
    case "fetch":
      return status.state === "ready" ? "获取" : status.state === "complete" ? "重新获取" : "查看";
    case "retry-fetch":
      return "重试";
    default:
      return "";
  }
}

function statePriority(state: StatusPresentation["state"]): number {
  if (state === "ready") {
    return 0;
  }
  if (state === "fetch-error" || state === "failed" || state === "expired") {
    return 1;
  }
  if (state === "validating" || state === "pending" || state === "in-progress" || state === "finalizing" || state === "cancelling") {
    return 2;
  }
  return 3;
}

function stageIndexForStatus(status: StatusPresentation): number {
  switch (status.state) {
    case "draft":
      return 0;
    case "ready":
      return 2;
    case "complete":
      return 4;
    case "fetch-error":
      return 2;
    case "failed":
    case "expired":
    case "cancelled":
      return 1;
    default:
      return 1;
  }
}

function taskMeta(note: BatchNote): string {
  const scheduled = parseDateValue(note.meta.scheduledFetch);
  if (scheduled) {
    return scheduled.getTime() > Date.now() ? formatCountdown(scheduled) : "已到计划时间";
  }
  return note.meta.model || "未设置模型";
}

function completionTime(note: BatchNote): number {
  const value = parseDateValue(note.meta.resultFetchedAt || note.meta.createdAt);
  return value?.getTime() ?? 0;
}
