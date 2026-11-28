import { App, Modal, setIcon } from "obsidian";

export class OperationProgressModal extends Modal {
  private statusEl: HTMLElement | null = null;
  private errorEl: HTMLElement | null = null;
  private stepEls: HTMLElement[] = [];

  constructor(
    app: App,
    private readonly title: string,
    private readonly steps: string[]
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("kimi-batch-modal", "kimi-batch-progress-modal");
    contentEl.createEl("h2", { text: this.title });
    this.statusEl = contentEl.createDiv({ cls: "kimi-batch-progress-status", text: "准备中…" });
    const list = contentEl.createDiv({ cls: "kimi-batch-progress-steps" });
    this.stepEls = this.steps.map((step) => {
      const row = list.createDiv({ cls: "kimi-batch-progress-step" });
      const icon = row.createSpan({ cls: "kimi-batch-progress-icon" });
      setIcon(icon, "circle");
      row.createSpan({ text: step });
      return row;
    });
    this.errorEl = contentEl.createDiv({ cls: "kimi-batch-error", attr: { role: "alert" } });
    this.errorEl.style.display = "none";
  }

  onClose(): void {
    this.contentEl.empty();
  }

  setStep(index: number, message: string): void {
    this.statusEl?.setText(message);
    this.stepEls.forEach((element, stepIndex) => {
      element.removeClass("is-active", "is-complete");
      const icon = element.querySelector(".kimi-batch-progress-icon");
      if (stepIndex < index) {
        element.addClass("is-complete");
        if (icon instanceof HTMLElement) {
          setIcon(icon, "check");
        }
      } else if (stepIndex === index) {
        element.addClass("is-active");
        if (icon instanceof HTMLElement) {
          setIcon(icon, "loader");
        }
      } else if (icon instanceof HTMLElement) {
        setIcon(icon, "circle");
      }
    });
  }

  setError(message: string): void {
    this.statusEl?.setText("操作失败");
    if (this.errorEl) {
      this.errorEl.setText(message);
      this.errorEl.style.display = "block";
    }
  }
}
