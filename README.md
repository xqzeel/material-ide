<div align="center">

# Material IDE

**A lightweight, cross-platform code editor built with Material Design 3 Expressive, Tauri v2, and CodeMirror 6.**

![Version](https://img.shields.io/github/v/release/xqzeel/material-ide?style=flat-square&color=7c5cff)
![Platform](https://img.shields.io/badge/platform-Linux%20%7C%20Windows-2f3136?style=flat-square)
![Tauri](https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square&logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-Backend-000000?style=flat-square&logo=rust&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-green?style=flat-square)

[Download Latest Release](https://github.com/xqzeel/material-ide/releases/latest) • [Features](#-features) • [Shortcuts](#%EF%B8%8F-keyboard-shortcuts) • [Build from Source](#%EF%B8%8F-build-from-source)

</div>

---

## ✨ Features

- **Material Design 3 Expressive UI** — Tonal surface hierarchy, pill controls, smooth transitions, slim Navigation Rail, clean workspace switcher, and zero harsh 1px borders.
- **Dynamic M3 Theme Engine (Offline)** — Pick any seed color on the live color wheel and generate harmonious light/dark palettes via `@material/material-color-utilities` (`SchemeFidelity`).
- **Pro Code Editor (CodeMirror 6)** — Syntax highlighting, code folding, bracket pair matching, indent guides, multi-cursor (`Ctrl+D`), file-type icons, breadcrumbs, and **Split Editor View** (`Ctrl+\`).
- **Live Diagnostics & Problems Panel** — Real-time error/warning squigglies and hover tooltips for **C++** (`g++`) and **Python** (`ruff` / `py_compile`), plus a clickable **Problems** drawer.
- **Integrated PTY Terminal & One-Click Run** — Built-in `xterm.js` terminal powered by Rust `portable-pty`, paired with a one-click `Run` button for fast compile/execute cycles.
- **Full Workspace Tooling** — Right-click sidebar file management, **Global Workspace Search** (`Ctrl+Shift+F` with regex & case-sensitive toggles), **Command Palette** (`Ctrl+P` / `Ctrl+Shift+P`), and a dedicated **Source Control (Git)** panel with stage/unstage, commit, and read-only diff view.
- **Code Formatting** — `Shift+Alt+F` hooks into local `clang-format`, `ruff`/`black`, or `prettier` when installed.

---

## 📥 Downloads

Grab the latest pre-built binaries from the [Releases](https://github.com/xqzeel/material-ide/releases/latest) page:

| Platform | File | Notes |
| :--- | :--- | :--- |
| **Windows 11/10** | `Material.IDE_0.1.0_x64-setup.exe` | Recommended NSIS installer |
| **Windows 11/10** | `Material.IDE_0.1.0_x64_en-US.msi` | MSI installer |
| **Windows 11/10** | `material_ide.exe` | Standalone portable executable |
| **Linux (Fedora/RHEL)** | `Material.IDE-0.1.0-1.x86_64.rpm` | Native RPM package |
| **Linux (Ubuntu/Debian)** | `Material.IDE_0.1.0_amd64.deb` | Native DEB package |
| **Linux (Universal)** | `Material.IDE_0.1.0_amd64.AppImage` | Portable AppImage |

> **Note:** Releases are built and published automatically via GitHub Actions on every `v*` tag.

---

## ⌨️ Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl+Shift+E` | Focus Explorer |
| `Ctrl+Shift+F` | Global Workspace Search |
| `Ctrl+Shift+G` | Source Control (Git) |
| `Ctrl+B` | Toggle Sidebar |
| `Ctrl+\` | Toggle Split Editor View |
| `Ctrl+D` | Select Next Occurrence (Multi-Cursor) |
| `Shift+Alt+F` | Format Document |
| `Ctrl+,` | Open Settings & Theme Creator |

---

## 🛠️ Tech Stack

- **Shell / Backend:** Tauri v2, Rust, `portable-pty`
- **Editor:** CodeMirror 6 (bundled offline with `esbuild`)
- **Terminal:** `xterm.js`
- **Theming:** `@material/material-color-utilities`

---

## 🏗️ Build from Source

### Prerequisites
- **Node.js** (LTS) & **npm**
- **Rust** (`rustup`)
- **Linux (Fedora):** `webkit2gtk4.1-devel`, `openssl-devel`, `libappindicator-gtk3-devel`, `librsvg2-devel`
- **Windows:** Visual Studio Build Tools with *Desktop development with C++*

### Development
```bash
git clone [https://github.com/xqzeel/material-ide.git](https://github.com/xqzeel/material-ide.git)
cd material-ide
npm install
npx tauri dev
```

### Production Build
```bash
# Bundle frontend + build native installers for your OS
npx tauri build

# Linux shortcut (build + install desktop launcher)
npm run install-linux
```

---

## 📸 Screenshots

> *Add screenshots here by dropping them into a `docs/` folder and linking them like `![Material IDE](docs/screenshot.png)`.*

---

<div align="center">
Made by <a href="https://github.com/xqzeel">xqzeel</a>
</div>
