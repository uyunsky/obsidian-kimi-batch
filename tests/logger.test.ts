import { describe, expect, it, vi } from "vitest";
import { KimiBatchLogger } from "../src/logger";

describe("KimiBatchLogger", () => {
  it("keeps warnings and errors when diagnostics are disabled", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const logger = new KimiBatchLogger();
    logger.setDiagnostics(false);
    logger.info("details");
    logger.warn("warning");
    logger.error("failure");
    expect(logger.list().map((entry) => entry.level)).toEqual(["warn", "error"]);
    expect(info.mock.calls.length).toBe(0);
    expect(warn.mock.calls.length).toBe(1);
    expect(error.mock.calls.length).toBe(1);
    vi.restoreAllMocks();
  });
});
