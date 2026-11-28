import { App, Notice, TFile } from "obsidian";
import type { KimiBatchLogger } from "./logger";
import { parseBatchNote, markLegacyResultFetched } from "./note";
import type { KimiBatchSettings } from "./settings";
import type { BatchNote, FetchMode, FetchOutcome } from "./types";
import { errorMessage, hasFetchedResult, isActiveStatus, parseDateValue, resultIsPlaceholder } from "./utils";

const MAX_TIMEOUT = 2_147_000_000;
const ACTIVE_RETRY_DELAYS = [10 * 60 * 1000, 30 * 60 * 1000, 60 * 60 * 1000];
const FAILURE_RETRY_DELAYS = [5 * 60 * 1000, 15 * 60 * 1000, 30 * 60 * 1000];

export interface SchedulerHost {
  app: App;
  settings: KimiBatchSettings;
  logger: KimiBatchLogger;
  getBatchNotes(): Promise<BatchNote[]>;
  fetchNote(file: TFile, mode: FetchMode, onProgress?: (step: number, message: string) => void): Promise<FetchOutcome>;
  refreshUI(): void;
}

export class BatchScheduler {
  private readonly timers = new Map<string, number>();
  private readonly dueAt = new Map<string, number>();
  private readonly inFlight = new Set<string>();
  private readonly activeRetryCounts = new Map<string, number>();
  private readonly failureRetryCounts = new Map<string, number>();
  private readonly queue = new TaskQueue(2);
  private intervalId: number | null = null;
  private started = false;
  private lastScanAt = 0;
  private readonly onFocus = (): void => {
    this.checkDue();
    if (Date.now() - this.lastScanAt > 5 * 60 * 1000) {
      void this.scanAll();
    }
  };
  private readonly onOnline = (): void => {
    this.checkDue();
  };
  private readonly onVisibilityChange = (): void => {
    if (document.visibilityState === "visible") {
      this.checkDue();
    }
  };

  constructor(private readonly host: SchedulerHost) {}

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    window.addEventListener("focus", this.onFocus);
    window.addEventListener("online", this.onOnline);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    this.intervalId = window.setInterval(() => this.checkDue(), 60_000);
    void this.scanAll();
  }

  stop(): void {
    if (!this.started) {
      return;
    }
    this.started = false;
    window.removeEventListener("focus", this.onFocus);
    window.removeEventListener("online", this.onOnline);
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    for (const timer of this.timers.values()) {
      window.clearTimeout(timer);
    }
    this.timers.clear();
    this.dueAt.clear();
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  async scanAll(): Promise<void> {
    if (!this.host.settings.autoFetch) {
      return;
    }
    this.lastScanAt = Date.now();
    let notes: BatchNote[];
    try {
      notes = await this.host.getBatchNotes();
    } catch (error) {
      this.host.logger.error(`扫描 Batch 笔记失败：${errorMessage(error)}`);
      return;
    }
    for (const note of notes) {
      if (this.hasPendingWork(note.file)) {
        continue;
      }
      await this.scheduleFile(note.file);
    }
  }

  async scheduleFile(file: TFile): Promise<void> {
    if (!this.host.settings.autoFetch) {
      this.clearFile(file);
      return;
    }
    this.clearFile(file);
    let note: BatchNote;
    try {
      note = await parseBatchNote(this.host.app, file);
    } catch (error) {
      this.host.logger.warn(`读取 ${file.path} 失败：${errorMessage(error)}`);
      return;
    }
    if (!note.meta.kimiBatch || !note.meta.batchId) {
      return;
    }
    if (note.meta.status === "completed") {
      if (!note.meta.resultFetchedAt && !note.meta.resultBatchId && !resultIsPlaceholder(note.result)) {
        await markLegacyResultFetched(this.host.app, file, note.meta.batchId);
        this.host.refreshUI();
        return;
      }
      if (hasFetchedResult(note.meta, note.result)) {
        return;
      }
      this.enqueueFetch(file, "auto");
      return;
    }
    if (note.meta.status === "failed" || note.meta.status === "expired" || note.meta.status === "cancelled") {
      return;
    }
    const scheduled = parseDateValue(note.meta.scheduledFetch);
    if (!scheduled) {
      this.enqueueFetch(file, "auto");
      return;
    }
    const delay = scheduled.getTime() - Date.now();
    if (delay <= 0) {
      this.enqueueFetch(file, "auto");
      return;
    }
    this.setTimer(file, delay);
  }

  resetRetry(file: TFile): void {
    this.activeRetryCounts.delete(file.path);
    this.failureRetryCounts.delete(file.path);
  }

  private checkDue(): void {
    const now = Date.now();
    for (const [filePath, dueTime] of [...this.dueAt.entries()]) {
      if (dueTime > now) {
        continue;
      }
      const file = this.host.app.vault.getAbstractFileByPath(filePath);
      if (!(file instanceof TFile)) {
        this.clearPath(filePath);
        continue;
      }
      this.clearPath(filePath);
      this.enqueueFetch(file, "auto");
    }
  }

  private enqueueFetch(file: TFile, mode: FetchMode): void {
    if (this.inFlight.has(file.path)) {
      return;
    }
    this.inFlight.add(file.path);
    this.queue.add(async () => {
      try {
        const result = await this.host.fetchNote(file, mode);
        if (result.filled) {
          new Notice(`Kimi Batch 结果已回填到《${file.basename}》。`);
          this.activeRetryCounts.delete(file.path);
          this.failureRetryCounts.delete(file.path);
        } else if (isActiveStatus(result.status)) {
          this.scheduleActiveRetry(file);
        } else {
          this.activeRetryCounts.delete(file.path);
          this.failureRetryCounts.delete(file.path);
        }
      } catch (error) {
        const message = errorMessage(error);
        this.host.logger.error(`自动获取 ${file.path} 失败：${message}`);
        this.scheduleFailureRetry(file);
      } finally {
        this.inFlight.delete(file.path);
      }
    });
  }

  private scheduleActiveRetry(file: TFile): void {
    const count = this.activeRetryCounts.get(file.path) ?? 0;
    const delay = ACTIVE_RETRY_DELAYS[Math.min(count, ACTIVE_RETRY_DELAYS.length - 1)];
    this.activeRetryCounts.set(file.path, count + 1);
    this.setTimer(file, delay);
  }

  private scheduleFailureRetry(file: TFile): void {
    const count = this.failureRetryCounts.get(file.path) ?? 0;
    const delay = FAILURE_RETRY_DELAYS[Math.min(count, FAILURE_RETRY_DELAYS.length - 1)];
    this.failureRetryCounts.set(file.path, count + 1);
    this.setTimer(file, delay);
  }

  private setTimer(file: TFile, delay: number): void {
    this.clearFile(file);
    const safeDelay = Math.min(Math.max(delay, 1000), MAX_TIMEOUT);
    const dueTime = Date.now() + safeDelay;
    this.dueAt.set(file.path, dueTime);
    const timer = window.setTimeout(() => {
      this.timers.delete(file.path);
      this.dueAt.delete(file.path);
      this.enqueueFetch(file, "auto");
    }, safeDelay);
    this.timers.set(file.path, timer);
  }

  private clearFile(file: TFile): void {
    this.clearPath(file.path);
  }

  private hasPendingWork(file: TFile): boolean {
    return this.inFlight.has(file.path) || this.timers.has(file.path) || this.dueAt.has(file.path);
  }

  private clearPath(filePath: string): void {
    const timer = this.timers.get(filePath);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      this.timers.delete(filePath);
    }
    this.dueAt.delete(filePath);
  }
}

class TaskQueue {
  private readonly tasks: Array<() => Promise<void>> = [];
  private running = 0;

  constructor(private readonly concurrency: number) {}

  add(task: () => Promise<void>): void {
    this.tasks.push(task);
    this.pump();
  }

  private pump(): void {
    while (this.running < this.concurrency && this.tasks.length > 0) {
      const task = this.tasks.shift();
      if (!task) {
        return;
      }
      this.running += 1;
      void task().finally(() => {
        this.running -= 1;
        this.pump();
      });
    }
  }
}
