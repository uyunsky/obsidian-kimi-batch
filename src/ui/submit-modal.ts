import { App, Modal, Notice, setIcon } from "obsidian";
import type KimiBatchPlugin from "../main";
import { formatBytes } from "../references";
import type { PreparedSubmission } from "../types";
import { errorMessage, formatLocalDateTime } from "../utils";

export class SubmitBatchModal extends Modal {
  private submitButton: HTMLButtonElement | null = null;
  private errorEl: HTMLElement | null = null;
  private submitting = false;

  constructor(
    app: App,
    private readonly plugin: KimiBatchPlugin,
    private readonly prepared: PreparedSubmission
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("kimi-batch-modal");
    const resubmitting = Boolean(this.prepared.note.meta.batchId);
    contentEl.createEl("h2", { text: resubmitting ? "重新提交到 Kimi Batch" : "提交到 Kimi Batch" });

    if (resubmitting) {
      const warning = contentEl.createDiv({ cls: "kimi-batch-callout kimi-batch-callout-warning" });
      warning.createEl("strong", { text: "将覆盖当前任务状态" });
      warning.createEl("p", {
        text: "batch_id、status、output_file_id 与错误信息会被重置，但已有结果内容不会删除。"
      });
    }

    const summary = contentEl.createDiv({ cls: "kimi-batch-summary" });
    this.addSummaryRow(summary, "笔记", this.prepared.note.file.basename);
    this.addSummaryRow(summary, "模型", this.prepared.note.meta.model);
    this.addSummaryRow(summary, "完成窗口", this.prepared.note.meta.completionWindow);
    this.addSummaryRow(summary, "计划获取", formatLocalDateTime(this.prepared.scheduledFetch));
    this.addSummaryRow(summary, "提示词", `${this.prepared.prompt.length.toLocaleString()} 字符`);
    if (this.prepared.resolution.files.length > 0) {
      this.addSummaryRow(
        summary,
        "引用文件",
        `${this.prepared.resolution.files.length} 个 · ${formatBytes(this.prepared.resolution.totalBytes)}`
      );
    }

    if (this.prepared.resolution.referenceCount > 0) {
      this.renderReferences();
    }

    const notice = contentEl.createDiv({ cls: "kimi-batch-callout" });
    notice.createEl("strong", { text: "上传范围" });
    notice.createEl("p", {
      text: "本次会将提示词与显式引用的文本文件内容发送至 Kimi Batch API。结果只回填到结果标记区。"
    });

    this.errorEl = contentEl.createDiv({ cls: "kimi-batch-error", attr: { role: "alert" } });
    this.errorEl.style.display = "none";

    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    const cancelButton = buttons.createEl("button", { text: "取消" });
    cancelButton.addEventListener("click", () => this.close());
    this.submitButton = buttons.createEl("button", {
      text: resubmitting ? "确认重新提交" : "提交任务",
      cls: "mod-cta"
    });
    this.submitButton.addEventListener("click", () => void this.submit());
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private renderReferences(): void {
    const details = this.contentEl.createEl("details", { cls: "kimi-batch-references" });
    details.createEl("summary", {
      text: `引用文件（${this.prepared.resolution.files.length}） · ${formatBytes(
        this.prepared.resolution.totalBytes
      )}`
    });
    const list = details.createDiv({ cls: "kimi-batch-reference-list" });
    for (const file of this.prepared.resolution.files) {
      const row = list.createDiv({ cls: "kimi-batch-reference-row" });
      row.title = file.absolutePath;
      const icon = row.createSpan({ cls: "kimi-batch-reference-icon" });
      setIcon(icon, "file-text");
      row.createSpan({ cls: "kimi-batch-reference-path", text: file.displayPath });
      row.createSpan({ cls: "kimi-batch-reference-meta", text: formatBytes(file.bytes) });
      if (file.sensitive) {
        row.createSpan({ cls: "kimi-batch-reference-sensitive", text: "敏感" });
      }
    }
    const warnings = this.prepared.resolution.issues.filter((issue) => issue.level === "warning");
    if (warnings.length > 0) {
      const warningList = details.createDiv({ cls: "kimi-batch-reference-warnings" });
      warningList.createEl("strong", { text: `已跳过 ${warnings.length} 项` });
      for (const issue of warnings.slice(0, 8)) {
        warningList.createDiv({
          text: issue.path ? `${issue.path}: ${issue.message}` : issue.message
        });
      }
    }
  }

  private addSummaryRow(parent: HTMLElement, label: string, value: string): void {
    const row = parent.createDiv({ cls: "kimi-batch-summary-row" });
    row.createSpan({ cls: "kimi-batch-summary-label", text: label });
    row.createSpan({ cls: "kimi-batch-summary-value", text: value });
  }

  private async submit(): Promise<void> {
    if (this.submitting || !this.submitButton) {
      return;
    }
    this.submitting = true;
    this.submitButton.disabled = true;
    this.submitButton.setText("提交中…");
    if (this.errorEl) {
      this.errorEl.style.display = "none";
    }
    try {
      await this.plugin.submitPrepared(this.prepared);
      new Notice("已提交到 Kimi Batch，任务将在后台处理。");
      this.close();
    } catch (error) {
      const message = errorMessage(error);
      if (this.errorEl) {
        this.errorEl.setText(message);
        this.errorEl.style.display = "block";
      }
      this.submitting = false;
      this.submitButton.disabled = false;
      this.submitButton.setText("提交任务");
    }
  }
}
