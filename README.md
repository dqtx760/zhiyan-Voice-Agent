<p align="center">
  <img src="assets/readme/zhiyan-hero.png" alt="知言 Windows 桌面语音助手" width="720" />
</p>

<h1 align="center">知言</h1>

<p align="center">
  <strong>Windows 桌面 AI 语音助手</strong>
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#交互方式">交互方式</a> ·
  <a href="#配置说明">配置说明</a> ·
  <a href="#发布到-github-前">发布到 GitHub 前</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Windows-10%2F11%20x64-0078d4?logo=windows&logoColor=white" alt="Windows 10/11 x64" />
  <img src="https://img.shields.io/badge/voice--first-1683ff" alt="Voice first" />
  <img src="https://img.shields.io/badge/license-MIT-2ea44f" alt="MIT License" />
</p>

> 知言把语音唤醒、语音识别、AI 理解、Windows 系统操作和语音播报连接成一次连续的桌面交互。

## 知言是什么？

知言是面向 Windows 10/11 的语音优先桌面助手。你可以按住快捷键直接说话，也可以通过唤醒词开始对话；简单的应用启动、音量和媒体控制由本地命令路由器直接执行，复杂问题则交给你配置的大模型与工具完成。

用户界面中的产品名称为“知言”。仓库内部仍保留部分 Daisy 的包名、配置文件名和兼容字段，避免升级时丢失既有设置。

## 项目来源与改造说明

本项目基于原项目 [Daisy Voice Agent](https://github.com/forestai123456/Daisy-Voice-Agent) 进行二次开发。原项目主要面向 macOS 使用场景；由于开发者日常使用 Windows，本项目将其改造为适配 Windows 10/11 的版本。

改造内容包括 Windows 应用与系统控制、本地 Whisper 唤醒运行时、Windows 全局快捷键、Windows 安装包构建，以及面向 Windows 用户的设置界面与使用说明。感谢原项目作者及其开源贡献。

## 能做什么？

| 场景 | 知言可以做的事 |
| --- | --- |
| **语音对话** | 回答问题、联网搜索、查询天气、时间和赛事，并用 Edge TTS 播报结果。 |
| **应用控制** | 打开或关闭 Windows 应用、打开默认浏览器、输入文本、发送快捷键、调节音量与控制媒体。 |
| **文件与效率** | 创建、读取、写入和整理文件；创建提醒、日程、计时器和闹钟。 |
| **本地快捷命令** | “打开微信”“打开 Chrome”“调低音量”等高频命令无需等待大模型判断。 |
| **语音唤醒** | 本地 Whisper 负责唤醒词监听；唤醒后使用云端 ASR 识别完整指令。 |

## 交互方式

### 快捷键：按住即说

默认快捷键为右侧 `Alt`（`RightAlt`），可在“个性化”中修改：

1. 按下快捷键，开始录音；
2. 持续按住，持续采集语音；
3. 松开快捷键，停止录音并提交识别；
4. 知言播报时，再次按住快捷键即可打断当前回答并直接说新问题；
5. 按 `Esc` 结束本轮会话并隐藏悬浮球。

### 语音唤醒：连续对话

说出设置中的唤醒词（默认“嘿 大强”）后，知言开始聆听。你可以提问或下达操作指令；完成回答或执行后，它会继续等待下一句。若一段时间没有开始说话，悬浮球自动隐藏，后台唤醒词监听仍保持运行。

知言正在播报时，再说一次唤醒词即可打断当前回答，并立即开始聆听你的新问题。快捷键同样可以作为手动打断方式。

## 快速开始

### 环境要求

- Windows 10 或 Windows 11，x64；
- Node.js 22 或更新版本；
- npm；
- 麦克风权限；
- 已配置的大模型 API 与火山引擎 / 豆包 ASR 凭据。

### 从源码运行

```powershell
git clone https://github.com/forestai123456/Daisy-Voice-Agent.git
cd Daisy-Voice-Agent
npm install
copy .env.example daisy.env
# 编辑 daisy.env，填入你自己的服务凭据
npm run dev
```

也可以启动后在“模型配置”“语音识别”“语音唤醒”等设置页填写信息。应用会将可写配置保存到本机的应用用户数据目录；不要将该配置文件上传到 GitHub。

### 构建 Windows 安装包

```powershell
npm run build
npm run dist:win
```

安装包会生成在 `releases/` 目录。Windows 版依赖 `assets/bin` 中的本地运行时文件；打包前请确认其中的 `whisper-cli.exe` 及其 DLL 依赖完整存在。

## 配置说明

复制 `.env.example` 为 `daisy.env` 后，至少填写以下项目：

| 配置项 | 用途 |
| --- | --- |
| `DEEPSEEK_API_KEY` | 大模型 API Key；也支持兼容 OpenAI 格式的服务。 |
| `DEEPSEEK_BASE_URL` / `DEEPSEEK_MODEL` | 模型服务地址与模型名称。 |
| `VOLCENGINE_APP_ID` / `VOLCENGINE_ACCESS_TOKEN` | 火山引擎 / 豆包流式 ASR 凭据。 |
| `GLOBAL_SHORTCUT` | 全局按住说话快捷键，Windows 默认 `RightAlt`。 |
| `WAKE_WORD_ENABLED` / `WAKE_WORD` | 是否启用语音唤醒及唤醒词。 |
| `WHISPER_MODEL` | 本地唤醒词监听使用的 Whisper 模型。 |

`daisy.env`、`.env`、日志和 Whisper 模型文件均已在 `.gitignore` 中排除。不要把真实 Key、Token、对话记录或个人截图写进源码、README、Issue 或提交记录。

## 项目结构

```text
src/
├── main/                 # Electron 主进程、会话状态机、ASR、TTS、Windows 系统控制
│   ├── command/          # 本地命令路由器
│   ├── control/windows.ts# Windows 应用、文件与系统工具
│   ├── wakeword/         # 本地 Whisper 唤醒词监听
│   └── shortcut/         # 全局快捷键与 Esc 退出逻辑
├── preload/              # 主进程与渲染进程之间的受控通信
├── renderer/             # 音频采集与静态资源
└── renderer-settings/    # 知言设置中心
assets/
├── bin/                  # Windows 本地运行时与 whisper-cli
└── models/               # 本地 Whisper 模型（不提交）
```

## 发布到 GitHub 前

1. 检查工作区：`git status`；
2. 确认 `daisy.env`、`.env`、日志、模型文件和个人截图没有被暂存；
3. Windows 运行时文件位于 `assets/bin`。它们目前不被忽略；若希望其他开发者从源码直接运行或自行打包，请有意识地将必需的 EXE 与 DLL 一并提交；
4. 暂存后执行 `git diff --cached`，再次确认没有 API Key、Token 或个人信息；
5. 执行 `npm run build`，确认构建成功后再推送。

## 隐私与安全

- API Key、Access Token 与个人设置只应保留在本机；
- 唤醒词检测使用本地 Whisper，完整语音识别与复杂任务会调用你配置的第三方服务；
- 知言可执行 Windows 系统操作、访问文件或运行命令，请只在可信设备上使用，并谨慎确认涉及删除、外发或终端命令的请求；
- 使用第三方模型、ASR 或搜索服务前，请自行评估相应的隐私政策。

## 许可证

本项目采用 [MIT License](LICENSE) 发布。Electron、whisper.cpp、Edge TTS 及其他第三方组件仍适用其各自的许可证。

## 关于作者

**大强同学** — 科技博主，也是一名 GitHub 开源作者。非科班出身，以实践驱动开发，践行 Build in Public 成长理念，深耕 Windows 效率生态，擅长将 AI Agent 从构想转化为可落地的实用方案。我坚信 AI 与智能体将重塑个人做事方式，愿以自身技术积累，助力个体把握智能时代机遇，高效提升自身创作、办公与成长效率。

| 平台 | 链接 |
| --- | --- |
| 🌐 官网 | [dqtx.cc](https://www.dqtx.cc/) · [742112.xz](https://www.742112.xyz/) |
| 𝕏 Twitter | [@Derek Zhao](https://x.com/dqtx760) |
| 📺 B站 | [大强同学_](https://space.bilibili.com/491358682/upload/video) |
| ▶️ YouTube | [@Derek Zhao](https://www.youtube.com/@dqtx760/videos) |
| 📕 小红书 | [大强同学](https://www.xiaohongshu.com/user/profile/5ce0d3a7000000001202e31b?xhsshare=CopyLink&appuid=5ce0d3a7000000001202e31b&apptime=1715165695) |
| 💬 公众号 | 微信搜「大强同学」或扫码关注 ↓ |

![](https://gitee.com/da-qiang-classmate/typora/raw/master/image/未命名的设计（2）.webp)
