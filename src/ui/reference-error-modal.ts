import { App, Modal, setIcon } from "obsidian";
import type { ReferenceIssue } from "../types";

export class ReferenceErrorModal extends Modal {
  constructor(
    app: App,
    private readonly issues: ReferenceIssue[]
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("kimi-batch-modal");
    contentEl.createEl("h2", { text: "引用文件解析失败" });
    const intro = contentEl.createDiv({ cls: "kimi-batch-callout kimi-batch-callout-error" });
    intro.createEl("p", { text: "存在阻塞项，任务尚未上传。请修正引用或调整引用预算。" });
    const list = contentEl.createDiv({ cls: "kimi-batch-issue-list" });
    for (const issue of this.issues) {
      const row = list.createDiv({ cls: `kimi-batch-issue kimi-batch-issue-${issue.level}` });
      const icon = row.createSpan({ cls: "kimi-batch-issue-icon" });
      setIcon(icon, issue.level === "error" ? "x-circle" : "alert-triangle");
      const body = row.createDiv({ cls: "kimi-batch-issue-body" });
      body.createDiv({ text: issue.path ? `${issue.path}` : issue.message, cls: "kimi-batch-issue-path" });
      if (issue.path) {
        body.createDiv({ text: issue.message, cls: "kimi-batch-issue-message" });
      }
    }
    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    const closeButton = buttons.createEl("button", { text: "关闭", cls: "mod-cta" });
    closeButton.addEventListener("click", () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
