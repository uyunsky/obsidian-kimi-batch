import { FileSystemAdapter, Notice, Plugin, TFile, WorkspaceLeaf } from "obsidian";
import {
  KimiBatchApi,
  buildBatchJsonl,
  extractBatchResultText,
  type ConnectionTestResult
} from "./api";
import { KimiBatchLogger } from "./logger";
import {
  buildScheduledFetch,
  canSubmitNote,
  createBatchNote,
  fillBatchResult,
  markLegacyResultFetched,
  parseBatchNote,
  validateBatchNote,
  writeBatchError,
  writeBatchStatus,
  writeSubmittedBatch
} from "./note";
import {
  promptContainsReferenceLines,
  resolvePromptReferences
} from "./references";
import { BatchScheduler, type SchedulerHost } from "./scheduler";
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  type KimiBatchSettings
} from "./settings";
import { presentStatus, statusBarText } from "./status";
import type {
  BatchNote,
  FetchMode,
  FetchOutcome,
  PreparedSubmission,
  ReferenceResolution
} from "./types";
import { ReferenceResolutionError } from "./types";
import {
  errorMessage,
  formatCountdown,
  formatLocalDateTime,
  hasFetchedResult,
  parseDateValue,
  resultIsPlaceholder,
  truncateText
} from "./utils";
import {
  BatchCenterView,
  VIEW_TYPE_KIMI_BATCH
} from "./ui/batch-center-view";
import { LogsModal } from "./ui/logs-modal";
import { OperationProgressModal } from "./ui/progress-modal";
import { ReferenceErrorModal } from "./ui/reference-error-modal";
import { KimiBatchSettingTab } from "./ui/settings-tab";
import { SubmitBatchModal } from "./ui/submit-modal";

export default class KimiBatchPlugin extends Plugin implements SchedulerHost {
  settings: KimiBatchSettings = { ...DEFAULT_SETTINGS };
  logger = new KimiBatchLogger();
  api!: KimiBatchApi;
  scheduler!: BatchScheduler;

  private statusBarEl!: HTMLElement;
  private refreshTimer: number | null = null;
  private metadataScanTimer: number | null = null;
  private readonly fetchInFlight = new Map<string, Promise<FetchOutcome>>();

  async onload(): Promise<void> {
    await this.loadSettings();
    this.api = new KimiBatchApi(() => this.getApiConfig());
    this.scheduler = new BatchScheduler(this);

    this.registerView(VIEW_TYPE_KIMI_BATCH, (leaf) => new BatchCenterView(leaf, this));
    this.addSettingTab(new KimiBatchSettingTab(this.app, this));

    this.statusBarEl = this.addStatusBarItem();
    this.statusBarEl.addClass("kimi-batch-status-bar");
    this.statusBarEl.style.display = "none";
    this.statusBarEl.addEventListener("click", () => void this.activateView());
    this.registerDomEvent(window, "focus", () => void this.refreshStatusBar());
    this.registerInterval(
      window.setInterval(() => {
        void this.refreshStatusBar();
        this.refreshViews();
      }, 60_000)
    );

    this.addRibbonIcon("cloud-upload", "Kimi Batch", () => void this.activateView());

    this.registerCommands();
    this.registerEvents();

    this.app.workspace.onLayoutReady(() => {
      if (this.settings.autoFetch) {
        this.scheduler.start();
      }
      void this.refreshAll(false);
    });
  }

  onunload(): void {
    this.scheduler?.stop();
    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer);
    }
    if (this.metadataScanTimer !== null) {
      window.clearTimeout(this.metadataScanTimer);
    }
  }

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) as Partial<KimiBatchSettings> | null;
    this.settings = normalizeSettings(saved);
    this.logger.setDiagnostics(this.settings.diagnostics);
  }

  async updateSettings(partial: Partial<KimiBatchSettings>): Promise<void> {
    const autoFetchChanged = partial.autoFetch !== undefined && partial.autoFetch !== this.settings.autoFetch;
    this.settings = normalizeSettings({ ...this.settings, ...partial });
    this.logger.setDiagnostics(this.settings.diagnostics);
    await this.saveData(this.settings);
    if (autoFetchChanged) {
      this.scheduler.stop();
      if (this.settings.autoFetch) {
        this.scheduler.start();
      }
    }
    this.scheduleUIRefresh();
  }

  getEnvironmentApiKey(): string {
    if (typeof process === "undefined" || !process.env) {
      return "";
    }
    return (process.env.MOONSHOT_API_KEY ?? "").trim();
  }

  getApiKeySource(): "environment" | "settings" | "none" {
    if (this.getEnvironmentApiKey()) {
      return "environment";
    }
    return this.settings.apiKey.trim() ? "settings" : "none";
  }

  getApiConfig(): { apiKey: string; baseUrl: string } {
    return {
      apiKey: this.getEnvironmentApiKey() || this.settings.apiKey.trim(),
      baseUrl: this.settings.baseUrl
    };
  }

  async getBatchNotes(): Promise<BatchNote[]> {
    const candidates = new Set<TFile>();
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (this.isBatchFileSync(file)) {
        candidates.add(file);
      }
    }
    const activeFile = this.app.workspace.getActiveFile();
    if (activeFile && activeFile.extension === "md") {
      candidates.add(activeFile);
    }
    const notes: BatchNote[] = [];
    for (const file of candidates) {
      try {
        const note = await parseBatchNote(this.app, file);
        if (note.meta.kimiBatch) {
          notes.push(note);
        }
      } catch (error) {
        this.logger.warn(`读取 ${file.path} 失败：${errorMessage(error)}`);
      }
    }
    return notes.sort((left, right) => left.file.path.localeCompare(right.file.path));
  }

  async createNoteCommand(): Promise<void> {
    try {
      const file = await createBatchNote(this.app, this.settings);
      new Notice(`已创建 ${file.basename}。`);
      await this.refreshAll(false);
    } catch (error) {
      new Notice(`创建 Batch 笔记失败：${errorMessage(error)}`);
    }
  }

  async openSubmitModal(file?: TFile): Promise<void> {
    const target = file ?? this.getActiveMarkdownFile();
    if (!target) {
      new Notice("请先打开一篇 Markdown 笔记。");
      return;
    }
    if (!this.getApiConfig().apiKey) {
      new Notice("尚未配置 Kimi API Key。请打开设置或设置环境变量 MOONSHOT_API_KEY。");
      this.openSettings();
      return;
    }
    try {
      const note = await parseBatchNote(this.app, target);
      const issues = validateBatchNote(note, this.settings);
      if (issues.length > 0) {
        new Notice(issues.map((issue) => issue.message).join(" "), 8000);
        this.logger.warn(`提交校验失败：${target.path} ${issues.map((issue) => issue.code).join(",")}`);
        return;
      }
      if (!canSubmitNote(note)) {
        new Notice("该笔记已有活动 Batch 或已完成结果，请先获取结果，或等待任务结束。");
        return;
      }
      if (promptContainsReferenceLines(note.prompt)) {
        new Notice("正在解析引用文件…", 2000);
      }
      const prepared = await this.buildPreparedSubmission(note);
      const hasSensitiveReferences = prepared.resolution.files.some((file) => file.sensitive);
      if (this.settings.confirmBeforeSubmit || hasSensitiveReferences) {
        new SubmitBatchModal(this.app, this, prepared).open();
      } else {
        await this.submitPrepared(prepared);
        new Notice("已提交到 Kimi Batch，任务将在后台处理。");
      }
    } catch (error) {
      if (error instanceof ReferenceResolutionError) {
        new ReferenceErrorModal(this.app, error.resolution.issues).open();
        return;
      }
      new Notice(`提交准备失败：${errorMessage(error)}`, 8000);
      this.logger.error(`提交准备失败：${target.path} ${errorMessage(error)}`);
    }
  }

  async submitPrepared(prepared: PreparedSubmission): Promise<void> {
    const config = this.getApiConfig();
    if (!config.apiKey) {
      throw new Error("尚未配置 Kimi API Key。");
    }
    const customId = `kimi-batch-${Date.now()}`;
    const jsonl = buildBatchJsonl(prepared.note.meta.model, prepared.prompt, customId);
    this.logger.info(`提交 ${prepared.note.file.path}，模型 ${prepared.note.meta.model}`);
    const inputFileId = await this.api.uploadFile(jsonl, "batch");
    this.logger.info(`上传完成 ${prepared.note.file.path}，file ${inputFileId}`);
    const batch = await this.api.createBatch({
      inputFileId,
      completionWindow: prepared.note.meta.completionWindow
    });
    try {
      await writeSubmittedBatch(
        this.app,
        prepared.note.file,
        batch,
        prepared.createdAt,
        prepared.scheduledFetch
      );
    } catch (error) {
      const message = `远端 Batch 已创建（${batch.id}），但写回笔记失败：${errorMessage(error)}`;
      this.logger.error(message);
      throw new Error(message);
    }
    this.logger.info(`任务创建 ${prepared.note.file.path}，batch ${batch.id}，状态 ${batch.status}`);
    this.scheduler.resetRetry(prepared.note.file);
    await this.scheduler.scheduleFile(prepared.note.file);
    await this.refreshAll(false);
  }

  async manualFetch(file: TFile): Promise<void> {
    const progress = new OperationProgressModal(this.app, "获取 Kimi Batch 结果", [
      "查询任务状态",
      "下载结果文件",
      "回填当前笔记"
    ]);
    progress.open();
    try {
      const outcome = await this.fetchNote(file, "manual", (step, message) => {
        progress.setStep(step, message);
      });
      progress.setStep(3, outcome.filled ? "结果已回填" : outcome.message);
      window.setTimeout(() => progress.close(), outcome.filled ? 700 : 1500);
      if (outcome.filled) {
        new Notice(`Kimi Batch 结果已回填到《${file.basename}》。`);
      } else {
        new Notice(outcome.message);
      }
    } catch (error) {
      const message = errorMessage(error);
      progress.setError(message);
      this.logger.error(`手动获取 ${file.path} 失败：${message}`);
    }
  }

  async fetchNote(
    file: TFile,
    mode: FetchMode,
    onProgress?: (step: number, message: string) => void
  ): Promise<FetchOutcome> {
    const existing = this.fetchInFlight.get(file.path);
    if (existing) {
      const outcome = await existing;
      onProgress?.(3, outcome.message);
      return outcome;
    }
    const task = this.fetchNoteOnce(file, mode, onProgress);
    this.fetchInFlight.set(file.path, task);
    try {
      return await task;
    } finally {
      this.fetchInFlight.delete(file.path);
    }
  }

  private async fetchNoteOnce(
    file: TFile,
    mode: FetchMode,
    onProgress?: (step: number, message: string) => void
  ): Promise<FetchOutcome> {
    const note = await parseBatchNote(this.app, file);
    if (!note.meta.batchId) {
      throw new Error("当前笔记没有 batch_id。");
    }
    if (
      mode === "auto" &&
      note.meta.status === "completed" &&
      !note.meta.resultFetchedAt &&
      !note.meta.resultBatchId &&
      !resultIsPlaceholder(note.result)
    ) {
      await markLegacyResultFetched(this.app, file, note.meta.batchId);
      return { status: "completed", filled: false, message: "旧版结果已标记为完成。" };
    }
    if (mode === "auto" && hasFetchedResult(note.meta, note.result)) {
      return { status: "completed", filled: false, message: "结果已回填。" };
    }
    onProgress?.(0, "正在查询任务状态…");
    try {
      const batch = await this.api.retrieveBatch(note.meta.batchId);
      this.logger.info(`查询 ${file.path}，batch ${batch.id}，状态 ${batch.status}`);
      const outputFileId = batch.output_file_id ?? undefined;
      const statusChanged = note.meta.status !== batch.status;
      const outputChanged = outputFileId !== undefined && note.meta.outputFileId !== outputFileId;
      if (statusChanged || outputChanged || note.meta.error) {
        await writeBatchStatus(this.app, file, batch.status, outputFileId, "");
      }
      await this.refreshAll(false);
      if (batch.status === "completed") {
        const completedOutputFileId = batch.output_file_id ?? note.meta.outputFileId;
        if (!completedOutputFileId) {
          throw new Error("任务已完成，但响应中没有 output_file_id。");
        }
        onProgress?.(1, "正在下载结果…");
        const jsonl = await this.api.downloadFile(completedOutputFileId);
        const result = extractBatchResultText(jsonl);
        onProgress?.(2, "正在回填笔记…");
        await fillBatchResult(this.app, file, result, completedOutputFileId, note.meta.batchId);
        this.logger.info(`结果已回填 ${file.path}，file ${completedOutputFileId}`);
        await this.refreshAll(false);
        return { status: "completed", filled: true, message: "结果已回填。" };
      }
      if (batch.status === "failed" || batch.status === "expired" || batch.status === "cancelled") {
        const detail = batch.errors ? truncateText(JSON.stringify(batch.errors), 1000) : "";
        if (detail) {
          await writeBatchError(this.app, file, detail);
        }
        await this.refreshAll(false);
        return { status: batch.status, filled: false, message: `任务状态：${batch.status}` };
      }
      return { status: batch.status, filled: false, message: `任务仍在处理中（${batch.status}）。` };
    } catch (error) {
      const message = truncateText(errorMessage(error), 1000);
      if (this.app.vault.getAbstractFileByPath(file.path) instanceof TFile) {
        try {
          await writeBatchError(this.app, file, message);
        } catch (writeError) {
          this.logger.error(`写入错误信息失败：${file.path} ${errorMessage(writeError)}`);
        }
      }
      await this.refreshAll(false);
      throw error;
    }
  }

  async refreshAll(scan: boolean): Promise<void> {
    await this.refreshStatusBar();
    this.refreshViews();
    if (scan && this.settings.autoFetch) {
      await this.scheduler.scanAll();
    }
  }

  refreshUI(): void {
    this.scheduleUIRefresh(50);
  }

  async testKimiConnection(): Promise<ConnectionTestResult> {
    const result = await this.api.testConnection();
    this.logger.info(`Kimi 连接测试成功，模型数量 ${result.modelCount}`);
    return result;
  }

  private async testConnectionCommand(): Promise<void> {
    try {
      const result = await this.testKimiConnection();
      const first = result.firstModel ? `，示例模型 ${result.firstModel}` : "";
      new Notice(`Kimi 连接成功，返回 ${result.modelCount} 个模型${first}。`, 8000);
    } catch (error) {
      new Notice(`Kimi 连接失败：${errorMessage(error)}`, 10000);
    }
  }

  async activateView(): Promise<void> {
    let leaf: WorkspaceLeaf | null = this.app.workspace.getLeavesOfType(VIEW_TYPE_KIMI_BATCH)[0] ?? null;
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getRightLeaf(true);
    }
    if (!leaf) {
      new Notice("无法打开 Kimi Batch 侧边栏。");
      return;
    }
    await leaf.setViewState({ type: VIEW_TYPE_KIMI_BATCH, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }

  openLogsModal(): void {
    new LogsModal(this.app, this.logger).open();
  }

  openSettings(): void {
    const setting = (this.app as unknown as {
      setting?: { open(): void; openTabById(id: string): void };
    }).setting;
    if (!setting) {
      new Notice(`请打开 设置 → 第三方插件 → ${this.manifest.name}。`);
      return;
    }
    setting.open();
    setting.openTabById(this.manifest.id);
  }

  private registerCommands(): void {
    this.addCommand({
      id: "create-batch-note",
      name: "创建 Batch 笔记",
      callback: () => void this.createNoteCommand()
    });
    this.addCommand({
      id: "send-current-note",
      name: "提交当前笔记",
      checkCallback: (checking) => {
        const file = this.getActiveMarkdownFile();
        if (!file || !this.isBatchFileSync(file)) {
          return false;
        }
        if (!checking) {
          void this.openSubmitModal(file);
        }
        return true;
      }
    });
    this.addCommand({
      id: "fetch-current-result",
      name: "获取当前笔记结果",
      checkCallback: (checking) => {
        const file = this.getActiveMarkdownFile();
        if (!file || !this.hasBatchIdSync(file)) {
          return false;
        }
        if (!checking) {
          void this.manualFetch(file);
        }
        return true;
      }
    });
    this.addCommand({
      id: "open-task-center",
      name: "打开任务控制台",
      callback: () => void this.activateView()
    });
    this.addCommand({
      id: "show-logs",
      name: "查看日志",
      callback: () => this.openLogsModal()
    });
    this.addCommand({
      id: "test-connection",
      name: "测试 Kimi 连接",
      callback: () => void this.testConnectionCommand()
    });
  }

  private registerEvents(): void {
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.scheduleUIRefresh(80);
      })
    );
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file instanceof TFile && file.extension === "md") {
          this.scheduleUIRefresh(600);
        }
      })
    );
    this.registerEvent(
      this.app.metadataCache.on("resolved", () => {
        if (!this.settings.autoFetch) {
          return;
        }
        if (this.metadataScanTimer !== null) {
          window.clearTimeout(this.metadataScanTimer);
        }
        this.metadataScanTimer = window.setTimeout(() => {
          this.metadataScanTimer = null;
          void this.scheduler.scanAll();
        }, 1000);
      })
    );
  }

  private async buildPreparedSubmission(note: BatchNote): Promise<PreparedSubmission> {
    const basePath = this.getVaultBasePath();
    if (!basePath && promptContainsReferenceLines(note.prompt)) {
      throw new Error("当前环境不支持本地文件引用。");
    }
    let resolution: ReferenceResolution = {
      prompt: note.prompt,
      files: [],
      issues: [],
      totalBytes: 0,
      totalChars: note.prompt.length,
      referenceCount: 0
    };
    if (promptContainsReferenceLines(note.prompt)) {
      resolution = await resolvePromptReferences(
        note.prompt,
        {
          notePath: note.file.path,
          vaultBasePath: basePath ?? ""
        },
        this.settings
      );
      if (resolution.issues.some((issue) => issue.level === "error")) {
        throw new ReferenceResolutionError(resolution);
      }
    }
    const createdAt = new Date().toISOString();
    return {
      note,
      prompt: resolution.prompt,
      resolution,
      createdAt,
      scheduledFetch: buildScheduledFetch(note.meta.completionWindow, this.settings, new Date(createdAt))
    };
  }

  private getActiveMarkdownFile(): TFile | null {
    const file = this.app.workspace.getActiveFile();
    return file && file.extension === "md" ? file : null;
  }

  private isBatchFileSync(file: TFile): boolean {
    const frontMatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
    const value = frontMatter?.kimi_batch;
    return value === true || value === "true";
  }

  private hasBatchIdSync(file: TFile): boolean {
    const frontMatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
    const value = frontMatter?.batch_id;
    return typeof value === "string" && value.trim().length > 0;
  }

  private getVaultBasePath(): string | null {
    const adapter = this.app.vault.adapter;
    return adapter instanceof FileSystemAdapter ? adapter.getBasePath() : null;
  }

  private scheduleUIRefresh(delay = 150): void {
    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      void this.refreshAll(false);
    }, delay);
  }

  private async refreshStatusBar(): Promise<void> {
    const file = this.getActiveMarkdownFile();
    if (!file) {
      this.statusBarEl.style.display = "none";
      return;
    }
    try {
      const note = await parseBatchNote(this.app, file);
      if (!note.meta.kimiBatch) {
        this.statusBarEl.style.display = "none";
        return;
      }
      this.statusBarEl.style.display = "";
      const status = presentStatus(note.meta, note.result);
      let text = statusBarText(note.meta, note.result);
      const scheduled = parseDateValue(note.meta.scheduledFetch);
      if (
        scheduled &&
        scheduled.getTime() > Date.now() &&
        (status.state === "validating" ||
          status.state === "pending" ||
          status.state === "in-progress" ||
          status.state === "finalizing" ||
          status.state === "cancelling")
      ) {
        text += ` ${formatCountdown(scheduled)}`;
      }
      this.statusBarEl.textContent = text;
      const tooltip = [
        file.basename,
        status.label,
        note.meta.batchId ? `Batch ${note.meta.batchId}` : "",
        scheduled ? `计划 ${formatLocalDateTime(scheduled)}` : ""
      ]
        .filter(Boolean)
        .join("\n");
      this.statusBarEl.setAttribute("aria-label", tooltip);
      this.statusBarEl.title = tooltip;
    } catch {
      this.statusBarEl.style.display = "none";
    }
  }

  private refreshViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_KIMI_BATCH)) {
      if (leaf.view instanceof BatchCenterView) {
        void leaf.view.refresh();
      }
    }
  }
}
