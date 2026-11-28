import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type KimiBatchPlugin from "../main";
import type { CompletionWindow } from "../types";
import { COMPLETION_WINDOWS, errorMessage, isHttpsUrl, normalizeBaseUrl } from "../utils";

export class KimiBatchSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: KimiBatchPlugin
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Kimi Batch" });

    containerEl.createEl("h3", { text: "API 配置" });

    let apiKeyInput: HTMLInputElement | null = null;
    const apiKeySetting = new Setting(containerEl)
      .setName("API Key")
      .setDesc("环境变量 MOONSHOT_API_KEY 优先于此处填写的 Key。")
      .addText((text) => {
        apiKeyInput = text.inputEl;
        text.inputEl.type = "password";
        text.setPlaceholder("sk-...");
        text.setValue(this.plugin.settings.apiKey);
        text.onChange(async (value) => {
          await this.plugin.updateSettings({ apiKey: value.trim() });
          this.renderApiKeySource(sourceEl);
        });
      })
      .addButton((button) => {
        button.setButtonText("显示").onClick(() => {
          if (!apiKeyInput) {
            return;
          }
          const showing = apiKeyInput.type === "text";
          apiKeyInput.type = showing ? "password" : "text";
          button.setButtonText(showing ? "显示" : "隐藏");
        });
      })
      .addButton((button) => {
        button.setButtonText("清除").onClick(async () => {
          if (!window.confirm("确认清除插件中保存的 API Key？")) {
            return;
          }
          await this.plugin.updateSettings({ apiKey: "" });
          apiKeySetting.settingEl.querySelector("input")?.setAttribute("value", "");
          if (apiKeyInput) {
            apiKeyInput.value = "";
          }
          this.renderApiKeySource(sourceEl);
        });
      });

    const sourceEl = new Setting(containerEl).setName("API Key 来源").setDesc("自动检测");
    this.renderApiKeySource(sourceEl);

    const connectionSetting = new Setting(containerEl)
      .setName("连接测试")
      .setDesc("调用 /models 验证 API Key、Base URL 和网络，不会创建 Batch 任务。")
      .addButton((button) => {
        button.setButtonText("测试连接").onClick(async () => {
          button.setDisabled(true);
          button.setButtonText("测试中…");
          connectionSetting.setDesc("正在连接 Kimi API…");
          try {
            const result = await this.plugin.testKimiConnection();
            const first = result.firstModel ? `，示例：${result.firstModel}` : "";
            connectionSetting.setDesc(`连接成功，返回 ${result.modelCount} 个模型${first}。`);
            new Notice("Kimi 连接成功。");
          } catch (error) {
            const message = errorMessage(error);
            connectionSetting.setDesc(`连接失败：${message}`);
            new Notice(`Kimi 连接失败：${message}`, 10000);
          } finally {
            button.setDisabled(false);
            button.setButtonText("测试连接");
          }
        });
      });

    new Setting(containerEl)
      .setName("Base URL")
      .setDesc("仅支持 HTTPS，保存时自动移除末尾斜杠。")
      .addText((text) => {
        text.setPlaceholder("https://api.moonshot.cn/v1");
        text.setValue(this.plugin.settings.baseUrl);
        text.onChange(async (value) => {
          const normalized = normalizeBaseUrl(value);
          if (!isHttpsUrl(normalized)) {
            text.inputEl.addClass("kimi-batch-input-invalid");
            return;
          }
          text.inputEl.removeClass("kimi-batch-input-invalid");
          await this.plugin.updateSettings({ baseUrl: normalized });
        });
        text.inputEl.addEventListener("blur", () => {
          const normalized = normalizeBaseUrl(text.inputEl.value);
          if (isHttpsUrl(normalized)) {
            text.inputEl.removeClass("kimi-batch-input-invalid");
            return;
          }
          new Notice("Base URL 必须是完整的 HTTPS 地址。");
          text.setValue(this.plugin.settings.baseUrl);
          text.inputEl.removeClass("kimi-batch-input-invalid");
        });
      });

    new Setting(containerEl)
      .setName("默认模型")
      .setDesc("创建新 Batch 笔记时写入的模型。")
      .addText((text) => {
        text.setPlaceholder("kimi-k3.1-pro");
        text.setValue(this.plugin.settings.defaultModel);
        text.onChange(async (value) => {
          if (!value.trim()) {
            return;
          }
          await this.plugin.updateSettings({ defaultModel: value.trim() });
        });
      });

    new Setting(containerEl)
      .setName("默认完成窗口")
      .setDesc("创建新笔记时使用，可被单篇笔记的 frontmatter 覆盖。")
      .addDropdown((dropdown) => {
        for (const window of COMPLETION_WINDOWS) {
          dropdown.addOption(window, window);
        }
        dropdown.setValue(this.plugin.settings.defaultCompletionWindow);
        dropdown.onChange(async (value) => {
          await this.plugin.updateSettings({ defaultCompletionWindow: value as CompletionWindow });
        });
      });

    containerEl.createEl("h3", { text: "任务行为" });

    new Setting(containerEl)
      .setName("提交前显示确认弹窗")
      .setDesc("展示模型、完成窗口、引用文件和计划获取时间。")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.confirmBeforeSubmit).onChange(async (value) => {
          await this.plugin.updateSettings({ confirmBeforeSubmit: value });
        })
      );

    new Setting(containerEl)
      .setName("自动获取结果")
      .setDesc("到达计划时间后自动查询并回填；关闭后仅保留手动获取。")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.autoFetch).onChange(async (value) => {
          await this.plugin.updateSettings({ autoFetch: value });
        })
      );

    new Setting(containerEl)
      .setName("到期缓冲时间")
      .setDesc("计划获取时间 = 提交时间 + 完成窗口 + 缓冲时间。")
      .addDropdown((dropdown) => {
        for (const minutes of [0, 5, 15, 30]) {
          dropdown.addOption(String(minutes), `${minutes} 分钟`);
        }
        dropdown.setValue(String(this.plugin.settings.fetchBufferMinutes));
        dropdown.onChange(async (value) => {
          await this.plugin.updateSettings({ fetchBufferMinutes: Number(value) });
        });
      });

    containerEl.createEl("h3", { text: "外部引用（桌面版）" });

    new Setting(containerEl)
      .setName("允许引用 vault 外文件")
      .setDesc("关闭后 @/ 与 @~/ 外部路径会报错，@./ 仍可引用 vault 内文件。")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.allowExternalReferences).onChange(async (value) => {
          await this.plugin.updateSettings({ allowExternalReferences: value });
        })
      );

    new Setting(containerEl)
      .setName("遵循 .gitignore")
      .setDesc("目录和 Glob 引用时跳过被忽略的文件。")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.respectGitignore).onChange(async (value) => {
          await this.plugin.updateSettings({ respectGitignore: value });
        })
      );

    new Setting(containerEl)
      .setName("跟随符号链接")
      .setDesc("默认关闭以避免目录循环和越界读取；仅在信任引用目录时开启。")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.followSymlinks).onChange(async (value) => {
          await this.plugin.updateSettings({ followSymlinks: value });
        })
      );

    new Setting(containerEl)
      .setName("允许引用敏感文件")
      .setDesc("显式引用 .env、私钥等文件时仍需通过提交预览确认；目录引用不会自动包含敏感文件。")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.allowSensitiveFiles).onChange(async (value) => {
          await this.plugin.updateSettings({ allowSensitiveFiles: value });
        })
      );

    new Setting(containerEl)
      .setName("最大文件数")
      .setDesc("目录或 Glob 引用超过该数量时阻止提交。")
      .addText((text) => {
        text.inputEl.type = "number";
        text.setValue(String(this.plugin.settings.maxReferenceFiles));
        text.onChange(async (value) => {
          const parsed = Number(value);
          if (Number.isFinite(parsed) && parsed > 0) {
            await this.plugin.updateSettings({ maxReferenceFiles: Math.round(parsed) });
          }
        });
      });

    new Setting(containerEl)
      .setName("最大总大小")
      .setDesc("单次提交所有引用文件的合计上限。")
      .addDropdown((dropdown) => {
        const options = [
          [512 * 1024, "512 KB"],
          [1024 * 1024, "1 MB"],
          [5 * 1024 * 1024, "5 MB"],
          [10 * 1024 * 1024, "10 MB"]
        ] as const;
        for (const [bytes, label] of options) {
          dropdown.addOption(String(bytes), label);
        }
        dropdown.setValue(String(this.plugin.settings.maxReferenceBytes));
        dropdown.onChange(async (value) => {
          await this.plugin.updateSettings({ maxReferenceBytes: Number(value) });
        });
      });

    new Setting(containerEl)
      .setName("最大目录深度")
      .setDesc("超过深度的目录会被跳过并显示在引用预览中。")
      .addText((text) => {
        text.inputEl.type = "number";
        text.setValue(String(this.plugin.settings.maxReferenceDepth));
        text.onChange(async (value) => {
          const parsed = Number(value);
          if (Number.isFinite(parsed) && parsed > 0) {
            await this.plugin.updateSettings({ maxReferenceDepth: Math.round(parsed) });
          }
        });
      });

    new Setting(containerEl)
      .setName("最大提示词估算字符数")
      .setDesc("展开引用后的提示词超过该值时阻止提交。")
      .addText((text) => {
        text.inputEl.type = "number";
        text.setValue(String(this.plugin.settings.maxPromptChars));
        text.onChange(async (value) => {
          const parsed = Number(value);
          if (Number.isFinite(parsed) && parsed > 1000) {
            await this.plugin.updateSettings({ maxPromptChars: Math.round(parsed) });
          }
        });
      });

    containerEl.createEl("h3", { text: "结果与诊断" });

    new Setting(containerEl)
      .setName("运行日志")
      .setDesc("查看最近的内存日志，不会记录 API Key 或完整提示词。")
      .addButton((button) =>
        button.setButtonText("查看日志").onClick(() => {
          this.plugin.openLogsModal();
        })
      );

    new Setting(containerEl)
      .setName("诊断日志")
      .setDesc("关闭后仅记录警告和错误，不记录提交流程明细。")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.diagnostics).onChange(async (value) => {
          await this.plugin.updateSettings({ diagnostics: value });
        })
      );

    containerEl.createEl("p", {
      cls: "kimi-batch-settings-footer",
      text: "配置修改后自动保存。"
    });
  }

  private renderApiKeySource(setting: Setting): void {
    const source = this.plugin.getApiKeySource();
    const label = source === "environment" ? "环境变量 MOONSHOT_API_KEY（优先）" : source === "settings" ? "插件设置" : "未配置";
    setting.setDesc(label);
  }
}
