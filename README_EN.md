# ClipLine

English | [简体中文](./README.md)

A lightweight, always-available top-of-screen desktop clothesline rack built with [Tauri v2](https://v2.tauri.app/), React 19, TypeScript, and Rust.

ClipLine docks as a minimal handle at the top edge of your screen. Hover, click, or press `Alt + Space` (customizable) to pull down a clothesline rack where your frequent text snippets, dynamic templates, web links, images, files, and folders hang on wooden/brass clothespins—ready for one-click auto-paste and instant auto-collapse.

<!-- After recording a demo GIF, place it at docs/preview.gif and uncomment:
![ClipLine Preview](./docs/preview.gif)
-->

---

## Download & Install

> **Platform Support**: Full native desktop integration (fullscreen auto-hide, seamless focus restoration, auto-paste, clipboard listener, and foreground-app rack switching) targets **Windows 10 / 11**. macOS and Linux currently run with basic fallback behavior.

Download pre-built binaries from the repository's **Releases** page:
- **Installer (MSI / NSIS)** for standard installation and autostart support.
- **Portable executable (`ClipLine-portable.exe`)** for zero-install usage.

> **Windows SmartScreen Note**: Because this open-source project is not yet signed with a commercial code-signing certificate, Windows Defender SmartScreen may warn on first launch. After verifying the download is from this repository's Releases, click **More info → Run anyway**.

---

## Key Features

- **Unobtrusive Top Dock**: Minimal `210 × 26px` floating handle (left / center / right), always on top without cluttering the taskbar (`skipTaskbar`), multi-monitor & high-DPI aware, and auto-hidden during fullscreen apps.
- **Seamless Focus & Auto-Paste**: Click a text or image card to copy, collapse the rack, restore focus to your previous app, and paste via `Ctrl + V` automatically (`Shift + Click` or pin mode copies without collapsing). Configurable leave-collapse delay.
- **Foreground-App Auto-Switch**: Bind racks to specific process names (`boundApps`) so ClipLine automatically switches to the right card rack for your active app.
- **Five Card Types**:
  - **Text & Dynamic Templates**: Supports `{{date}}`, `{{date:FORMAT}}`, `{{time}}`, `{{datetime}}`, `{{uuid}}`, and `{{clipboard}}`.
  - **Web Links**: Auto-detects `http(s)://` URLs and fetches `<title>` asynchronously.
  - **High-Res Images**: Stores originals locally with `720px` (Lanczos3 + JPEG Q92) thumbnails and lossless hover preview.
  - **Files & Folders**: Reference local files/folders without duplicating large files, convert to managed copies, and detect/relocate broken paths.
- **Local-First Privacy & Polish**:
  - **In-Memory Clipboard History**: Captures the latest 15 clipboard items in RAM only (never written to disk).
  - **Privacy Blur Mask**: Blur sensitive cards during screen sharing while keeping one-click copy/paste functional.
  - **Expiring Clips**: Auto-remove temporary cards after 1 hour, end of day, or 24 hours.
  - **Sync & Backups**: Atomic writes, rolling backups, external `rack_data.json` sync watcher, full `.clipline.zip` backup/restore, and single-rack `.zip` import/export.

---

## Development & Building from Source

### Prerequisites
- **Node.js** 20+
- **Rust** stable toolchain (`cargo` / `rustc`)
- **Windows**: Visual Studio Build Tools (MSVC) and WebView2 runtime

```bash
# Install dependencies
npm install

# Run isolated dev build (separate dev data dir, default shortcut Ctrl+Alt+Space)
npm run tauri:dev

# Type-check & run tests
npx tsc --noEmit
npm test
cargo test --manifest-path src-tauri/Cargo.toml

# Build installer (MSI / NSIS)
npm run tauri:build

# Build portable executable only
npm run tauri:build:portable
```

---

## Contributing, Security & License

- See [CONTRIBUTING.md](./CONTRIBUTING.md) for development workflow and PR checks.
- See [CHANGELOG.md](./CHANGELOG.md) for release history.
- See [SECURITY.md](./SECURITY.md) for local-only data guarantees and vulnerability reporting.
- Licensed under the [MIT License](./LICENSE).
