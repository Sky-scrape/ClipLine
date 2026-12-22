# 贡献指南 (Contributing to ClipLine)

感谢你关注 ClipLine！欢迎通过 Issue 反馈问题、提出建议，或直接提交 Pull Request 参与改进。

## 开发环境准备

- **Node.js**：20+
- **Rust**：最新稳定版（含 `cargo` 与 `rustc`）
- **Windows 编译环境**：Visual Studio Build Tools（MSVC）与 WebView2 运行时

## 本地运行与调试

```bash
# 1. 安装前端依赖
npm install

# 2. 启动独立开发版（使用独立数据目录与默认快捷键 Ctrl+Alt+Space，不影响正式版数据）
npm run tauri:dev

# Windows 用户也可直接运行根目录脚本
start-dev.bat
```

## 提交前检查

提交 Pull Request 前，请确保以下检查全部通过：

```bash
# TypeScript 类型检查
npx tsc --noEmit

# 前端单元测试（Vitest）
npm test

# 前端生产构建
npm run build

# Rust 后端测试
cargo test --manifest-path src-tauri/Cargo.toml
```

## 提交流程建议

1. Fork 本仓库并基于 `main` 创建功能或修复分支（如 `feat/xxx` 或 `fix/xxx`）。
2. 保持改动聚焦，尽量为新增的核心逻辑补充单元测试（前端 Vitest / 后端 `cargo test`）。
3. 提交 PR 时简明说明改动动机、核心实现与验证步骤；若涉及界面交互变化，建议附上截图或录屏。
