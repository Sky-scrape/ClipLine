<div align="center">

<img src="./docs/logo.svg" width="112" alt="ClipLine logo" />

<h1>ClipLine</h1>

<p><b>Keep everyday things within reach.</b><br />
A lightweight top-of-screen rack for your text, links, images, files and folders — one pull away, one click to paste.</p>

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
  <a href="#download--install"><b>Download</b></a> &nbsp;·&nbsp;
  <a href="#key-features">Features</a> &nbsp;·&nbsp;
  <a href="#screenshots">Screenshots</a> &nbsp;·&nbsp;
  <a href="#keyboard-shortcuts">Shortcuts</a> &nbsp;·&nbsp;
  <a href="#build-from-source">Build</a> &nbsp;·&nbsp;
  <a href="./README.md">简体中文</a>
</p>

<img src="./docs/preview-en.gif" width="100%" alt="ClipLine demo: pull down the rack, switch clotheslines, create a card and copy with one click" />

<sub>Top handle → pull down the rack → switch racks → create a card → one-click copy</sub>

</div>

---

## Why ClipLine?

Clipboard history keeps piling up. The things you actually reuse every day get buried. ClipLine takes a different approach: hang the information you need most at the top edge of your screen, pull it down when you need it, and let it disappear when you're done.

| Hang once, use often | One-click paste | Local-first |
| :--- | :--- | :--- |
| Text, links, images, files and folders — five card types on one clothesline. | Click a card to copy, collapse the rack, and paste into the window you were already using. | Everything stays on your machine, with optional cloud-folder sync and full backups. |

---

## Download & Install

<div align="center">

[![Download for Windows](https://img.shields.io/badge/Download-Windows%2010%20%2F%2011-2C4A63?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Sky-scrape/ClipLine/releases/latest)
&nbsp;
[![Download for macOS (Beta)](https://img.shields.io/badge/Download-macOS%2012%2B%20(Beta)-5D7A68?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/Sky-scrape/ClipLine/releases/latest)

</div>

| Build | Best for | Notes |
| :--- | :--- | :--- |
| **Windows Installer (MSI / NSIS)** | Standard installation, autostart | Get the latest installer from [Releases](https://github.com/Sky-scrape/ClipLine/releases) |
| **Windows Portable (`ClipLine-windows-x64-portable.exe`)** | No-install, carry it anywhere | Runs directly, no registry changes |
| **macOS Installer (`.dmg`)** | macOS 12.0+ | Download `aarch64.dmg` for Apple Silicon or `x64.dmg` for Intel; if Gatekeeper blocks first launch, run `xattr -cr /Applications/ClipLine.app` |
| **Build from source** | Developers, customization | See [Build from source](#build-from-source) |

> **Platform support**: Full native integration targets **Windows 10 / 11**. **macOS (Apple Silicon / Intel, experimental Beta)** includes native pasteboard, Finder reveal, focus restoration, `visibleFrame` menu-bar/notch avoidance, and `CGEvent` `⌘V` auto-paste (requires Accessibility permission). macOS feedback is welcome via [Issues](https://github.com/Sky-scrape/ClipLine/issues) (notch/menu-bar offset, `⌘V` auto-paste, Finder drag-and-drop, menu-bar tray placement, and `Option+Space` shortcut). Linux currently runs with basic fallback behavior.

<details>
<summary><b>Windows SmartScreen note</b></summary>

Because this open-source project is not yet signed with a commercial code-signing certificate, Windows Defender SmartScreen may warn on first launch. After verifying the download is from this repository's Releases, click **More info → Run anyway**.

</details>

---

## Key Features

### An unobtrusive rack at the top edge

- **Minimal footprint**: A `210 × 26px` floating handle (left / center / right) that stays on top without cluttering the taskbar (`skipTaskbar`).
- **Multi-monitor & high-DPI aware**: Expands at the top of the display under your cursor and adapts to the logical screen width.
- **Fullscreen auto-hide**: On Windows, `SetWinEventHook(EVENT_SYSTEM_FOREGROUND)` plus low-frequency checks hide the rack while a fullscreen app is active, then restore it afterwards.
- **Seamless focus restoration**: Full keyboard control while open; on collapse, `WS_EX_NOACTIVATE` is restored and focus returns to the previous foreground window.
- **Smart collapse**: Auto-collapses when the pointer leaves (configurable delay) or when you switch apps; stays open while pinned, editing or dragging.
- **One-click auto-paste**: Click a text or image card to copy it, collapse the rack, restore the previous window and send `Ctrl + V`. `Shift + Click` or pin mode copies without collapsing.
- **Foreground-app rack switching**: Bind racks to process names (`boundApps`) and ClipLine shows the right rack for each app.
- **Hand-drawn paper-style tray menu**: Right-click the tray icon for a matching paper-textured menu (open / collapse, settings, quit).

### Five card types for five kinds of content

| Type | What it does | Interaction |
| :--- | :--- | :--- |
| **Text & templates** | Supports `{{date}}`, `{{date:FORMAT}}`, `{{time}}`, `{{datetime}}`, `{{uuid}}` and `{{clipboard}}`, rendered at copy / paste time. | Click to copy; `Shift + Click` copies without collapsing |
| **Web links** | Detects `http(s)://` URLs from the clipboard or drag-and-drop, fetches the page `<title>` asynchronously (3s timeout). | Click to open in your default browser |
| **High-res images** | Stores originals locally and generates up to `720px` wide thumbnails (Lanczos3 + JPEG Q92), upgrading old low-res thumbnails automatically. | Click to copy; hover for a lossless preview; right-click to open the original |
| **Files** | Any local file type (documents, spreadsheets, slides, archives, code, audio/video, generic), reference mode by default without duplicating large files. | Click to open; right-click to copy, reveal, convert to managed copy or relocate a broken path |
| **Folders** | Bind frequently used local directories, with broken-path detection and one-click open. | Click to open |

### Privacy, sync & polish

- **Clipboard history popover**: Keeps the latest 15 text / image items **in memory only** (never written to disk, loop-proof), with per-item delete, high-res hover image preview (up to `960px` `CatmullRom` + JPEG Q92, smart viewport placement), one-click paste or promote-to-rack.
- **Per-card privacy mask**: Blur sensitive cards during screen sharing or recording while keeping copy / paste functional; masked cards never trigger hover previews.
- **Expiring clips**: Auto-remove temporary cards after 1 hour, end of day, or 24 hours.
- **Physical micro-motion & clip sounds**: Spring-sway feedback pivoting at the clothespin, with optional Web Audio–synthesized wood / brass clip sounds.
- **Light & dark paper themes**: Light paper, dark paper, or follow the system.
- **Backups & sync**: Atomic writes, rolling backups, an external `rack_data.json` sync watcher, full `.clipline.zip` backup / restore, and per-rack `.zip` import / export.

---

## Screenshots

| Five kinds of cards, one clothesline | Dark paper theme |
| :---: | :---: |
| [![Card rack](./docs/screenshot-cards.png)](./docs/screenshot-cards.png) | [![Dark theme](./docs/screenshot-dark.png)](./docs/screenshot-dark.png) |
| **New card** | **Racks for different work** |
| [![New card](./docs/screenshot-editor.png)](./docs/screenshot-editor.png) | [![Work rack](./docs/screenshot-work.png)](./docs/screenshot-work.png) |

---

## Keyboard Shortcuts

| Action | Description |
| :--- | :--- |
| `Alt + Space` (customizable) | Global shortcut to expand / collapse the rack (dev build defaults to `Ctrl + Alt + Space`) |
| `Esc` | Close popover / overlay / clear search, or collapse the rack |
| `Ctrl + V` | Hang the current clipboard content (auto-detects text / link / image / file / folder) |
| `Ctrl + F` or just type | Focus and filter cards; press `Enter` with no match to create a card from the search text |
| `←` / `→` or `Tab` / `Shift + Tab` | Move the card selection; `Enter` triggers the default copy / open action |
| `Ctrl + E` | Edit the selected card |
| `Delete` / `Backspace` | Delete the selected card |
| `1` – `9` | Switch to the corresponding rack |
| `Shift + Click` | Copy only, without collapsing or auto-pasting |
| Drag a card | Reorder within a rack; **lift a card onto another rack tab to move it there** (`Esc` cancels) |
| Native drag & drop | Drop multiple local files / folders / images at once |

---

## Tech Stack

- **Desktop shell & backend**: [Tauri v2](https://v2.tauri.app/), Rust, `tauri-plugin-single-instance`, `tauri-plugin-dialog`, `tauri-plugin-autostart`, `tauri-plugin-global-shortcut`, `arboard`, `image`, `zip`, `ureq`, `windows-sys`
- **Frontend**: React 19, TypeScript, Vite 6, Tailwind CSS v4, Motion (`motion/react`), Lucide Icons
- **Testing & CI**: Vitest, `cargo test`, GitHub Actions

---

## Build from Source

### Prerequisites

- **Node.js** 20+
- **Rust** stable toolchain (`rustup` / `cargo`)
- **Windows**: Visual Studio Build Tools (MSVC) and the WebView2 runtime

```bash
# Install frontend dependencies
npm install

# Run the isolated dev build (separate data dir, default shortcut Ctrl+Alt+Space)
npm run tauri:dev

# Browser-only fallback preview
npm run dev

# Type-check & run tests
npx tsc --noEmit
npm test
cargo test --manifest-path src-tauri/Cargo.toml

# Build the installer (MSI / NSIS)
npm run tauri:build

# Build the portable executable only
npm run tauri:build:portable
```

---

## Data, Sync & Backups

Data is stored under the system app data directory (`app_data_dir`) by default. You can point it to OneDrive / Dropbox / any sync folder in Settings and migrate with one click:

> The dev build (`npm run tauri:dev`) uses an isolated `com.clipline.desktop.dev` / `<app_data_dir>-dev`, so it never touches your production data.

| File / folder | Purpose |
| :--- | :--- |
| `settings.json` | User settings (local `app_data_dir`, atomic writes) |
| `rack_data.json` | Rack and card metadata (`schemaVersion: 1`, atomic writes), with an external-change watcher (`start_store_watcher`) for cloud sync |
| `backups/` | Rolling backups before each write (latest 5 kept); corrupted data is isolated as `rack_data.corrupted.<timestamp>.json` |
| `images/` & `images/thumbs/` | Original images and up to `720px` thumbnails (orphan cleanup supported) |
| `files/` | Files converted to managed copies |

---

## FAQ

<details>
<summary><b>How is ClipLine different from clipboard history tools like Ditto?</b></summary>

Clipboard history is organized by time. ClipLine is organized by purpose: you deliberately hang the things you reuse, then click them when needed instead of scrolling through a long history.

</details>

<details>
<summary><b>Is my data uploaded anywhere?</b></summary>

No. Everything stays local. Cloud sync is optional and happens only through a folder you choose. Clipboard history lives in memory and is never written to disk.

</details>

<details>
<summary><b>Why does SmartScreen warn on first launch?</b></summary>

The project does not have a commercial code-signing certificate yet. After verifying the download is from this repository's Releases, choose **More info → Run anyway**.

</details>

<details>
<summary><b>Does it support macOS / Linux?</b></summary>

Windows 10 / 11 has the full native experience. **macOS 12.0+ (experimental Beta)** ships `aarch64.dmg` (Apple Silicon) and `x64.dmg` (Intel) builds starting from `v0.2`, including native pasteboard, Finder reveal, focus restoration, menu-bar/notch avoidance, and `⌘V` auto-paste (requires Accessibility permission; if Gatekeeper blocks first launch, run `xattr -cr /Applications/ClipLine.app`). Linux currently runs with basic fallback behavior.

</details>

---

## Contributing, Security & License

- See [CONTRIBUTING.md](./CONTRIBUTING.md) for the development workflow and PR checks.
- See [CHANGELOG.md](./CHANGELOG.md) for release history.
- See [SECURITY.md](./SECURITY.md) for local-only data guarantees and vulnerability reporting.
- Licensed under the [MIT License](./LICENSE).
