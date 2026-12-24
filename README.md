<div align="center">

<img src="./docs/logo.svg" width="112" alt="ClipLine logo" />

<h1>ClipLine</h1>

<p><b>把常用信息，挂在屏幕顶边。</b><br />
轻量级桌面顶部图文常驻挂架 · 文本 / 链接 / 图片 / 文件 / 文件夹，一挂即用，一键直贴。</p>

<p>
  <a href="https://github.com/Sky-scrape/ClipLine/releases"><img alt="Version" src="https://img.shields.io/github/v/release/Sky-scrape/ClipLine?style=flat-square&color=2C4A63" /></a>
  <a href="./LICENSE"><img alt="License" src="https://img.shields.io/github/license/Sky-scrape/ClipLine?style=flat-square&color=8A6D53" /></a>
  <a href="https://github.com/Sky-scrape/ClipLine/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Sky-scrape/ClipLine/actions/workflows/ci.yml/badge.svg?branch=main" /></a>
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%2010%2F11%20%7C%20macOS%20(Beta)-5D7A68?style=flat-square" />
  <img alt="Tauri" src="https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square&logo=tauri&logoColor=white" />
  <img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=0B1F2A" />
  <img alt="Rust" src="https://img.shields.io/badge/Rust-stable-CE422B?style=flat-square&logo=rust&logoColor=white" />
</p>

<p>
  <a href="#下载与安装"><b>下载安装</b></a> &nbsp;·&nbsp;
  <a href="#核心特性">核心特性</a> &nbsp;·&nbsp;
  <a href="#界面速览">界面速览</a> &nbsp;·&nbsp;
  <a href="#快捷键与操作">快捷键</a> &nbsp;·&nbsp;
  <a href="#从源码构建">从源码构建</a> &nbsp;·&nbsp;
  <a href="./README_EN.md">English</a>
</p>

<img src="./docs/preview.gif" width="100%" alt="ClipLine 动态演示：顶部把手展开挂架、切换挂绳、新建卡片与一键复制" />

<sub>顶部把手 → 拉下挂架 → 切换挂绳 → 新建卡片 → 一键复制</sub>

</div>

---

## 为什么是 ClipLine？

剪贴板历史越用越乱，常用内容却总是找不到。ClipLine 换了一个思路：把真正高频的信息夹在屏幕顶边，需要时一拉即得，用完自动收起。

| 一挂即用 | 一键直贴 | 本地优先 |
| :--- | :--- | :--- |
| 文本、链接、图片、文件、文件夹，五种卡片统统一条挂绳管理。 | 点击卡片即复制并自动收起，焦点回到原窗口，直接 `Ctrl + V`。 | 数据保存在本地，支持云盘同步与完整备份，不上传任何服务器。 |

---

## 下载与安装

<div align="center">

[![Download for Windows](https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD-Windows%2010%20%2F%2011-2C4A63?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Sky-scrape/ClipLine/releases/latest)
&nbsp;
[![Download for macOS (Beta)](https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD-macOS%2012%2B%20(Beta)-5D7A68?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/Sky-scrape/ClipLine/releases/latest)

</div>

| 版本 | 适用场景 | 说明 |
| :--- | :--- | :--- |
| **Windows 安装包（MSI / NSIS）** | 常规安装、开机自启 | 前往 [Releases](https://github.com/Sky-scrape/ClipLine/releases) 下载最新安装包 |
| **Windows 便携版（`ClipLine-windows-x64-portable.exe`）** | 免安装、随身携带 | 下载即用，不写注册表，适合放在 U 盘或同步盘 |
| **macOS 安装包（`.dmg`）** | macOS 12.0+ | Apple Silicon 下载 `aarch64.dmg`，Intel 下载 `x64.dmg`；首次打开若提示未验证开发者，可执行 `xattr -cr /Applications/ClipLine.app` |
| **源码构建** | 开发者、二次修改 | 见 [从源码构建](#从源码构建) |

> **平台说明**：完整原生交互体验面向 **Windows 10 / 11**；**macOS（Apple Silicon / Intel，实验性支持 Beta）** 已接入原生剪贴板、Finder 定位、焦点归还、`visibleFrame` 菜单栏/刘海屏避让与 `CGEvent` `⌘V` 自动粘贴（需授予「辅助功能」权限）。欢迎 Mac 用户在 [Issues](https://github.com/Sky-scrape/ClipLine/issues) 反馈实测体验（刘海屏偏移、`⌘V` 自动粘贴、Finder 拖入、托盘菜单位置与 `Option+Space` 快捷键）；Linux 目前提供基础降级支持。

<details>
<summary><b>Windows SmartScreen 提示</b></summary>

由于开源项目暂未购置商业代码签名证书，首次运行安装包或便携版时，Windows Defender SmartScreen 可能会弹出「Windows 已保护你的电脑」提示。确认文件来自本仓库 Releases 后，点击 **「更多信息」→「仍要运行」** 即可。

</details>

---

## 核心特性

### 桌面顶边的「隐形挂架」

- **极简常驻**：收起时仅保留顶部 `210 × 26px` 浮标把手（支持靠左 / 居中 / 靠右），默认置顶且不占用任务栏空间（`skipTaskbar`）。
- **多屏与高 DPI 自适应**：展开和收起自动定位到鼠标所在显示器顶部，并根据屏幕逻辑宽度动态适配挂架宽度。
- **全屏自动隐藏**：Windows 下通过 `SetWinEventHook(EVENT_SYSTEM_FOREGROUND)` + 低频检测，在全屏应用激活时自动隐藏窗口，退出全屏后恢复。
- **焦点无缝归还**：展开时完整响应键盘操作；收起时恢复 `WS_EX_NOACTIVATE` 并将焦点归还给原前台窗口。
- **智能收起**：鼠标移出挂架（支持自定义**离开收起延迟**）或切换到其他程序后自动收起；图钉固定、编辑卡片或拖拽期间保持展开。
- **一键直接粘贴（Auto-Paste）**：开启后，点击文本或图片卡片会自动写入剪贴板、收起挂架、切回原窗口并模拟 `Ctrl + V` 粘贴；按住 `Shift` 点击或图钉固定面板时仅复制不收起。
- **前景应用自动切换挂架**：支持为挂架绑定目标进程名（`boundApps`），在不同软件间切换时自动展示对应分类的卡片。
- **自绘纸感托盘菜单**：右键托盘图标弹出与应用一致的纸张风格菜单（展开 / 收起、设置、退出）。

### 五种卡片，各司其职

| 类型 | 能做什么 | 交互 |
| :--- | :--- | :--- |
| **文本与动态模板** | 支持 `{{date}}`、`{{date:FORMAT}}`、`{{time}}`、`{{datetime}}`、`{{uuid}}`、`{{clipboard}}`，复制 / 直贴前自动渲染。 | 单击复制，`Shift + 单击` 仅复制不收起 |
| **网页链接** | 自动识别剪贴板或拖入的 `http(s)://` 链接，异步抓取网页 `<title>`（3 秒超时）。 | 单击使用默认浏览器打开 |
| **高清图片** | 原图本地保存，`images/thumbs/` 生成最高 `720px` 宽（Lanczos3 + JPEG Q92）高清缩略图，旧版低清缩略图自动升级。 | 单击复制；悬停无损预览；右键调用系统看图器 |
| **通用文件** | 任意本地文件类型（文档、表格、演示、压缩包、代码、音视频等分类展示），默认 `reference` 引用模式不复制大文件。 | 单击打开；右键可复制、定位、转托管副本、重新定位失效路径 |
| **文件夹** | 绑定常用本地目录，支持路径失效检测与一键打开。 | 单击打开 |

### 隐私、同步与质感

- **待晾晒区（临时剪贴板历史）**：内存中捕获最近 15 条文本 / 图片（**不落盘**、防自循环），支持单条删除、高清图片悬停预览（最高 `960px` `CatmullRom` + JPEG Q92，自动避开视口边缘）、一键直贴或夹上当前挂绳。
- **单卡隐私遮罩**：可为敏感卡片开启模糊遮罩，防投屏 / 录屏泄密，点击仍可正常复制 / 直贴；已遮罩卡片不会触发悬停预览。
- **定时摘下（临时夹子）**：支持设置 1 小时后、今日 23:59 或 24 小时后自动清理过期卡片。
- **物理微动效与轻触音效**：卡片挂载与悬停具备以夹子为支点的弹簧摆动反馈，可选 Web Audio API 合成木夹 / 黄铜夹轻触音效。
- **深浅纸感主题**：支持浅色纸感、深色纸感与跟随系统主题。
- **备份与同步**：原子写入、滚动备份、`rack_data.json` 外部变更监听、完整 `.clipline.zip` 备份 / 还原与单挂架 `.zip` 导入 / 导出。

---

## 界面速览

| 一条挂绳，五种卡片 | 深色纸感 |
| :---: | :---: |
| [![卡片挂架](./docs/screenshot-cards.png)](./docs/screenshot-cards.png) | [![深色主题](./docs/screenshot-dark.png)](./docs/screenshot-dark.png) |
| **新增卡片** | **按工作切换挂绳** |
| [![新增卡片](./docs/screenshot-editor.png)](./docs/screenshot-editor.png) | [![工作挂绳](./docs/screenshot-work.png)](./docs/screenshot-work.png) |

---

## 快捷键与操作

| 操作 | 说明 |
| :--- | :--- |
| `Alt + Space`（可自定义） | 全局快捷键，展开或收起 ClipLine 挂架（开发版默认为 `Ctrl + Alt + Space`） |
| `Esc` | 关闭弹窗 / 浮层 / 清空搜索，或收起挂架 |
| `Ctrl + V` | 从系统剪贴板快速挂入（自动识别文本 / 链接 / 图片 / 文件 / 文件夹） |
| `Ctrl + F` 或直接键入字符 | 快速聚焦并过滤当前挂架卡片；无匹配时按 `Enter` 可直接以搜索词新建卡片 |
| `←` / `→` 或 `Tab` / `Shift + Tab` | 切换高亮卡片，`Enter` 触发默认复制 / 打开动作 |
| `Ctrl + E` | 编辑当前高亮卡片 |
| `Delete` / `Backspace` | 删除当前高亮卡片 |
| `1` - `9` | 快速切换对应编号的挂架分类 |
| `Shift + 左键点击` | 仅复制到剪贴板，不收起面板且不触发自动粘贴 |
| 拖拽卡片 | 左右拖动调整同绳顺序；**向上提起卡片并拖到顶部其他挂杆页签，松手即移到该杆**（`Esc` 取消） |
| 原生拖放 | 支持一次性将多个本地文件 / 文件夹 / 图片拖入挂架 |

---

## 技术栈

- **桌面框架与后端**：[Tauri v2](https://v2.tauri.app/)、Rust、`tauri-plugin-single-instance`、`tauri-plugin-dialog`、`tauri-plugin-autostart`、`tauri-plugin-global-shortcut`、`arboard`、`image`、`zip`、`ureq`、`windows-sys`
- **前端界面**：React 19、TypeScript、Vite 6、Tailwind CSS v4、Motion (`motion/react`)、Lucide Icons
- **测试与自动化**：Vitest、`cargo test`、GitHub Actions CI/CD

---

## 从源码构建

### 前置依赖

- **Node.js** 20+
- **Rust** 稳定版工具链（`rustup` / `cargo`）
- **Windows 编译环境**：Visual Studio Build Tools（MSVC `cl.exe`）与 WebView2 运行时

### 常用命令

```bash
# 安装前端依赖
npm install

# 启动独立开发版（使用独立数据目录与默认快捷键 Ctrl+Alt+Space，不影响正式版）
npm run tauri:dev
# Windows 也可直接运行根目录脚本：start-dev.bat

# 仅浏览器降级预览
npm run dev

# 类型检查与测试
npx tsc --noEmit
npm test
cargo test --manifest-path src-tauri/Cargo.toml

# 构建安装包（MSI / NSIS）
npm run tauri:build

# 仅生成便携版 exe（Windows 也可直接双击 build-exe.bat，产物会复制到 release\ClipLine.exe）
npm run tauri:build:portable
```

---

## 数据存储、同步与备份

数据默认保存在系统应用数据目录（`app_data_dir`）下，也可在「设置」中指向 OneDrive / 坚果云 / Dropbox 等同步目录并一键迁移：

> 开发模式（`npm run tauri:dev`）使用独立的 `com.clipline.desktop.dev` / `<应用数据目录>-dev`，与正式版 / 便携版数据互不干扰。

| 文件 / 目录 | 说明 |
| :--- | :--- |
| `settings.json` | 用户设置（保存在本地 `app_data_dir`，原子写入） |
| `rack_data.json` | 挂架与卡片元数据（`schemaVersion: 1`，原子写入），内置外部变更监听（`start_store_watcher`），云盘同步后可自动刷新 |
| `backups/` | 每次写盘前自动滚动备份（最多保留最近 5 份）；若主数据损坏将自动隔离为 `rack_data.corrupted.<timestamp>.json` |
| `images/` & `images/thumbs/` | 原图与最高 `720px` 高清缩略图（支持孤儿文件清理） |
| `files/` | 转为托管副本的文件 |

---

## 常见问题

<details>
<summary><b>ClipLine 和系统剪贴板 / Ditto 这类工具有什么区别？</b></summary>

系统剪贴板历史是「按时间堆积」的，ClipLine 是「按用途整理」的。你把真正会反复使用的内容挂在挂绳上，需要时直接点一下，不必在历史列表里翻找。

</details>

<details>
<summary><b>数据会被上传到服务器吗？</b></summary>

不会。所有数据都保存在本地，云盘同步也由你自己选择目录完成。剪贴板历史仅保存在内存中，不落盘、不上传。

</details>

<details>
<summary><b>为什么首次运行会有 SmartScreen 提示？</b></summary>

项目暂未购买商业代码签名证书。确认安装包来自本仓库 Releases 后，点击「更多信息 → 仍要运行」即可。

</details>

<details>
<summary><b>支持 macOS / Linux 吗？</b></summary>

Windows 10 / 11 提供完整原生体验。**macOS 12.0+（实验性支持 / Beta）** 已从 `v0.2` 起提供 Apple Silicon（`aarch64.dmg`）与 Intel（`x64.dmg`）安装包，支持原生剪贴板、Finder 定位、焦点归还、菜单栏/刘海屏避让与 `⌘V` 自动粘贴（需在「系统设置 → 隐私与安全性 → 辅助功能」授权；若提示未验证开发者，可执行 `xattr -cr /Applications/ClipLine.app`）。Linux 目前仅提供基础降级支持。

</details>

---

## 目录结构

<details>
<summary><b>展开查看目录结构</b></summary>

```text
ClipLine/
├── .github/                        # CI/CD 工作流与 Issue/PR 模板
├── docs/                           # README 截图与演示 GIF
├── index.html
├── package.json
├── start-dev.bat                   # Windows 一键启动测试开发版
├── build-exe.bat                   # Windows 一键构建便携版 release\ClipLine.exe
├── public/favicon.png              # 浏览器预览标签页图标
├── vite.config.ts
├── src/
│   ├── App.tsx                     # 主界面、快捷键流、原生拖放与状态装配
│   ├── types.ts                    # 前后端对齐的数据结构类型
│   ├── index.css                   # Tailwind v4 主题令牌与深/浅纸感样式
│   ├── hooks/
│   │   ├── useRackStore.ts         # 串行防抖写盘队列与状态管理
│   │   ├── useRackWindow.ts        # 窗口展开/收起、延迟控制与焦点联动
│   │   ├── useRailScroll.ts        # 横向挂绳滚动与定位控制
│   │   ├── useCardActions.ts       # 卡片增删改、复制/直贴、导入导出与拖放处理
│   │   ├── useRackActions.ts       # 挂架管理与应用绑定
│   │   ├── useCardDrag.ts          # 卡片拖拽（同绳排序 + 跨挂杆移动）
│   │   └── useAsyncListener.ts     # 异步事件订阅（避免监听器泄漏）
│   ├── lib/
│   │   ├── bridge.ts               # Tauri IPC 封装
│   │   ├── devFallback.ts          # 纯浏览器降级预览实现
│   │   ├── layout.ts               # 挂架布局与几何计算
│   │   ├── expiry.ts               # 临时卡片过期时间计算
│   │   ├── pathAndUrl.ts           # 本地路径与链接解析校验
│   │   ├── sound.ts                # Web Audio API 轻量拟物音效合成
│   │   └── template.ts             # 变量模板解析（含 date:FORMAT / uuid）
│   └── components/
│       ├── RackToolbar.tsx         # 顶部挂杆页签、搜索框与快捷工具栏
│       ├── RopeBackdrop.tsx        # 晾衣绳与背景视觉层
│       ├── HangingCard.tsx         # 悬挂卡片渲染组件
│       ├── Clothespin.tsx          # 木夹/黄铜夹 SVG 组件
│       ├── ClipboardHistoryPopover.tsx # 待晾晒区（临时剪贴板历史浮层）
│       ├── CardEditorModal.tsx     # 新建/编辑卡片弹窗（懒加载）
│       ├── ContextMenu.tsx         # 右键上下文菜单
│       ├── TrayMenuWindow.tsx      # 自绘托盘右键菜单（独立小窗口）
│       ├── ModalScrim.tsx          # 弹窗遮罩层
│       └── SettingsModal.tsx       # 设置弹窗（懒加载）
└── src-tauri/
    ├── Cargo.toml
    ├── tauri.conf.json             # 窗口、CSP、assetProtocol、原生拖放与打包配置
    ├── tauri.dev.conf.json         # 开发版独立标识与窗口标题配置
    ├── icons/                      # 应用图标（exe、托盘、安装包）
    ├── capabilities/               # Tauri v2 最小权限声明
    └── src/
        ├── main.rs                 # 二进制入口
        ├── lib.rs                  # 插件注册、托盘、快捷键与启动装配
        ├── models.rs               # 数据模型与 AppState
        ├── storage/                # 模块化存储层（store / settings / media / backup / mod）
        ├── clipboard.rs            # 剪贴板读写、CF_HDROP 与 15 条内存历史
        ├── links.rs                # 网页标题异步抓取（3s 超时）
        ├── window.rs               # 多屏/高 DPI 定位、焦点管理与自动粘贴调度
        ├── commands.rs             # #[tauri::command] 导出
        └── platform/
            ├── mod.rs              # 跨平台抽象与 Linux fallback
            ├── windows.rs          # Windows API 封装（焦点/SendInput/Hook/剪贴板监听）
            └── macos.rs            # macOS 原生封装（NSPasteboard/Finder/焦点/CGEvent）
```

</details>

---

## 参与贡献与安全隐私

- 欢迎阅读 [贡献指南](./CONTRIBUTING.md) 提交 Issue 或 Pull Request。
- 版本变更记录详见 [CHANGELOG.md](./CHANGELOG.md)。
- 本地数据隐私与安全反馈政策详见 [SECURITY.md](./SECURITY.md)。

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
