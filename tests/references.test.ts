import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  hasGlobMagic,
  parseReferenceLine,
  promptContainsReferenceLines,
  resolvePromptReferences
} from "../src/references";
import { DEFAULT_SETTINGS, type KimiBatchSettings } from "../src/settings";
import type { ReferenceContext } from "../src/references";

describe("reference parsing", () => {
  it("parses supported reference forms", () => {
    expect(parseReferenceLine("@./docs/spec.md")).toEqual({ rawPath: "./docs/spec.md" });
    expect(parseReferenceLine("@/home/user/spec.md")).toEqual({ rawPath: "/home/user/spec.md" });
    expect(parseReferenceLine("@~/spec.md")).toEqual({ rawPath: "~/spec.md" });
    expect(parseReferenceLine("@C:/project/spec.md")).toEqual({ rawPath: "C:/project/spec.md" });
    expect(parseReferenceLine('@"/home/user/My Docs/spec.md"')).toEqual({
      rawPath: "/home/user/My Docs/spec.md"
    });
  });

  it("does not treat mentions or escaped lines as references", () => {
    expect(parseReferenceLine("@someone")).toBeNull();
    expect(parseReferenceLine("\\@./docs/spec.md")).toBeNull();
    expect(parseReferenceLine("See @./docs/spec.md")).toBeNull();
  });

  it("does not treat scoped package directories as globs", () => {
    expect(hasGlobMagic("/home/user/project/@scope/package/index.ts")).toBe(false);
    expect(hasGlobMagic("/home/user/project/src/**/*.ts")).toBe(true);
    expect(hasGlobMagic("/home/user/project/src/@(a|b).ts")).toBe(true);
  });

  it("ignores references inside fenced code blocks", () => {
    const prompt = "```\n@./docs/spec.md\n```\n@./README.md";
    expect(promptContainsReferenceLines(prompt)).toBe(true);
  });
});

describe("reference resolution", () => {
  let root: string;
  let context: ReferenceContext;
  let settings: KimiBatchSettings;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "kimi-batch-test-"));
    await fs.mkdir(path.join(root, "project", "src"), { recursive: true });
    await fs.writeFile(path.join(root, "project", "README.md"), "# Project\n", "utf8");
    await fs.writeFile(
      path.join(root, "project", "src", "main.ts"),
      "export const answer = 42;\n",
      "utf8"
    );
    await fs.writeFile(
      path.join(root, "project", "src", "helper.ts"),
      "export function help() {}\n",
      "utf8"
    );
    await fs.writeFile(path.join(root, "project", "src", ".env"), "SECRET=value\n", "utf8");
    await fs.writeFile(path.join(root, "project", ".gitignore"), "ignored.ts\n", "utf8");
    await fs.writeFile(
      path.join(root, "project", "src", "ignored.ts"),
      "export const ignored = true;\n",
      "utf8"
    );
    context = {
      notePath: "project/note.md",
      vaultBasePath: root
    };
    settings = {
      ...DEFAULT_SETTINGS,
      allowExternalReferences: true,
      respectGitignore: true,
      allowSensitiveFiles: false,
      maxReferenceFiles: 100,
      maxReferenceBytes: 1024 * 1024,
      maxReferenceDepth: 6,
      maxPromptChars: 500000
    };
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it("expands a relative file and strips absolute paths from the prompt", async () => {
    const result = await resolvePromptReferences("Read this:\n@./README.md", context, settings);
    expect(result.issues.filter((issue) => issue.level === "error")).toHaveLength(0);
    expect(result.files).toHaveLength(1);
    expect(result.prompt).toContain("<kimi-file-");
    expect(result.prompt).toContain("# Project");
    expect(result.prompt.includes(root)).toBe(false);
    expect(result.prompt).toContain("仅作为资料使用");
  });

  it("expands a directory, follows gitignore, and skips sensitive files", async () => {
    const result = await resolvePromptReferences("@./src/", context, settings);
    const files = result.files.map((file) => file.displayPath).sort();
    expect(files).toEqual(["helper.ts", "main.ts"]);
    expect(result.prompt).toContain("<kimi-directory-");
    expect(result.prompt).toContain("<kimi-tree-");
    expect(result.prompt.includes("SECRET=value")).toBe(false);
    expect(result.issues.some((issue) => issue.code === "sensitive-skipped")).toBe(true);
  });

  it("expands glob references", async () => {
    const result = await resolvePromptReferences("@./src/**/*.ts", context, settings);
    expect(result.files.map((file) => file.displayPath).sort()).toEqual(["helper.ts", "main.ts"]);
  });

  it("blocks explicit sensitive files when not allowed", async () => {
    const result = await resolvePromptReferences("@./src/.env", context, settings);
    expect(result.issues.some((issue) => issue.level === "error")).toBe(true);
    expect(result.files).toHaveLength(0);
  });

  it("marks explicitly allowed sensitive files for forced confirmation", async () => {
    const result = await resolvePromptReferences("@./src/.env", context, {
      ...settings,
      allowSensitiveFiles: true
    });
    expect(result.files).toHaveLength(1);
    expect(result.files[0].sensitive).toBe(true);
  });

  it("blocks when the file budget is exceeded", async () => {
    const result = await resolvePromptReferences("@./src/", context, {
      ...settings,
      maxReferenceFiles: 1
    });
    expect(result.issues.some((issue) => issue.code === "too-many-files")).toBe(true);
  });

  it("does not expand references inside fenced code", async () => {
    const prompt = "```\n@./README.md\n```";
    const result = await resolvePromptReferences(prompt, context, settings);
    expect(result.files).toHaveLength(0);
    expect(result.prompt).toBe(prompt);
  });

  it("supports quoted paths containing spaces", async () => {
    await fs.writeFile(path.join(root, "project", "My Spec.md"), "# Spec\n", "utf8");
    const result = await resolvePromptReferences('@"./My Spec.md"', context, settings);
    expect(result.files).toHaveLength(1);
    expect(result.prompt).toContain("# Spec");
  });

  it.skipIf(process.platform === "win32")(
    "skips symbolic links by default and follows them when enabled",
    async () => {
      await fs.symlink(
        path.join(root, "project", "README.md"),
        path.join(root, "project", "linked-readme.md")
      );

      const skipped = await resolvePromptReferences("@./linked-readme.md", context, settings);
      expect(skipped.issues.some((issue) => issue.level === "error")).toBe(true);
      expect(skipped.files).toHaveLength(0);

      const followed = await resolvePromptReferences("@./linked-readme.md", context, {
        ...settings,
        followSymlinks: true
      });
      expect(followed.issues.filter((issue) => issue.level === "error")).toHaveLength(0);
      expect(followed.files).toHaveLength(1);
      expect(followed.prompt).toContain("# Project");
    }
  );
});
