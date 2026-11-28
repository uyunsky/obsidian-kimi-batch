import { truncateText } from "./utils";

export type LogLevel = "info" | "warn" | "error";

export interface LogEntry {
  timestamp: Date;
  level: LogLevel;
  message: string;
}

export class KimiBatchLogger {
  private entries: LogEntry[] = [];
  private readonly limit = 200;
  private diagnostics = true;

  setDiagnostics(enabled: boolean): void {
    this.diagnostics = enabled;
  }

  info(message: string): void {
    if (!this.diagnostics) {
      return;
    }
    this.add("info", message);
  }

  warn(message: string): void {
    this.add("warn", message);
  }

  error(message: string): void {
    this.add("error", message);
  }

  list(): LogEntry[] {
    return [...this.entries];
  }

  clear(): void {
    this.entries = [];
  }

  private add(level: LogLevel, message: string): void {
    const safeMessage = truncateText(message, 4000);
    this.entries.push({ timestamp: new Date(), level, message: safeMessage });
    if (this.entries.length > this.limit) {
      this.entries.splice(0, this.entries.length - this.limit);
    }
    const prefix = `[Kimi Batch] ${level.toUpperCase()}`;
    if (level === "error") {
      console.error(prefix, safeMessage);
    } else if (level === "warn") {
      console.warn(prefix, safeMessage);
    } else {
      console.info(prefix, safeMessage);
    }
  }
}
