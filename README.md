# 花集 Huaji Desktop

本地花朵壁纸工作台：手机扫码配对直传原图（原图仅存内存），多协议视觉模型识别花朵，本地 CPU 生成壁纸（stable-diffusion.cpp + DreamShaper8 LCM）。

**官方网站 / Official website:** [https://huaji-site.pages.dev](https://huaji-site.pages.dev) — 产品说明、使用指南、常见问题与桌面端下载页（[Download page](https://huaji-site.pages.dev/download/)），提供简体中文 / English / 日本語 / Español / Français / Deutsch 六语内容。

花集（Huaji / Flower Wallpaper Studio）是一款免费、无广告的本地花朵壁纸工具：用手机拍下花朵，通过局域网直连传到电脑，在桌面端本地识别并合成壁纸，无需注册账号，原图与成品壁纸都不会上传到服务器。

- Windows 10/11 x64
- Electron + TypeScript
- 六语界面：简体中文 / English / 日本語 / Español / Français / Deutsch

## 功能

- **连接手机**：局域网二维码配对（一次性 6 位配对码 + 一次性 token），iPhone 浏览器打开配对页直传原图；原图仅存内存不写盘。
- **工作台**：识别花朵 → 选风格/构图/留白/补充想法 → 一键生成壁纸。
- **引擎设置**：本机 Ollama（内置 CPU 运行时 + moondream）或自带 API Key（OpenAI 兼容 / Gemini）；密钥用系统 `safeStorage` 加密保存。
- **安全**：`contextIsolation` + `sandbox`、拒绝导航与弹窗、拒绝一切权限请求、外链白名单、渲染层不加载任何远程资源。

## 开发

```bash
npm install
npm run build      # tsc
npm run typecheck  # tsc --noEmit
npm run smoke      # 配对服务冒烟测试
npm run dev        # 构建并启动桌面端
```

本地运行时（可选）：

```bash
npm run install-runtime   # 下载 CPU 版 Ollama 到 .runtime/ollama
npm run install-model     # 下载 moondream 到本机 Ollama 模型库
```

生图模型（约 2.0 GB）不随安装包分发：首次在应用内「引擎设置 → 下载生图模型」时下载并做 SHA-256 校验，保存到用户目录后离线可用。

## 打包

```bash
npm run pack   # 生成 release/win-unpacked
npm run dist   # 生成 NSIS 安装包与便携版
```

## 许可证

[MIT](LICENSE)

## Code signing policy

The published `v0.1.0` Windows installer is **unsigned**. Windows SmartScreen may show an "unknown publisher" warning; verify the SHA-256 checksum listed on the [official download page](https://huaji-site.pages.dev/download/) before running it. No code-signing certificate is currently held; if free open-source signing is approved later, releases will be re-signed and this section updated.

This program does not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

