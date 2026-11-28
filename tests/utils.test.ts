import { describe, expect, it } from "vitest";
import type { BatchNoteMeta } from "../src/types";
import {
  completionWindowToMs,
  computeScheduledFetch,
  formatCountdown,
  hasFetchedResult,
  resultIsPlaceholder
} from "../src/utils";

const baseMeta: BatchNoteMeta = {
  kimiBatch: true,
  model: "kimi-k3.1-pro",
  completionWindow: "24h",
  batchId: "batch_1",
  outputFileId: "",
  status: "completed",
  scheduledFetch: "",
  createdAt: "",
  resultFetchedAt: "",
  resultBatchId: "",
  error: ""
};

describe("completion windows", () => {
  it("maps supported windows to milliseconds", () => {
    expect(completionWindowToMs("12h")).toBe(12 * 60 * 60 * 1000);
    expect(completionWindowToMs("24h")).toBe(24 * 60 * 60 * 1000);
    expect(completionWindowToMs("7d")).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it("computes scheduled fetch with a buffer", () => {
    const from = new Date("2026-11-28T00:00:00.000Z");
    expect(computeScheduledFetch("24h", 5, from)).toBe("2026-11-29T00:05:00.000Z");
  });

  it("formats a countdown", () => {
    const now = new Date("2026-11-28T00:00:00.000Z");
    const target = new Date("2026-11-29T02:12:00.000Z");
    expect(formatCountdown(target, now)).toBe("1d 2h");
  });
});

describe("result state", () => {
  it("detects placeholders", () => {
    expect(resultIsPlaceholder("")).toBe(true);
    expect(resultIsPlaceholder("> 提交后，结果将自动写入此处。")).toBe(true);
    expect(resultIsPlaceholder("Generated design")).toBe(false);
  });

  it("uses result_fetched_at as the primary idempotency marker", () => {
    expect(hasFetchedResult(baseMeta, "")).toBe(false);
    expect(hasFetchedResult({ ...baseMeta, resultFetchedAt: "2026-11-29T00:00:00.000Z" }, "")).toBe(true);
    expect(hasFetchedResult(baseMeta, "Existing result")).toBe(true);
  });

  it("does not treat a result from another batch as the current result", () => {
    expect(hasFetchedResult({ ...baseMeta, resultBatchId: "batch_0" }, "Old result")).toBe(false);
    expect(hasFetchedResult({ ...baseMeta, resultBatchId: "batch_1" }, "Current result")).toBe(true);
  });

  it("does not treat a pending submission marker as a fetched result", () => {
    expect(hasFetchedResult({ ...baseMeta, resultBatchId: "__pending__" }, "Old result")).toBe(false);
  });
});
