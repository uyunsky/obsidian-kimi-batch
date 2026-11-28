import { App, Modal, Notice, setIcon } from "obsidian";
import type { KimiBatchLogger, LogEntry, LogLevel } from "../logger";
import { formatLocalDateTime } from "../utils";

export class LogsModal extends Modal {
  private searchValue = "";
  private levelFilter: LogLevel | "all" = "all";
  private listEl: HTMLElement | null = null;

  constructor(
    app: App,
    private readonly logger: KimiBatchLogger
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("kimi-batch-modal", "kimi-batch-logs-modal");
    contentEl.createEl("h2", { text: "Kimi Batch 日志" });
    const controls = contentEl.createDiv({ cls: "kimi-batch-log-controls" });
    const levelSelect = controls.createEl("select", { attr: { "aria-label": "日志级别" } });
    for (const option of [
      ["all", "全部"],
      ["info", "INFO"],
      ["warn", "WARN"],
      ["error", "ERROR"]
    ] as const) {
      levelSelect.createEl("option", { value: option[0], text: option[1] });
    }
    levelSelect.addEventListener("change", () => {
      this.levelFilter = levelSelect.value as LogLevel | "all";
      this.renderList();
    });
    const search = controls.createEl("input", {
      type: "search",
      placeholder: "搜索 batch_id / 错误关键字",
      attr: { "aria-label": "搜索日志" }
    });
    search.addEventListener("input", () => {
      this.searchValue = search.value.trim().toLowerCase();
      this.renderList();
    });

    this.listEl = contentEl.createDiv({ cls: "kimi-batch-log-list" });
    this.renderList();

    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    const copyButton = buttons.createEl("button", { text: "复制可见日志" });
    copyButton.addEventListener("click", () => void this.copyVisible());
    const clearButton = buttons.createEl("button", { text: "清空日志" });
    clearButton.addEventListener("click", () => {
      if (window.confirm("确认清空当前内存中的 Kimi Batch 日志？")) {
        this.logger.clear();
        this.renderList();
      }
    });
    const closeButton = buttons.createEl("button", { text: "关闭", cls: "mod-cta" });
    closeButton.addEventListener("click", () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private visibleEntries(): LogEntry[] {
    return this.logger.list().filter((entry) => {
      if (this.levelFilter !== "all" && entry.level !== this.levelFilter) {
        return false;
      }
      if (!this.searchValue) {
        return true;
      }
      return entry.message.toLowerCase().includes(this.searchValue);
    });
  }

  private renderList(): void {
    if (!this.listEl) {
      return;
    }
    this.listEl.empty();
    const entries = this.visibleEntries();
    if (entries.length === 0) {
      this.listEl.createDiv({ cls: "kimi-batch-empty-inline", text: "没有匹配的日志。" });
      return;
    }
    for (const entry of entries) {
      const row = this.listEl.createDiv({ cls: `kimi-batch-log-row kimi-batch-log-${entry.level}` });
      const icon = row.createSpan({ cls: "kimi-batch-log-icon" });
      setIcon(icon, entry.level === "error" ? "x-circle" : entry.level === "warn" ? "alert-triangle" : "info");
      row.createSpan({ cls: "kimi-batch-log-time", text: formatLocalDateTime(entry.timestamp) });
      row.createSpan({ cls: "kimi-batch-log-level", text: entry.level.toUpperCase() });
      row.createSpan({ cls: "kimi-batch-log-message", text: entry.message });
    }
  }

  private async copyVisible(): Promise<void> {
    const text = this.visibleEntries()
      .map(
        (entry) =>
          `${formatLocalDateTime(entry.timestamp)} ${entry.level.toUpperCase()} ${entry.message}`
      )
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      new Notice("日志已复制。");
    } catch {
      new Notice("无法访问剪贴板。");
    }
  }
}
