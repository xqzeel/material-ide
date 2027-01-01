# Material IDE

A lightweight, cross-platform code editor built with **Tauri v2**, **CodeMirror 6**, **xterm.js**, and **Material Design 3 Expressive** dynamic theming.

## Features
- Dynamic Material 3 color engine (`SchemeFidelity`) with live color wheel
- CodeMirror 6 with syntax highlighting, live diagnostics (C++ / Python), code folding, and split-view editing
- Integrated PTY terminal (`xterm.js`) and one-click Run button
- Global workspace search (`Ctrl+Shift+F`), command palette (`Ctrl+P` / `Ctrl+Shift+P`), and Git panel

## Development
```bash
npm install
npx tauri dev
```

## Build
```bash
# Linux (build + install desktop launcher)
npm run install-linux

# Windows (run on Windows 11)
npx tauri build
```
