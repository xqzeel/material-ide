/**
 * Material IDE — Vanilla JS Controller
 * Bridges Tauri v2 FS, Git status, and portable-pty terminal commands
 * (with browser/demo fallback) to CodeMirror 6, xterm.js, pill tabs,
 * native Settings tab, Command Palette, fuzzy file finder, and session persistence.
 */

(() => {
  "use strict";

  const {
    EditorState,
    EditorView,
    createEditorExtensions,
    getThemeReconfigureEffects,
    jumpToLine,
    applyDiagnostics,
    syncFromSiblingAnnotation,
  } = window.CM6;
  const { Terminal, FitAddon } = window.XTermBundle || {};
  const M3Theme = window.M3ThemeEngine || null;

  // =========================================================================
  // Constants & Theme Metadata
  // =========================================================================
  const SETTINGS_STORAGE_KEY = "material_ide.settings.v1";
  const DYNAMIC_VARS_STORAGE_KEY = "material_ide.dynamic_vars.v1";
  const SESSION_STORAGE_KEY = "material_ide.session.v1";
  const RECENT_WORKSPACES_KEY = "material_ide.recent_workspaces.v1";
  const SIDEBAR_WIDTH_KEY = "material_ide.sidebar_width.v1";
  const SETTINGS_TAB_PATH = "__settings__";
  const DIFF_TAB_PREFIX = "__diff__:";
  const LIVE_CUSTOM_THEME_ID = "custom-live";
  const IGNORED_DIRS = new Set([
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    "__pycache__",
    ".venv",
    "vendor",
  ]);
  const BINARY_EXTS = new Set([
    "exe", "dll", "so", "dylib", "bin", "o", "obj", "a", "lib", "out",
    "zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar", "zst",
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "icns", "tiff", "psd",
    "pdf", "woff", "woff2", "ttf", "otf", "eot",
    "mp3", "mp4", "wav", "ogg", "flac", "avi", "mov", "mkv", "webm",
    "wasm", "pyc", "pyo", "class", "jar", "war",
    "db", "sqlite", "sqlite3", "appimage", "deb", "rpm", "dmg", "iso", "img",
  ]);
  const RUNNABLE_CPP_EXTS = new Set(["cpp", "cc", "cxx"]);

  const DEFAULT_SETTINGS = {
    palette: "cobalt",
    seedHex: "#4A7CF0",
    customThemes: [],
    mode: "dark",
    autosave: false,
    autosaveDelay: 1000,
  };

  const VALID_PALETTES = ["cobalt", "iris", "sage", "sakura"];
  const VALID_MODES = ["dark", "light"];
  const VALID_DELAYS = [500, 1000, 2000];

  const ACCENT_PRESETS = [
    { name: "Cobalt Blue", hex: "#4A7CF0" },
    { name: "Material Violet", hex: "#6750A4" },
    { name: "Ocean Teal", hex: "#0891B2" },
    { name: "Emerald Leaf", hex: "#2E7D5B" },
    { name: "Moss Lime", hex: "#65A30D" },
    { name: "Amber Gold", hex: "#D97706" },
    { name: "Coral Ember", hex: "#E05D44" },
    { name: "Sakura Rose", hex: "#D84A7A" },
  ];

  const PALETTE_CATALOG = [
    {
      id: "cobalt",
      name: "Cobalt Slate",
      desc: "Calm cool blue default",
      seedHex: "#4A7CF0",
      swatches: {
        dark: { bg: "#161A23", primary: "#A8C7FA", secondary: "#2D3B56", tertiary: "#E2BBE6" },
        light: { bg: "#E9EEF8", primary: "#1B57B5", secondary: "#D5E1F8", tertiary: "#7D4585" },
      },
    },
    {
      id: "iris",
      name: "Expressive Iris",
      desc: "Rich violet-indigo tones",
      seedHex: "#6750A4",
      swatches: {
        dark: { bg: "#191523", primary: "#D0BCFF", secondary: "#3B3154", tertiary: "#F4B8E4" },
        light: { bg: "#EDE8F8", primary: "#6246B0", secondary: "#E3D9FA", tertiary: "#8E3A74" },
      },
    },
    {
      id: "sage",
      name: "Botanical Sage",
      desc: "Grounded forest greens",
      seedHex: "#2E7D5B",
      swatches: {
        dark: { bg: "#141B17", primary: "#9FD9B3", secondary: "#283D32", tertiary: "#E5C58B" },
        light: { bg: "#E6EFE9", primary: "#1D6B43", secondary: "#CFE6D7", tertiary: "#7D5713" },
      },
    },
    {
      id: "sakura",
      name: "Sakura Quartz",
      desc: "Warm rose-mineral tones",
      seedHex: "#D84A7A",
      swatches: {
        dark: { bg: "#1E161A", primary: "#FFB2C9", secondary: "#4B2E3A", tertiary: "#D7BDF8" },
        light: { bg: "#F5E8EC", primary: "#A6345C", secondary: "#F5D6E1", tertiary: "#674696" },
      },
    },
  ];

  // =========================================================================
  // Built-in Demo Workspace (C++, Python, Rust, CSS, Markdown samples)
  // =========================================================================
  const DEMO_FILES = {
    "demo/src/tasks.cpp": {
      name: "tasks.cpp",
      content: `#include <iostream>
#include <string>
#include <vector>

struct Task {
    std::string title;
    bool completed = false;
};

int main() {
    std::vector<Task> queue = {
        {"Enable C++ syntax highlighting", true},
        {"Add integrated PTY terminal", true},
        {"Run directly with F5", true}
    };

    for (const auto& task : queue) {
        std::cout << (task.completed ? "[x] " : "[ ] ") << task.title << '\\n';
    }
    return 0;
}
`,
    },
    "demo/src/hello.py": {
      name: "hello.py",
      content: `"""Quick Python sample for Material IDE."""

def greet(name: str) -> str:
    return f"Hello from {name}!"

if __name__ == "__main__":
    themes = ["Cobalt Slate", "Expressive Iris", "Botanical Sage", "Sakura Quartz"]
    print(greet("Material IDE"))
    for idx, theme in enumerate(themes, start=1):
        print(f"  {idx}. {theme}")
`,
    },
    "demo/src/main.rs": {
      name: "main.rs",
      content: `use std::time::Instant;

/// Lightweight Material 3 Expressive IDE demo file.
fn main() {
    let start = Instant::now();
    let palette = ["surfaceDim", "surfaceContainer", "surfaceContainerLow"];

    for (level, token) in palette.iter().enumerate() {
        println!("Elevation tier {level}: {token}");
    }

    println!("Ready in {:?}", start.elapsed());
}
`,
    },
    "demo/styles/tokens.css": {
      name: "tokens.css",
      content: `/* Material 3 Expressive Tonal Hierarchy */
:root {
  --md-sys-color-surface-dim: #0E1117;
  --md-sys-color-surface-container-low: #161A23;
  --md-sys-color-surface-container: #1C212C;
  --md-sys-color-primary: #A8C7FA;
  --md-sys-shape-corner-extra-large: 24px;
  --md-sys-motion-spring-spatial: cubic-bezier(0.28, 1.24, 0.36, 1);
}
`,
    },
    "demo/README.md": {
      name: "README.md",
      content: `# Material IDE

A lightweight, cross-platform code editor designed with **Material 3 Expressive**:

- **Integrated Terminal**: toggle the rounded bottom sheet with \`Ctrl+\`\` or the status bar button.
- **In-App Run**: press \`F5\` or \`Ctrl+Enter\` to compile & run C++ or execute Python files.
- **Command Palette & Fuzzy Finder**: press \`Ctrl+P\` for files or \`Ctrl+Shift+P\` for commands.
- **Native Tauri v2 FS & Git**: open any local folder (\`Ctrl+O\`) for real file editing, PTY shell, and Git status badges.
`,
    },
  };

  // =========================================================================
  // Persisted Settings & Session Helpers
  // =========================================================================
  function sanitizeHexColor(value, fallback = "#4A7CF0") {
    if (typeof value !== "string") return fallback;
    const cleaned = value.trim().replace(/^#/, "");
    if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
      return `#${cleaned.split("").map((c) => c + c).join("").toUpperCase()}`;
    }
    if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
      return `#${cleaned.toUpperCase()}`;
    }
    return fallback;
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS, customThemes: [] };
      const parsed = JSON.parse(raw);

      const customThemes = Array.isArray(parsed.customThemes)
        ? parsed.customThemes
            .filter(
              (t) =>
                t &&
                typeof t.id === "string" &&
                typeof t.name === "string" &&
                typeof t.seedHex === "string"
            )
            .map((t) => ({
              id: t.id,
              name: t.name.trim().slice(0, 32) || "Custom Theme",
              seedHex: sanitizeHexColor(t.seedHex),
            }))
        : [];

      const rawPalette = typeof parsed.palette === "string" ? parsed.palette : DEFAULT_SETTINGS.palette;
      const isKnownCustom =
        rawPalette === LIVE_CUSTOM_THEME_ID || customThemes.some((t) => t.id === rawPalette);
      const palette =
        VALID_PALETTES.includes(rawPalette) || isKnownCustom ? rawPalette : DEFAULT_SETTINGS.palette;

      return {
        palette,
        seedHex: sanitizeHexColor(parsed.seedHex, DEFAULT_SETTINGS.seedHex),
        customThemes,
        mode: VALID_MODES.includes(parsed.mode) ? parsed.mode : DEFAULT_SETTINGS.mode,
        autosave: Boolean(parsed.autosave),
        autosaveDelay: VALID_DELAYS.includes(Number(parsed.autosaveDelay))
          ? Number(parsed.autosaveDelay)
          : DEFAULT_SETTINGS.autosaveDelay,
      };
    } catch {
      return { ...DEFAULT_SETTINGS, customThemes: [] };
    }
  }

  function persistSettings(settings) {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota / private mode failures
    }
  }

  function loadSession() {
    try {
      const raw = localStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      return {
        workspacePath: typeof parsed.workspacePath === "string" ? parsed.workspacePath : null,
        isDemo: Boolean(parsed.isDemo),
        openTabs: Array.isArray(parsed.openTabs) ? parsed.openTabs.filter((p) => typeof p === "string") : [],
        activeTab: typeof parsed.activeTab === "string" ? parsed.activeTab : null,
      };
    } catch {
      return null;
    }
  }

  function persistSession() {
    if (state.restoringSession) return;
    try {
      const persistableTabs = state.tabs.filter((t) => t.type !== "diff");
      const activeIsDiff = state.activeTabPath && state.activeTabPath.startsWith(DIFF_TAB_PREFIX);
      const activeTab = activeIsDiff
        ? persistableTabs[0]?.path || null
        : state.activeTabPath;
      const payload = {
        workspacePath: state.workspace && !fsAdapter.demoWorkspaceOpen ? state.workspace.path : null,
        isDemo: Boolean(state.workspace && fsAdapter.demoWorkspaceOpen),
        openTabs: persistableTabs.map((t) => t.path),
        activeTab,
      };
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage failures
    }
  }

  // =========================================================================
  // Filesystem & Git Adapter (Tauri v2 -> Browser FS Access -> Demo Memory)
  // =========================================================================
  class FilesystemAdapter {
    constructor() {
      this.mode = this.detectTauri() ? "tauri" : "browser";
      this.browserHandles = new Map();
      this.demoFiles = new Map();
      this.demoWorkspaceOpen = false;
    }

    detectTauri() {
      return Boolean(window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke);
    }

    async invoke(cmd, args = {}) {
      return window.__TAURI__.core.invoke(cmd, args);
    }

    async listenEvent(name, handler) {
      if (window.__TAURI__ && window.__TAURI__.event && window.__TAURI__.event.listen) {
        return window.__TAURI__.event.listen(name, handler);
      }
      return null;
    }

    getBackendLabel() {
      if (this.demoWorkspaceOpen) return "Demo Workspace";
      if (this.mode === "tauri") return "Tauri v2 FS";
      if (typeof window.showDirectoryPicker === "function") return "Browser FS API";
      return "Memory Mode";
    }

    async openDemoWorkspace() {
      this.demoWorkspaceOpen = true;
      this.demoFiles.clear();
      for (const [path, file] of Object.entries(DEMO_FILES)) {
        this.demoFiles.set(path, { ...file });
      }
      return {
        name: "material-demo",
        path: "demo",
        entries: this.buildDemoEntries("demo"),
      };
    }

    buildDemoEntries(dirPath) {
      const prefix = dirPath.endsWith("/") ? dirPath : `${dirPath}/`;
      const dirs = new Set();
      const files = [];

      for (const [fullPath, info] of this.demoFiles.entries()) {
        if (!fullPath.startsWith(prefix)) continue;
        const rest = fullPath.slice(prefix.length);
        const slashIdx = rest.indexOf("/");
        if (slashIdx !== -1) {
          dirs.add(rest.slice(0, slashIdx));
        } else {
          files.push({
            name: info.name,
            path: fullPath,
            isDir: false,
            size: info.content.length,
          });
        }
      }

      const dirEntries = Array.from(dirs)
        .sort((a, b) => a.localeCompare(b))
        .map((name) => ({
          name,
          path: `${prefix}${name}`,
          isDir: true,
          size: 0,
        }));

      files.sort((a, b) => a.name.localeCompare(b.name));
      return [...dirEntries, ...files];
    }

    async pickFolder() {
      if (this.mode === "tauri") {
        const result = await this.invoke("pick_folder");
        if (result) {
          this.demoWorkspaceOpen = false;
        }
        return result;
      }

      if (typeof window.showDirectoryPicker === "function") {
        try {
          const dirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
          this.demoWorkspaceOpen = false;
          this.browserHandles.clear();
          const rootPath = dirHandle.name;
          this.browserHandles.set(rootPath, dirHandle);
          const entries = await this.listBrowserDirectory(rootPath, dirHandle);
          return { name: dirHandle.name, path: rootPath, entries };
        } catch (err) {
          if (err && err.name === "AbortError") return null;
          throw err;
        }
      }

      return this.openDemoWorkspace();
    }

    async openFolderPath(path) {
      if (this.mode !== "tauri") return null;
      this.demoWorkspaceOpen = false;
      return this.invoke("open_workspace_path", { path });
    }

    async listBrowserDirectory(parentPath, dirHandle) {
      const entries = [];
      for await (const [name, handle] of dirHandle.entries()) {
        if (name === ".DS_Store" || name === "Thumbs.db") continue;
        if (handle.kind === "directory" && IGNORED_DIRS.has(name)) continue;
        const childPath = `${parentPath}/${name}`;
        this.browserHandles.set(childPath, handle);
        entries.push({
          name,
          path: childPath,
          isDir: handle.kind === "directory",
          size: 0,
        });
      }
      entries.sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      });
      return entries;
    }

    async listDirectory(path) {
      if (this.demoWorkspaceOpen) {
        return this.buildDemoEntries(path);
      }
      if (this.mode === "tauri") {
        return this.invoke("list_directory", { path });
      }
      const handle = this.browserHandles.get(path);
      if (!handle || handle.kind !== "directory") {
        throw new Error("Directory handle not available.");
      }
      return this.listBrowserDirectory(path, handle);
    }

    async listAllFiles(rootPath) {
      if (!rootPath) return [];
      if (this.demoWorkspaceOpen) {
        const prefix = rootPath.endsWith("/") ? rootPath : `${rootPath}/`;
        return Array.from(this.demoFiles.entries())
          .map(([path, info]) => ({
            name: info.name,
            path,
            relativePath: path.startsWith(prefix) ? path.slice(prefix.length) : path,
          }))
          .sort((a, b) => a.relativePath.localeCompare(b.relativePath));
      }
      if (this.mode === "tauri") {
        return this.invoke("list_workspace_files");
      }

      const rootHandle = this.browserHandles.get(rootPath);
      if (!rootHandle || rootHandle.kind !== "directory") return [];
      const results = [];
      const walk = async (dirPath, dirHandle, relPrefix) => {
        for await (const [name, handle] of dirHandle.entries()) {
          if (IGNORED_DIRS.has(name) || name === ".DS_Store") continue;
          const childPath = `${dirPath}/${name}`;
          const relPath = relPrefix ? `${relPrefix}/${name}` : name;
          this.browserHandles.set(childPath, handle);
          if (handle.kind === "directory") {
            await walk(childPath, handle, relPath);
          } else {
            results.push({ name, path: childPath, relativePath: relPath });
          }
        }
      };
      await walk(rootPath, rootHandle, "");
      return results;
    }

    async readFile(path) {
      if (this.demoWorkspaceOpen) {
        const file = this.demoFiles.get(path);
        if (!file) throw new Error("Demo file not found.");
        return { path, name: file.name, content: file.content, size: file.content.length };
      }
      if (this.mode === "tauri") {
        return this.invoke("read_text_file", { path });
      }
      const handle = this.browserHandles.get(path);
      if (!handle || handle.kind !== "file") {
        throw new Error("File handle not available.");
      }
      const file = await handle.getFile();
      const content = await file.text();
      return { path, name: file.name, content, size: file.size };
    }

    async writeFile(path, content) {
      if (this.demoWorkspaceOpen) {
        const existing = this.demoFiles.get(path);
        const name = existing ? existing.name : path.split("/").pop();
        this.demoFiles.set(path, { name, content });
        return;
      }
      if (this.mode === "tauri") {
        return this.invoke("write_text_file", { path, content });
      }
      const handle = this.browserHandles.get(path);
      if (!handle || handle.kind !== "file") {
        throw new Error("File handle not available for writing.");
      }
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
    }

    async createFile(parentDir, fileName) {
      const trimmed = fileName.trim();
      if (!trimmed || trimmed.includes("/") || trimmed.includes("\\")) {
        throw new Error("Enter a valid file name without path separators.");
      }
      if (this.demoWorkspaceOpen) {
        const fullPath = `${parentDir}/${trimmed}`;
        if (this.demoFiles.has(fullPath)) {
          throw new Error(`'${trimmed}' already exists.`);
        }
        this.demoFiles.set(fullPath, { name: trimmed, content: "" });
        return { name: trimmed, path: fullPath, isDir: false, size: 0 };
      }
      if (this.mode === "tauri") {
        return this.invoke("create_file", { parentDir, fileName: trimmed });
      }
      const dirHandle = this.browserHandles.get(parentDir);
      if (!dirHandle || dirHandle.kind !== "directory") {
        throw new Error("Destination directory is not accessible.");
      }
      const fileHandle = await dirHandle.getFileHandle(trimmed, { create: true });
      const childPath = `${parentDir}/${trimmed}`;
      this.browserHandles.set(childPath, fileHandle);
      return { name: trimmed, path: childPath, isDir: false, size: 0 };
    }

    async createFolder(parentDir, folderName) {
      const trimmed = folderName.trim();
      if (!trimmed || trimmed.includes("/") || trimmed.includes("\\")) {
        throw new Error("Enter a valid folder name without path separators.");
      }
      if (this.demoWorkspaceOpen) {
        const fullPath = `${parentDir}/${trimmed}`;
        // Store a hidden placeholder file or directory marker via .keep in demo mode
        const keepPath = `${fullPath}/.gitkeep`;
        this.demoFiles.set(keepPath, { name: ".gitkeep", content: "" });
        return { name: trimmed, path: fullPath, isDir: true, size: 0 };
      }
      if (this.mode === "tauri") {
        return this.invoke("create_folder", { parentDir, folderName: trimmed });
      }
      const dirHandle = this.browserHandles.get(parentDir);
      if (!dirHandle || dirHandle.kind !== "directory") {
        throw new Error("Destination directory is not accessible.");
      }
      const subHandle = await dirHandle.getDirectoryHandle(trimmed, { create: true });
      const childPath = `${parentDir}/${trimmed}`;
      this.browserHandles.set(childPath, subHandle);
      return { name: trimmed, path: childPath, isDir: true, size: 0 };
    }

    async renamePath(oldPath, newName) {
      const trimmed = newName.trim();
      if (!trimmed || trimmed.includes("/") || trimmed.includes("\\")) {
        throw new Error("Enter a valid name without path separators.");
      }
      if (this.demoWorkspaceOpen) {
        const parent = oldPath.includes("/") ? oldPath.slice(0, oldPath.lastIndexOf("/")) : "demo";
        const newPath = `${parent}/${trimmed}`;
        if (this.demoFiles.has(oldPath)) {
          if (this.demoFiles.has(newPath)) throw new Error(`'${trimmed}' already exists.`);
          const data = this.demoFiles.get(oldPath);
          this.demoFiles.delete(oldPath);
          this.demoFiles.set(newPath, { name: trimmed, content: data.content });
          return { name: trimmed, path: newPath, isDir: false, size: data.content.length };
        }
        const prefix = `${oldPath}/`;
        const updates = [];
        for (const [k, v] of this.demoFiles.entries()) {
          if (k.startsWith(prefix)) {
            updates.push([k, `${newPath}/${k.slice(prefix.length)}`, v]);
          }
        }
        for (const [oldK, newK, val] of updates) {
          this.demoFiles.delete(oldK);
          this.demoFiles.set(newK, val);
        }
        return { name: trimmed, path: newPath, isDir: true, size: 0 };
      }
      if (this.mode === "tauri") {
        return this.invoke("rename_path", { oldPath, newName: trimmed });
      }
      throw new Error("Renaming files requires the Tauri desktop app.");
    }

    async duplicateFile(sourcePath) {
      if (this.demoWorkspaceOpen) {
        const file = this.demoFiles.get(sourcePath);
        if (!file) throw new Error("Source file not found.");
        const parent = sourcePath.slice(0, sourcePath.lastIndexOf("/"));
        const dot = file.name.lastIndexOf(".");
        const stem = dot === -1 ? file.name : file.name.slice(0, dot);
        const ext = dot === -1 ? "" : file.name.slice(dot);
        let copyName = `${stem} copy${ext}`;
        let idx = 2;
        while (this.demoFiles.has(`${parent}/${copyName}`)) {
          copyName = `${stem} copy ${idx++}${ext}`;
        }
        const copyPath = `${parent}/${copyName}`;
        this.demoFiles.set(copyPath, { name: copyName, content: file.content });
        return { name: copyName, path: copyPath, isDir: false, size: file.content.length };
      }
      if (this.mode === "tauri") {
        return this.invoke("duplicate_file", { sourcePath });
      }
      throw new Error("Duplicating files requires the Tauri desktop app.");
    }

    async deletePath(targetPath) {
      if (this.demoWorkspaceOpen) {
        this.demoFiles.delete(targetPath);
        const prefix = `${targetPath}/`;
        for (const key of Array.from(this.demoFiles.keys())) {
          if (key.startsWith(prefix)) this.demoFiles.delete(key);
        }
        return;
      }
      if (this.mode === "tauri") {
        return this.invoke("delete_path", { targetPath });
      }
      throw new Error("Deleting files requires the Tauri desktop app.");
    }

    async searchWorkspace(query, { caseSensitive = false, useRegex = false } = {}) {
      const trimmed = query.trim();
      if (!trimmed) return { files: [], totalMatches: 0, truncated: false };

      if (this.mode === "tauri" && !this.demoWorkspaceOpen) {
        return this.invoke("search_workspace", {
          query: trimmed,
          caseSensitive,
          useRegex,
        });
      }

      // Client-side search fallback for Demo / Browser workspace
      let re;
      try {
        const pattern = useRegex
          ? trimmed
          : trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        re = new RegExp(pattern, caseSensitive ? "" : "i");
      } catch (err) {
        throw new Error(`Invalid search pattern: ${err.message}`);
      }

      const files = [];
      let totalMatches = 0;
      let truncated = false;
      const entries = this.demoWorkspaceOpen
        ? Array.from(this.demoFiles.entries()).map(([path, info]) => ({
            path,
            name: info.name,
            relativePath: path.replace(/^demo\//, ""),
            content: info.content,
          }))
        : [];

      for (const item of entries) {
        if (totalMatches >= 500) {
          truncated = true;
          break;
        }
        const matches = [];
        const lines = item.content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (totalMatches >= 500) {
            truncated = true;
            break;
          }
          const m = re.exec(lines[i]);
          if (m) {
            matches.push({
              line: i + 1,
              column: m.index + 1,
              matchLength: Math.max(1, m[0].length),
              preview: lines[i].trim().slice(0, 160),
            });
            totalMatches++;
          }
        }
        if (matches.length > 0) {
          files.push({
            filePath: item.path,
            relativePath: item.relativePath,
            name: item.name,
            matches,
          });
        }
      }
      return { files, totalMatches, truncated };
    }

    async getGitStatus() {
      if (this.demoWorkspaceOpen) {
        return {
          isRepo: true,
          branch: "main",
          staged: [],
          unstaged: [
            { path: "demo/src/tasks.cpp", relativePath: "src/tasks.cpp", name: "tasks.cpp", status: "M", staged: false },
            { path: "demo/src/hello.py", relativePath: "src/hello.py", name: "hello.py", status: "U", staged: false },
          ],
          fileBadges: {
            "demo/src/tasks.cpp": "M",
            "demo/src/hello.py": "U",
          },
        };
      }
      if (this.mode !== "tauri") {
        return { isRepo: false, branch: "", staged: [], unstaged: [], fileBadges: {} };
      }
      try {
        return (
          (await this.invoke("git_status")) || {
            isRepo: false,
            branch: "",
            staged: [],
            unstaged: [],
            fileBadges: {},
          }
        );
      } catch {
        return { isRepo: false, branch: "", staged: [], unstaged: [], fileBadges: {} };
      }
    }

    async getGitDiff(filePath, staged = false) {
      if (this.demoWorkspaceOpen) {
        const file = this.demoFiles.get(filePath);
        const name = file ? file.name : filePath.split("/").pop();
        const lines = (file ? file.content : "").split("\n");
        const synth =
          `--- a/${filePath}\n+++ b/${filePath}\n@@ -1,${lines.length} +1,${lines.length} @@\n` +
          lines.map((l, i) => (i === 0 ? `+${l}` : ` ${l}`)).join("\n");
        return {
          path: filePath,
          relativePath: filePath.replace(/^demo\//, ""),
          name,
          diff: synth,
          staged,
          isUntracked: false,
        };
      }
      if (this.mode !== "tauri") {
        throw new Error("Git diff requires the Tauri desktop app.");
      }
      return this.invoke("git_diff", { filePath, staged });
    }

    async gitStage(filePath) {
      if (this.mode !== "tauri" || this.demoWorkspaceOpen) {
        throw new Error("Git staging requires a local Git repository in Tauri.");
      }
      return this.invoke("git_stage", { filePath });
    }

    async gitUnstage(filePath) {
      if (this.mode !== "tauri" || this.demoWorkspaceOpen) {
        throw new Error("Git unstaging requires a local Git repository in Tauri.");
      }
      return this.invoke("git_unstage", { filePath });
    }

    async gitCommit(message) {
      if (this.mode !== "tauri" || this.demoWorkspaceOpen) {
        throw new Error("Git commit requires a local Git repository in Tauri.");
      }
      return this.invoke("git_commit", { message });
    }

    async checkDiagnostics(filePath) {
      if (this.mode !== "tauri" || this.demoWorkspaceOpen) return [];
      try {
        return (await this.invoke("check_diagnostics", { filePath })) || [];
      } catch {
        return [];
      }
    }

    async formatDocument(filePath, content) {
      if (this.mode !== "tauri" || this.demoWorkspaceOpen) {
        throw new Error("Format Document runs local formatters in the Tauri desktop app.");
      }
      return this.invoke("format_document", { filePath, content });
    }

    async getRuntimeEnv() {
      const isWinBrowser = /Windows/i.test(navigator.userAgent || "");
      const fallback = {
        os: isWinBrowser ? "windows" : "linux",
        pathSep: isWinBrowser ? "\\" : "/",
        defaultShell: isWinBrowser ? "powershell" : "posix",
        pythonCommand: isWinBrowser ? "python" : "python3",
      };
      if (this.mode !== "tauri") return fallback;
      try {
        const info = await this.invoke("get_runtime_env");
        return { ...fallback, ...(info || {}) };
      } catch {
        return fallback;
      }
    }
  }

  // =========================================================================
  // Cross-Platform Path Helpers (Windows `\` & POSIX `/`)
  // =========================================================================
  function isWindowsPath(p) {
    if (typeof p !== "string") return false;
    return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith("\\\\") || p.includes("\\");
  }

  function isWindowsEnv(samplePath = "") {
    return state.runtimeEnv.os === "windows" || isWindowsPath(samplePath);
  }

  function normalizePathKey(p) {
    if (typeof p !== "string") return "";
    let s = p.replace(/^\\\\\?\\UNC\\/, "\\\\").replace(/^\\\\\?\\/, "");
    const win = isWindowsEnv(s);
    s = s.replace(/\\/g, "/");
    // Strip trailing slashes except root "/" or drive root "C:/"
    while (s.length > 1 && s.endsWith("/") && !(s.length === 3 && s[1] === ":")) {
      s = s.slice(0, -1);
    }
    return win ? s.toLowerCase() : s;
  }

  function pathsEqual(a, b) {
    if (!a || !b) return false;
    return a === b || normalizePathKey(a) === normalizePathKey(b);
  }

  function isPathInside(childPath, parentPath) {
    if (!childPath || !parentPath) return false;
    const childNorm = normalizePathKey(childPath);
    const parentNorm = normalizePathKey(parentPath);
    if (!childNorm || !parentNorm) return false;
    const prefix = parentNorm.endsWith("/") ? parentNorm : `${parentNorm}/`;
    return childNorm.startsWith(prefix);
  }

  function getRelativePathFrom(childPath, parentPath) {
    const childNorm = childPath.replace(/^\\\\\?\\/, "").replace(/\\/g, "/");
    const parentNorm = parentPath.replace(/^\\\\\?\\/, "").replace(/\\/g, "/").replace(/\/+$/, "");
    if (isPathInside(childPath, parentPath)) {
      return childNorm.slice(parentNorm.length).replace(/^\/+/, "");
    }
    return "";
  }

  function toWindowsPath(p) {
    if (typeof p !== "string") return "";
    let cleaned = p.replace(/^\\\\\?\\UNC\\/, "\\\\").replace(/^\\\\\?\\/, "");
    cleaned = cleaned.replace(/\//g, "\\");
    return cleaned;
  }

  function getGitBadge(filePath) {
    if (!filePath) return "";
    return state.gitStatuses[filePath] || state.gitStatusesByNorm[normalizePathKey(filePath)] || "";
  }

  // =========================================================================
  // Application State
  // =========================================================================
  const fsAdapter = new FilesystemAdapter();

  const isWinUA = /Windows/i.test(navigator.userAgent || "");

  const state = {
    settings: loadSettings(),
    runtimeEnv: {
      os: isWinUA ? "windows" : "linux",
      pathSep: isWinUA ? "\\" : "/",
      defaultShell: isWinUA ? "powershell" : "posix",
      pythonCommand: isWinUA ? "python" : "python3",
    },
    terminalShell: isWinUA ? "powershell" : "posix",
    sidebarOpen: window.innerWidth > 768,
    sidebarView: "explorer", // "explorer" | "search" | "git"
    workspace: null,
    expandedDirs: new Set(),
    dirCache: new Map(),
    gitSummary: { isRepo: false, branch: "", staged: [], unstaged: [], fileBadges: {} },
    gitStatuses: {}, // path -> "M" | "U" | "A" | "D"
    gitStatusesByNorm: {}, // normalizePathKey(path) -> "M" | "U" | "A" | "D"
    gitStatusRequestId: 0,
    diagnosticsByFile: new Map(), // filePath -> DiagnosticItem[]
    drawerTab: "terminal", // "terminal" | "problems"
    tabs: [],
    activeTabPath: null,
    primaryTabPath: null,
    secondaryTabPath: null,
    activePane: "primary", // "primary" | "secondary"
    splitOpen: false,
    splitRatio: 0.5,
    editorView: null,
    editorViewSecondary: null,
    pendingClosePath: null,
    autosaveTimers: new Map(),
    restoringSession: false,

    // Sidebar file-management prompt & delete state
    namePrompt: null, // { mode: "new-file"|"new-folder"|"rename", parentDir, targetPath, currentName }
    pendingDeleteEntry: null, // { name, path, isDir }

    // Global Workspace Search state
    searchCaseSensitive: false,
    searchRegex: false,
    searchRequestId: 0,
    searchDebounceTimer: null,
    collapsedSearchGroups: new Set(),

    // Dynamic M3 theme cache & 200Hz drag scheduling
    activeDynamicTheme: null,
    appliedDynamicVarKeys: [],
    wheelDrawn: false,
    themeReconfigTimer: null,

    // Terminal state
    terminalOpen: false,
    terminalHeight: 250,
    terminalInstance: null,
    terminalFitAddon: null,
    terminalPtyActive: false,
    terminalListenersBound: false,
    terminalMockLine: "",

    // Command Palette / File Finder state
    paletteMode: "files", // "files" | "commands"
    paletteFiles: [],
    paletteItems: [],
    paletteSelectedIdx: 0,
  };

  // =========================================================================
  // DOM References
  // =========================================================================
  const dom = {
    shell: document.getElementById("app"),
    metaColorScheme: document.getElementById("meta-color-scheme"),
    navRail: document.getElementById("nav-rail"),
    railExplorer: document.getElementById("rail-explorer"),
    railSearch: document.getElementById("rail-search"),
    railGit: document.getElementById("rail-git"),
    railGitBadge: document.getElementById("rail-git-badge"),
    sidebar: document.getElementById("sidebar"),
    sidebarResizer: document.getElementById("sidebar-resizer"),
    sidebarScrim: document.getElementById("sidebar-scrim"),
    btnWorkspaceSwitcher: document.getElementById("btn-workspace-switcher"),
    explorerHeaderActions: document.getElementById("explorer-header-actions"),
    workspaceName: document.getElementById("workspace-name"),
    sidebarExplorerView: document.getElementById("sidebar-explorer-view"),
    sidebarSearchView: document.getElementById("sidebar-search-view"),
    sidebarGitView: document.getElementById("sidebar-git-view"),
    treeScroll: document.getElementById("tree-scroll"),
    fileTree: document.getElementById("file-tree"),
    treeEmpty: document.getElementById("tree-empty"),

    // Source Control (Git) controls
    gitRepoBody: document.getElementById("git-repo-body"),
    gitEmptyState: document.getElementById("git-empty-state"),
    gitBranchName: document.getElementById("git-branch-name"),
    btnGitRefresh: document.getElementById("btn-git-refresh"),
    formGitCommit: document.getElementById("form-git-commit"),
    inputGitCommit: document.getElementById("input-git-commit"),
    btnGitCommit: document.getElementById("btn-git-commit"),
    gitStagedSection: document.getElementById("git-staged-section"),
    gitStagedCount: document.getElementById("git-staged-count"),
    gitStagedList: document.getElementById("git-staged-list"),
    gitChangesSection: document.getElementById("git-changes-section"),
    gitChangesCount: document.getElementById("git-changes-count"),
    gitChangesList: document.getElementById("git-changes-list"),
    gitCleanState: document.getElementById("git-clean-state"),

    btnToggleSidebar: document.getElementById("btn-toggle-sidebar"),
    btnToggleSplit: document.getElementById("btn-toggle-split"),
    btnCloseSplit: document.getElementById("btn-close-split"),
    btnOpenFolder: document.getElementById("btn-open-folder"),
    btnOpenSettings: document.getElementById("btn-open-settings"),
    btnWelcomeOpen: document.getElementById("btn-welcome-open"),
    btnWelcomeDemo: document.getElementById("btn-welcome-demo"),
    btnLoadDemoSidebar: document.getElementById("btn-load-demo-sidebar"),
    btnNewFile: document.getElementById("btn-new-file"),
    btnNewFolder: document.getElementById("btn-new-folder"),
    btnRefreshTree: document.getElementById("btn-refresh-tree"),
    btnRun: document.getElementById("btn-run"),
    btnSave: document.getElementById("btn-save"),
    btnSaveLabel: document.getElementById("btn-save-label"),
    btnDismissError: document.getElementById("btn-dismiss-error"),

    // Global Search controls
    inputGlobalSearch: document.getElementById("input-global-search"),
    btnSearchCase: document.getElementById("btn-search-case"),
    btnSearchRegex: document.getElementById("btn-search-regex"),
    searchSummary: document.getElementById("search-summary"),
    searchResults: document.getElementById("search-results"),

    tabList: document.getElementById("tab-list"),
    tabIndicator: document.getElementById("tab-indicator"),
    tabsPlaceholder: document.getElementById("tabs-placeholder"),

    editorStage: document.querySelector(".editor-stage"),
    editorViewport: document.getElementById("editor-viewport"),
    panePrimary: document.getElementById("pane-primary"),
    panePrimaryHeader: document.getElementById("pane-primary-header"),
    panePrimaryTitle: document.getElementById("pane-primary-title"),
    panePrimaryDirty: document.getElementById("pane-primary-dirty"),
    breadcrumbsPrimary: document.getElementById("breadcrumbs-primary"),
    paneSecondary: document.getElementById("pane-secondary"),
    paneSecondaryHeader: document.getElementById("pane-secondary-header"),
    paneSecondaryTitle: document.getElementById("pane-secondary-title"),
    paneSecondaryDirty: document.getElementById("pane-secondary-dirty"),
    breadcrumbsSecondary: document.getElementById("breadcrumbs-secondary"),
    splitResizer: document.getElementById("split-resizer"),
    editorHost: document.getElementById("editor-host"),
    editorHostSecondary: document.getElementById("editor-host-secondary"),
    secondaryEmpty: document.getElementById("secondary-empty"),
    secondaryTabPicker: document.getElementById("secondary-tab-picker"),
    diffPane: document.getElementById("diff-pane"),
    diffTitle: document.getElementById("diff-title"),
    diffBadge: document.getElementById("diff-badge"),
    diffStats: document.getElementById("diff-stats"),
    btnDiffOpenFile: document.getElementById("btn-diff-open-file"),
    diffLines: document.getElementById("diff-lines"),
    settingsPane: document.getElementById("settings-pane"),
    editorEmpty: document.getElementById("editor-empty"),
    editorError: document.getElementById("editor-error"),
    editorErrorMsg: document.getElementById("editor-error-msg"),

    // Bottom Drawer: Terminal + Problems
    btnDrawerTabTerminal: document.getElementById("btn-drawer-tab-terminal"),
    btnDrawerTabProblems: document.getElementById("btn-drawer-tab-problems"),
    problemsBadge: document.getElementById("problems-badge"),
    problemsMount: document.getElementById("problems-mount"),
    btnToggleProblems: document.getElementById("btn-toggle-problems"),
    statusProblemsLabel: document.getElementById("status-problems-label"),

    // Context menu & file management dialogs
    contextMenu: document.getElementById("context-menu"),
    dialogDelete: document.getElementById("dialog-delete"),
    deleteTitle: document.getElementById("delete-title"),
    deleteDesc: document.getElementById("delete-desc"),
    btnDeleteCancel: document.getElementById("btn-delete-cancel"),
    btnDeleteConfirm: document.getElementById("btn-delete-confirm"),
    newFileTitle: document.getElementById("newfile-title"),
    newFileFieldLabel: document.getElementById("newfile-field-label"),
    btnNewFileSubmit: document.getElementById("btn-newfile-submit"),

    // Terminal drawer
    terminalDrawer: document.getElementById("terminal-drawer"),
    terminalResizeHandle: document.getElementById("terminal-resize-handle"),
    terminalCwd: document.getElementById("terminal-cwd"),
    terminalMount: document.getElementById("terminal-mount"),
    btnToggleTerminal: document.getElementById("btn-toggle-terminal"),
    btnTerminalClear: document.getElementById("btn-terminal-clear"),
    btnTerminalRestart: document.getElementById("btn-terminal-restart"),
    btnTerminalClose: document.getElementById("btn-terminal-close"),

    // Command Palette modal
    dialogPalette: document.getElementById("dialog-palette"),
    btnPaletteMode: document.getElementById("btn-palette-mode"),
    inputPalette: document.getElementById("input-palette"),
    paletteResults: document.getElementById("palette-results"),

    // Settings controls
    btnModeDark: document.getElementById("btn-mode-dark"),
    btnModeLight: document.getElementById("btn-mode-light"),
    paletteGrid: document.getElementById("palette-grid"),
    customThemesSection: document.getElementById("custom-themes-section"),
    customPaletteGrid: document.getElementById("custom-palette-grid"),
    colorWheelStage: document.getElementById("color-wheel-stage"),
    colorWheelCanvas: document.getElementById("color-wheel"),
    colorWheelThumb: document.getElementById("color-wheel-thumb"),
    liveColorDot: document.getElementById("live-color-dot"),
    inputThemeHex: document.getElementById("input-theme-hex"),
    accentPresets: document.getElementById("accent-presets"),
    formSaveTheme: document.getElementById("form-save-theme"),
    inputThemeName: document.getElementById("input-theme-name"),
    switchAutosave: document.getElementById("switch-autosave"),
    autosaveDelayPanel: document.getElementById("autosave-delay-panel"),
    autosaveDelayGroup: document.getElementById("autosave-delay-group"),

    // Status bar
    statusPath: document.getElementById("status-path"),
    statusAutosave: document.getElementById("status-autosave"),
    statusDirty: document.getElementById("status-dirty"),
    statusCursor: document.getElementById("status-cursor"),
    statusLang: document.getElementById("status-lang"),
    statusEncoding: document.getElementById("status-encoding"),

    // Dialogs
    dialogUnsaved: document.getElementById("dialog-unsaved"),
    unsavedDesc: document.getElementById("unsaved-desc"),
    btnUnsavedDiscard: document.getElementById("btn-unsaved-discard"),
    btnUnsavedCancel: document.getElementById("btn-unsaved-cancel"),
    btnUnsavedSave: document.getElementById("btn-unsaved-save"),

    dialogNewFile: document.getElementById("dialog-new-file"),
    formNewFile: document.getElementById("form-new-file"),
    newFileParentHint: document.getElementById("newfile-parent-hint"),
    inputNewFile: document.getElementById("input-new-file"),
    newFileError: document.getElementById("newfile-error"),
    btnNewFileCancel: document.getElementById("btn-newfile-cancel"),

    snackbarRegion: document.getElementById("snackbar-region"),
  };

  // =========================================================================
  // SVG Icons
  // =========================================================================
  const ICONS = {
    chevron: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>`,
    folder: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`,
    folderOpen: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v1H2V6z"/><path d="M2 9h20l-2 10a2 2 0 0 1-2 1.6H6a2 2 0 0 1-2-1.6L2 9z"/></svg>`,
    file: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`,
    diff: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18"/><path d="M5 8h4"/><path d="M7 6v4"/><path d="M15 16h4"/></svg>`,
    plus: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
    minus: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
    gear: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
    command: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>`,
    check: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`,
    trash: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>`,
    close: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
  };

  function getFileIconHtml(filename = "") {
    const ext = getFileExtension(filename);
    switch (ext) {
      case "cpp":
      case "cc":
      case "cxx":
      case "hpp":
      case "hh":
      case "hxx":
      case "c":
      case "h":
        return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" class="ftype-cpp" aria-hidden="true"><path d="M14 7.5a5 5 0 1 0 0 9"/><line x1="17" y1="10" x2="17" y2="14"/><line x1="15" y1="12" x2="19" y2="12"/><line x1="21" y1="10" x2="21" y2="14"/><line x1="19" y1="12" x2="23" y2="12"/></svg>`;
      case "py":
      case "pyw":
        return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="ftype-py" aria-hidden="true"><path d="M12 3h4a3 3 0 0 1 3 3v4a2 2 0 0 1-2 2H7a2 2 0 0 0-2 2v4a3 3 0 0 0 3 3h4"/><circle cx="14.5" cy="6.5" r="0.8" fill="currentColor"/><circle cx="9.5" cy="17.5" r="0.8" fill="currentColor"/></svg>`;
      case "html":
      case "htm":
      case "svg":
        return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" class="ftype-html" aria-hidden="true"><polyline points="7 8 3 12 7 16"/><polyline points="17 8 21 12 17 16"/><line x1="14" y1="5" x2="10" y2="19"/></svg>`;
      case "css":
      case "scss":
        return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" class="ftype-css" aria-hidden="true"><line x1="9" y1="4" x2="7" y2="20"/><line x1="17" y1="4" x2="15" y2="20"/><line x1="4" y1="9" x2="20" y2="9"/><line x1="3" y1="15" x2="19" y2="15"/></svg>`;
      case "js":
      case "mjs":
      case "cjs":
      case "jsx":
        return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="ftype-js" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M10 9v6a2 2 0 0 1-2 2"/><path d="M14 15.5c.6.8 1.6 1 2.4.5.9-.5.9-1.7 0-2.2l-1.4-.7c-.9-.4-.9-1.6 0-2.1.8-.5 1.8-.3 2.3.4"/></svg>`;
      case "ts":
      case "mts":
      case "cts":
      case "tsx":
        return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="ftype-ts" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><line x1="7.5" y1="9.5" x2="13.5" y2="9.5"/><line x1="10.5" y1="9.5" x2="10.5" y2="16.5"/><path d="M15 15.6c.5.7 1.4.9 2.1.4.7-.4.7-1.4 0-1.9l-1-.5c-.7-.4-.7-1.4 0-1.8.6-.4 1.5-.3 2 .3"/></svg>`;
      case "json":
      case "jsonc":
        return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" class="ftype-json" aria-hidden="true"><path d="M8 4a2 2 0 0 0-2 2v4a2 2 0 0 1-2 2 2 2 0 0 1 2 2v4a2 2 0 0 0 2 2"/><path d="M16 4a2 2 0 0 1 2 2v4a2 2 0 0 0 2 2 2 2 0 0 0-2 2v4a2 2 0 0 1-2 2"/></svg>`;
      case "md":
      case "markdown":
        return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="ftype-md" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 15V9l2.5 3L12 9v6"/><path d="M16 9v6"/><polyline points="14 13 16 15 18 13"/></svg>`;
      case "rs":
        return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="ftype-rs" aria-hidden="true"><circle cx="12" cy="12" r="5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/></svg>`;
      case "sh":
      case "bash":
      case "zsh":
        return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" class="ftype-sh" aria-hidden="true"><polyline points="5 17 11 11 5 5"/><line x1="13" y1="17" x2="20" y2="17"/></svg>`;
      default:
        return ICONS.file;
    }
  }

  // =========================================================================
  // Snackbar Feedback (supports non-stacking replacement)
  // =========================================================================
  function showSnackbar(message, { isError = false, duration = 2600, replace = false } = {}) {
    if (replace) {
      dom.snackbarRegion.innerHTML = "";
    } else {
      // Avoid stacking identical notices back-to-back
      const existing = dom.snackbarRegion.querySelectorAll(".snackbar");
      existing.forEach((node) => {
        if (node.textContent === message) node.remove();
      });
    }

    const el = document.createElement("div");
    el.className = `snackbar${isError ? " is-error" : ""}`;
    el.textContent = message;
    dom.snackbarRegion.appendChild(el);

    window.setTimeout(() => {
      if (!el.isConnected) return;
      el.classList.add("is-leaving");
      window.setTimeout(() => el.remove(), 180);
    }, duration);
  }

  // =========================================================================
  // Theme & Settings Application (CSS + CodeMirror + xterm.js + localStorage)
  // =========================================================================
  function formatDelayLabel(ms) {
    return ms < 1000 ? `${ms}ms` : `${ms / 1000}s`;
  }

  function getComputedCssVar(name, fallback) {
    const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return val || fallback;
  }

  function buildXtermTheme() {
    if (state.activeDynamicTheme && state.activeDynamicTheme.terminal) {
      return state.activeDynamicTheme.terminal;
    }

    const isLight = state.settings.mode === "light";
    const bg = getComputedCssVar("--md-sys-color-surface-container", isLight ? "#E9EEF8" : "#1C212C");
    const fg = getComputedCssVar("--md-sys-color-on-surface", isLight ? "#181C24" : "#E3E7F0");
    const primary = getComputedCssVar("--md-sys-color-primary", isLight ? "#1B57B5" : "#A8C7FA");
    const selection = getComputedCssVar("--md-sys-color-secondary-container", isLight ? "#D5E1F8" : "#2D3B56");
    const muted = getComputedCssVar("--md-sys-color-on-surface-muted", isLight ? "#5E6778" : "#8B95A8");

    if (isLight) {
      return {
        background: bg,
        foreground: fg,
        cursor: primary,
        cursorAccent: bg,
        selectionBackground: selection,
        black: "#1D222B",
        red: "#B3261E",
        green: "#1E6F3A",
        yellow: "#9A5B08",
        blue: primary,
        magenta: "#7D4585",
        cyan: "#0B6E68",
        white: "#E2E6F0",
        brightBlack: muted,
        brightRed: "#C93B32",
        brightGreen: "#2B854A",
        brightYellow: "#B06D12",
        brightBlue: "#2E6AD0",
        brightMagenta: "#95589E",
        brightCyan: "#148780",
        brightWhite: "#FFFFFF",
      };
    }

    return {
      background: bg,
      foreground: fg,
      cursor: primary,
      cursorAccent: bg,
      selectionBackground: selection,
      black: "#11141B",
      red: "#F2B8B5",
      green: "#A6E3A1",
      yellow: "#F6C177",
      blue: primary,
      magenta: "#D0BCFF",
      cyan: "#94E2D5",
      white: "#E3E7F0",
      brightBlack: muted,
      brightRed: "#F7C9C6",
      brightGreen: "#BFEBB9",
      brightYellow: "#FAD299",
      brightBlue: "#C4DAFD",
      brightMagenta: "#E3D6FF",
      brightCyan: "#B2ECE3",
      brightWhite: "#FFFFFF",
    };
  }

  function applyTerminalTheme() {
    if (!state.terminalInstance) return;
    state.terminalInstance.options.theme = buildXtermTheme();
  }

  function clearDynamicCssVars() {
    for (const key of state.appliedDynamicVarKeys) {
      document.documentElement.style.removeProperty(key);
    }
    state.appliedDynamicVarKeys = [];
    try {
      localStorage.removeItem(DYNAMIC_VARS_STORAGE_KEY);
    } catch {}
  }

  function applyDynamicCssVars(cssVars, { skipStorage = false } = {}) {
    const rootStyle = document.documentElement.style;
    const keys = Object.keys(cssVars);
    for (const key of keys) {
      rootStyle.setProperty(key, cssVars[key]);
    }
    state.appliedDynamicVarKeys = keys;
    if (!skipStorage) {
      try {
        localStorage.setItem(DYNAMIC_VARS_STORAGE_KEY, JSON.stringify(cssVars));
      } catch {}
    }
  }

  function getActiveThemeLabel() {
    const { palette, seedHex, customThemes } = state.settings;
    const builtIn = PALETTE_CATALOG.find((p) => p.id === palette);
    if (builtIn) return builtIn.name;
    const custom = customThemes.find((t) => t.id === palette);
    if (custom) return custom.name;
    return `Custom (${seedHex})`;
  }

  function syncEditorAndTerminalTheme() {
    const { mode, palette } = state.settings;
    const isBuiltIn = VALID_PALETTES.includes(palette);
    const customSyntax = state.activeDynamicTheme ? state.activeDynamicTheme.syntax : null;
    const effects = getThemeReconfigureEffects(mode, isBuiltIn ? palette : "cobalt", customSyntax);

    if (state.editorView) {
      state.editorView.dispatch({ effects });
      const primaryTab = state.tabs.find((t) => t.path === state.primaryTabPath);
      if (primaryTab && primaryTab.type === "file") {
        primaryTab.editorState = state.editorView.state;
      }
    }
    if (state.editorViewSecondary) {
      state.editorViewSecondary.dispatch({ effects });
      const secondaryTab = state.tabs.find((t) => t.path === state.secondaryTabPath);
      if (secondaryTab && secondaryTab.type === "file") {
        secondaryTab.secondaryEditorState = state.editorViewSecondary.state;
      }
    }
    for (const tab of state.tabs) {
      if (tab.type === "file") {
        if (tab.path !== state.primaryTabPath && tab.editorState) {
          tab.editorState = tab.editorState.update({ effects }).state;
        }
        if (tab.path !== state.secondaryTabPath && tab.secondaryEditorState) {
          tab.secondaryEditorState = tab.secondaryEditorState.update({ effects }).state;
        }
      }
    }

    applyTerminalTheme();
  }

  function applyTheme({ deferHeavy = false, skipStorage = false } = {}) {
    const { mode, palette, seedHex, customThemes } = state.settings;
    document.documentElement.dataset.mode = mode;
    if (dom.metaColorScheme) {
      dom.metaColorScheme.content = mode;
    }

    const isBuiltIn = VALID_PALETTES.includes(palette);
    if (isBuiltIn || !M3Theme) {
      state.activeDynamicTheme = null;
      clearDynamicCssVars();
      document.documentElement.dataset.palette = isBuiltIn ? palette : "cobalt";
    } else {
      const savedCustom = customThemes.find((t) => t.id === palette);
      const effectiveSeed = savedCustom ? savedCustom.seedHex : seedHex;
      const generated = M3Theme.generateM3Theme(effectiveSeed, mode);
      state.activeDynamicTheme = generated;
      document.documentElement.dataset.palette = "custom";
      applyDynamicCssVars(generated.cssVars, { skipStorage });
    }

    if (state.themeReconfigTimer !== null) {
      window.clearTimeout(state.themeReconfigTimer);
      state.themeReconfigTimer = null;
    }

    if (deferHeavy) {
      // Debounce heavier CodeMirror 6 + xterm.js theme reconfiguration during 200Hz wheel drag
      state.themeReconfigTimer = window.setTimeout(() => {
        state.themeReconfigTimer = null;
        syncEditorAndTerminalTheme();
      }, 100);
    } else {
      syncEditorAndTerminalTheme();
    }
  }

  // =========================================================================
  // Interactive Circular Color Wheel (HSV Hue + Saturation)
  // =========================================================================
  function hsvToHex(h, s, v = 0.92) {
    const c = v * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = v - c;
    let r = 0, g = 0, b = 0;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];

    const toByte = (n) => Math.round((n + m) * 255).toString(16).padStart(2, "0");
    return `#${toByte(r)}${toByte(g)}${toByte(b)}`.toUpperCase();
  }

  function hexToHsv(hex) {
    const clean = sanitizeHexColor(hex).slice(1);
    const r = parseInt(clean.slice(0, 2), 16) / 255;
    const g = parseInt(clean.slice(2, 4), 16) / 255;
    const b = parseInt(clean.slice(4, 6), 16) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === r) h = 60 * (((g - b) / d) % 6);
      else if (max === g) h = 60 * ((b - r) / d + 2);
      else h = 60 * ((r - g) / d + 4);
    }
    if (h < 0) h += 360;
    const s = max === 0 ? 0 : d / max;
    return { h, s, v: max };
  }

  function drawColorWheel() {
    if (state.wheelDrawn || !dom.colorWheelCanvas) return;
    const canvas = dom.colorWheelCanvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const size = 184;
    const pixelSize = Math.round(size * dpr);
    canvas.width = pixelSize;
    canvas.height = pixelSize;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const half = pixelSize / 2;
    const radius = half - 0.5;
    const edgeFeather = Math.max(1.25, dpr);
    const img = ctx.createImageData(pixelSize, pixelSize);
    const data = img.data;

    for (let y = 0; y < pixelSize; y++) {
      const dy = y + 0.5 - half;
      for (let x = 0; x < pixelSize; x++) {
        const dx = x + 0.5 - half;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const idx = (y * pixelSize + x) * 4;
        if (dist > radius + 0.5) {
          data[idx + 3] = 0;
          continue;
        }
        let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (deg < 0) deg += 360;
        const sat = Math.min(1, dist / radius);
        const val = 0.94;
        const c = val * sat;
        const xm = c * (1 - Math.abs(((deg / 60) % 2) - 1));
        const m = val - c;
        let r = 0, g = 0, b = 0;
        if (deg < 60) [r, g, b] = [c, xm, 0];
        else if (deg < 120) [r, g, b] = [xm, c, 0];
        else if (deg < 180) [r, g, b] = [0, c, xm];
        else if (deg < 240) [r, g, b] = [0, xm, c];
        else if (deg < 300) [r, g, b] = [xm, 0, c];
        else [r, g, b] = [c, 0, xm];

        const edge = radius - dist;
        const alpha = edge < edgeFeather ? Math.max(0, Math.min(1, (edge + 0.5) / edgeFeather)) : 1;
        data[idx] = Math.round((r + m) * 255);
        data[idx + 1] = Math.round((g + m) * 255);
        data[idx + 2] = Math.round((b + m) * 255);
        data[idx + 3] = Math.round(alpha * 255);
      }
    }

    ctx.putImageData(img, 0, 0);
    state.wheelDrawn = true;
  }

  function syncColorWheelVisuals(hex) {
    const clean = sanitizeHexColor(hex);
    const { h, s } = hexToHsv(clean);
    const maxR = 80; // Keep 24px thumb neatly inside 92px radius
    const rad = (h * Math.PI) / 180;
    const tx = Math.cos(rad) * s * maxR;
    const ty = Math.sin(rad) * s * maxR;

    dom.colorWheelThumb.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`;
    dom.colorWheelThumb.style.backgroundColor = clean;
    dom.liveColorDot.style.backgroundColor = clean;
    dom.colorWheelStage.setAttribute("aria-valuetext", clean);
    if (document.activeElement !== dom.inputThemeHex) {
      dom.inputThemeHex.value = clean;
    }

    const presetBtns = dom.accentPresets.querySelectorAll(".accent-preset-dot");
    presetBtns.forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.presetHex === clean));
    });
  }

  function previewLiveSeedColor(hex, { persist = true, dragging = false } = {}) {
    const clean = sanitizeHexColor(hex);
    const wasAlreadyLive = state.settings.palette === LIVE_CUSTOM_THEME_ID;
    state.settings.seedHex = clean;
    state.settings.palette = LIVE_CUSTOM_THEME_ID;
    syncColorWheelVisuals(clean);
    applyTheme({ deferHeavy: dragging, skipStorage: dragging });

    if (!wasAlreadyLive) {
      dom.paletteGrid.querySelectorAll(".palette-card").forEach((el) => {
        el.setAttribute("aria-checked", "false");
      });
      dom.customPaletteGrid.querySelectorAll(".palette-card").forEach((el) => {
        el.setAttribute("aria-checked", "false");
      });
    }

    if (!dragging) {
      updateSaveAndStatusUI();
    } else if (getActiveTab()?.type === "settings") {
      dom.statusLang.textContent = `Custom (${clean}) · ${state.settings.mode === "dark" ? "Dark" : "Light"}`;
    }

    if (persist) {
      persistSettings(state.settings);
    }
  }

  function setupColorWheel() {
    if (!dom.colorWheelStage) return;

    // Render quick accent preset dots once
    dom.accentPresets.innerHTML = "";
    for (const preset of ACCENT_PRESETS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "accent-preset-dot";
      btn.style.backgroundColor = preset.hex;
      btn.title = `${preset.name} (${preset.hex})`;
      btn.setAttribute("aria-label", `Preview ${preset.name} seed color`);
      btn.setAttribute("aria-pressed", "false");
      btn.dataset.presetHex = preset.hex;
      btn.addEventListener("click", () => {
        previewLiveSeedColor(preset.hex, { persist: true, dragging: false });
      });
      dom.accentPresets.appendChild(btn);
    }

    const computeHexFromPointer = (clientX, clientY, rect) => {
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = clientX - cx;
      const dy = clientY - cy;
      const radius = rect.width / 2;
      const dist = Math.min(radius, Math.sqrt(dx * dx + dy * dy));
      let hue = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (hue < 0) hue += 360;
      const sat = Math.max(0.08, Math.min(1, dist / radius));
      return hsvToHex(hue, sat, 0.94);
    };

    let dragging = false;
    let cachedRect = null;
    let pendingCoords = null;
    let wheelRafId = null;

    const flushWheelFrame = () => {
      wheelRafId = null;
      if (!pendingCoords || !cachedRect) return;
      const { clientX, clientY } = pendingCoords;
      pendingCoords = null;
      const hex = computeHexFromPointer(clientX, clientY, cachedRect);
      previewLiveSeedColor(hex, { persist: false, dragging: true });
    };

    const scheduleWheelFrame = (clientX, clientY) => {
      pendingCoords = { clientX, clientY };
      if (wheelRafId === null) {
        wheelRafId = requestAnimationFrame(flushWheelFrame);
      }
    };

    dom.colorWheelStage.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      dragging = true;
      cachedRect = dom.colorWheelStage.getBoundingClientRect();
      dom.colorWheelStage.classList.add("is-dragging");
      dom.colorWheelStage.setPointerCapture(e.pointerId);
      scheduleWheelFrame(e.clientX, e.clientY);
    });

    dom.colorWheelStage.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      scheduleWheelFrame(e.clientX, e.clientY);
    });

    const finishDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      dom.colorWheelStage.classList.remove("is-dragging");
      if (wheelRafId !== null) {
        cancelAnimationFrame(wheelRafId);
        wheelRafId = null;
      }
      const rect = cachedRect || dom.colorWheelStage.getBoundingClientRect();
      const hex = computeHexFromPointer(e.clientX, e.clientY, rect);
      pendingCoords = null;
      cachedRect = null;
      // Flush full CSS + CodeMirror + xterm + localStorage cleanly on release
      previewLiveSeedColor(hex, { persist: true, dragging: false });
    };

    dom.colorWheelStage.addEventListener("pointerup", finishDrag);
    dom.colorWheelStage.addEventListener("pointercancel", finishDrag);

    // Keyboard accessibility for the color wheel (ArrowLeft/Right = hue, Up/Down = saturation)
    dom.colorWheelStage.addEventListener("keydown", (e) => {
      const { h, s } = hexToHsv(state.settings.seedHex);
      if (e.key === "ArrowRight") {
        e.preventDefault();
        previewLiveSeedColor(hsvToHex((h + 10) % 360, Math.max(s, 0.45), 0.94));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        previewLiveSeedColor(hsvToHex((h + 350) % 360, Math.max(s, 0.45), 0.94));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        previewLiveSeedColor(hsvToHex(h, Math.min(1, s + 0.08), 0.94));
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        previewLiveSeedColor(hsvToHex(h, Math.max(0.1, s - 0.08), 0.94));
      }
    });

    dom.inputThemeHex.addEventListener("input", () => {
      const raw = dom.inputThemeHex.value.trim();
      const cleaned = raw.replace(/^#/, "");
      if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
        previewLiveSeedColor(`#${cleaned}`, { persist: true, dragging: false });
      }
    });

    dom.inputThemeHex.addEventListener("blur", () => {
      dom.inputThemeHex.value = state.settings.seedHex;
    });

    dom.formSaveTheme.addEventListener("submit", (e) => {
      e.preventDefault();
      const seedHex = sanitizeHexColor(dom.inputThemeHex.value, state.settings.seedHex).toUpperCase();
      const typedName = dom.inputThemeName.value.trim().replace(/\s+/g, " ");
      const normalizedName = typedName || `Theme ${seedHex}`;
      const lowerName = normalizedName.toLowerCase();

      // 1. Check built-in presets for same hex seed or same name
      const matchingBuiltIn = PALETTE_CATALOG.find(
        (p) =>
          p.seedHex.toUpperCase() === seedHex ||
          (typedName && p.name.toLowerCase() === lowerName)
      );
      if (matchingBuiltIn) {
        dom.inputThemeName.value = "";
        updateSettings({
          palette: matchingBuiltIn.id,
          seedHex: matchingBuiltIn.seedHex,
        });
        showSnackbar(`Theme already saved (${matchingBuiltIn.name})`, { replace: true });
        return;
      }

      // 2. Check existing saved custom themes for duplicate hex seed or duplicate name
      const existingIdx = state.settings.customThemes.findIndex(
        (t) =>
          t.seedHex.toUpperCase() === seedHex ||
          t.name.toLowerCase() === lowerName
      );
      if (existingIdx !== -1) {
        const existing = state.settings.customThemes[existingIdx];
        const nextName = typedName ? normalizedName : existing.name;
        const changed =
          existing.name !== nextName || existing.seedHex.toUpperCase() !== seedHex;

        const nextCustomThemes = state.settings.customThemes.map((t, idx) =>
          idx === existingIdx ? { ...t, name: nextName, seedHex } : t
        );
        dom.inputThemeName.value = "";
        updateSettings({
          customThemes: nextCustomThemes,
          palette: existing.id,
          seedHex,
        });
        showSnackbar(
          changed ? `Updated saved theme "${nextName}"` : "Theme already saved",
          { replace: true }
        );
        return;
      }

      // 3. Save brand-new custom theme
      const id = `custom-${Date.now().toString(36)}`;
      const nextCustomThemes = [
        ...state.settings.customThemes,
        { id, name: normalizedName, seedHex },
      ];
      dom.inputThemeName.value = "";
      updateSettings({
        customThemes: nextCustomThemes,
        palette: id,
        seedHex,
      });
      showSnackbar(`Saved custom theme "${normalizedName}"`, { replace: true });
    });
  }

  function deleteCustomTheme(themeId) {
    const target = state.settings.customThemes.find((t) => t.id === themeId);
    if (!target) return;
    const nextCustomThemes = state.settings.customThemes.filter((t) => t.id !== themeId);
    const patch = { customThemes: nextCustomThemes };
    if (state.settings.palette === themeId) {
      patch.palette = "cobalt";
    }
    updateSettings(patch);
    showSnackbar(`Deleted theme "${target.name}"`);
  }

  function renderSettingsUI() {
    const { mode, palette, seedHex, customThemes, autosave, autosaveDelay } = state.settings;

    dom.btnModeDark.setAttribute("aria-pressed", String(mode === "dark"));
    dom.btnModeLight.setAttribute("aria-pressed", String(mode === "light"));

    dom.paletteGrid.innerHTML = "";
    const fragment = document.createDocumentFragment();
    for (const item of PALETTE_CATALOG) {
      const selected = item.id === palette;
      const swatch = item.swatches[mode] || item.swatches.dark;

      const card = document.createElement("button");
      card.type = "button";
      card.className = "palette-card";
      card.setAttribute("role", "radio");
      card.setAttribute("aria-checked", String(selected));
      card.dataset.paletteOption = item.id;

      card.innerHTML = `
        <span class="palette-swatch" style="background-color: ${swatch.bg}" aria-hidden="true">
          <span class="palette-swatch-chip is-wide" style="background-color: ${swatch.primary}"></span>
          <span class="palette-swatch-chip" style="background-color: ${swatch.secondary}"></span>
          <span class="palette-swatch-chip" style="background-color: ${swatch.tertiary}"></span>
        </span>
        <span class="palette-meta">
          <span class="palette-name"></span>
          <span class="palette-desc"></span>
        </span>
        <span class="palette-check" aria-hidden="true">${ICONS.check}</span>
      `;
      card.querySelector(".palette-name").textContent = item.name;
      card.querySelector(".palette-desc").textContent = item.desc;

      card.addEventListener("click", () => {
        updateSettings({ palette: item.id });
      });

      fragment.appendChild(card);
    }
    dom.paletteGrid.appendChild(fragment);

    // Render Saved Custom Themes
    dom.customPaletteGrid.innerHTML = "";
    dom.customThemesSection.hidden = customThemes.length === 0;
    if (customThemes.length > 0) {
      const customFrag = document.createDocumentFragment();
      for (const theme of customThemes) {
        const selected = theme.id === palette;
        const preview = M3Theme
          ? M3Theme.generateM3Theme(theme.seedHex, mode).swatch
          : { bg: "#1C212C", primary: theme.seedHex, secondary: "#2D3B56", tertiary: theme.seedHex };

        const card = document.createElement("div");
        card.className = "palette-card";
        card.setAttribute("role", "radio");
        card.setAttribute("tabindex", "0");
        card.setAttribute("aria-checked", String(selected));
        card.dataset.paletteOption = theme.id;

        card.innerHTML = `
          <span class="palette-swatch" style="background-color: ${preview.bg}" aria-hidden="true">
            <span class="palette-swatch-chip is-wide" style="background-color: ${preview.primary}"></span>
            <span class="palette-swatch-chip" style="background-color: ${preview.secondary}"></span>
            <span class="palette-swatch-chip" style="background-color: ${preview.tertiary}"></span>
          </span>
          <span class="palette-meta">
            <span class="palette-name"></span>
            <span class="palette-desc"></span>
          </span>
          <span class="palette-card-actions">
            <span class="palette-check" aria-hidden="true">${ICONS.check}</span>
            <button type="button" class="palette-delete-btn" aria-label="Delete ${escapeHtml(theme.name)}" title="Delete theme">
              ${ICONS.trash}
            </button>
          </span>
        `;
        card.querySelector(".palette-name").textContent = theme.name;
        card.querySelector(".palette-desc").textContent = theme.seedHex;

        const selectThis = () => {
          updateSettings({ palette: theme.id, seedHex: theme.seedHex });
        };

        card.addEventListener("click", selectThis);
        card.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            selectThis();
          }
        });

        card.querySelector(".palette-delete-btn").addEventListener("click", (e) => {
          e.stopPropagation();
          deleteCustomTheme(theme.id);
        });

        customFrag.appendChild(card);
      }
      dom.customPaletteGrid.appendChild(customFrag);
    }

    drawColorWheel();
    syncColorWheelVisuals(seedHex);

    dom.switchAutosave.setAttribute("aria-checked", String(autosave));
    dom.autosaveDelayPanel.dataset.enabled = String(autosave);

    const delayButtons = dom.autosaveDelayGroup.querySelectorAll("[data-delay-option]");
    delayButtons.forEach((btn) => {
      const val = Number(btn.dataset.delayOption);
      btn.setAttribute("aria-checked", String(val === autosaveDelay));
      btn.disabled = !autosave;
    });

    if (autosave) {
      dom.statusAutosave.hidden = false;
      dom.statusAutosave.textContent = `Autosave ${formatDelayLabel(autosaveDelay)}`;
    } else {
      dom.statusAutosave.hidden = true;
    }
  }

  function updateSettings(patch) {
    const prevAutosave = state.settings.autosave;
    state.settings = { ...state.settings, ...patch };
    persistSettings(state.settings);
    applyTheme();
    renderSettingsUI();
    updateSaveAndStatusUI();

    if (!prevAutosave && state.settings.autosave) {
      for (const tab of state.tabs) {
        if (tab.type === "file" && tab.dirty) {
          scheduleAutosave(tab);
        }
      }
    } else if (prevAutosave && !state.settings.autosave) {
      clearAllAutosaveTimers();
    }
  }

  // =========================================================================
  // Integrated Terminal Drawer (xterm.js + Rust portable-pty)
  // =========================================================================
  function ensureTerminalCreated() {
    if (state.terminalInstance || !Terminal || !FitAddon) return;

    const term = new Terminal({
      fontFamily: getComputedCssVar("--md-sys-typescale-code-font", "monospace"),
      fontSize: 13,
      lineHeight: 1.45,
      cursorBlink: true,
      cursorStyle: "bar",
      allowTransparency: false,
      scrollback: 3000,
      theme: buildXtermTheme(),
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(dom.terminalMount);

    // Allow global IDE shortcuts (Ctrl+`, Ctrl+P, Ctrl+Shift+P, Ctrl+B, F5) to bubble out of xterm
    term.attachCustomKeyEventHandler((ev) => {
      const mod = ev.ctrlKey || ev.metaKey;
      const key = ev.key.toLowerCase();
      if (
        ev.key === "F5" ||
        (mod && (ev.code === "Backquote" || key === "`")) ||
        (mod && key === "p") ||
        (mod && key === "b") ||
        (mod && key === ",")
      ) {
        return false;
      }
      return true;
    });

    term.onData((data) => {
      if (fsAdapter.mode === "tauri" && state.terminalPtyActive) {
        fsAdapter.invoke("terminal_write", { data }).catch(() => {});
      } else {
        handleMockTerminalInput(data);
      }
    });

    state.terminalInstance = term;
    state.terminalFitAddon = fitAddon;

    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(() => fitTerminal());
      ro.observe(dom.terminalMount);
    }

    if (fsAdapter.mode === "tauri" && !state.terminalListenersBound) {
      state.terminalListenersBound = true;
      fsAdapter.listenEvent("terminal-output", (event) => {
        if (state.terminalInstance && event && event.payload && typeof event.payload.data === "string") {
          state.terminalInstance.write(event.payload.data);
        }
      });
      fsAdapter.listenEvent("terminal-exit", () => {
        state.terminalPtyActive = false;
        if (state.terminalInstance) {
          state.terminalInstance.writeln("\r\n\x1b[90m[Shell exited. Click Restart to open a new session.]\x1b[0m");
        }
      });
    }
  }

  function handleMockTerminalInput(data) {
    const term = state.terminalInstance;
    if (!term) return;
    for (const ch of data) {
      if (ch === "\r") {
        term.write("\r\n");
        const cmd = state.terminalMockLine.trim();
        state.terminalMockLine = "";
        if (cmd === "clear") {
          term.clear();
        } else if (cmd) {
          term.writeln(`\x1b[90m[Browser preview shell] Executed:\x1b[0m ${cmd}`);
        }
        writeMockPrompt();
      } else if (ch === "\u007f") {
        if (state.terminalMockLine.length > 0) {
          state.terminalMockLine = state.terminalMockLine.slice(0, -1);
          term.write("\b \b");
        }
      } else if (ch >= " ") {
        state.terminalMockLine += ch;
        term.write(ch);
      }
    }
  }

  function writeMockPrompt() {
    if (!state.terminalInstance) return;
    const label = state.workspace ? state.workspace.name : "material-ide";
    state.terminalInstance.write(`\x1b[34m${label}\x1b[0m \x1b[90m$\x1b[0m `);
  }

  function fitTerminal() {
    if (!state.terminalOpen || !state.terminalFitAddon || !state.terminalInstance) return;
    try {
      state.terminalFitAddon.fit();
      if (fsAdapter.mode === "tauri" && state.terminalPtyActive) {
        fsAdapter
          .invoke("terminal_resize", {
            cols: state.terminalInstance.cols,
            rows: state.terminalInstance.rows,
          })
          .catch(() => {});
      }
    } catch {
      // Ignore fit calls while container is transitioning from 0 height
    }
  }

  async function spawnTerminalSession({ forceRestart = false } = {}) {
    ensureTerminalCreated();
    if (!state.terminalInstance) return false;

    if (fsAdapter.mode !== "tauri") {
      const cwdLabel = state.workspace ? state.workspace.path : "browser-preview";
      dom.terminalCwd.textContent = cwdLabel;
      if (!state.terminalPtyActive || forceRestart) {
        state.terminalInstance.clear();
        state.terminalInstance.writeln(
          "\x1b[36mMaterial IDE Terminal\x1b[0m \x1b[90m(Browser preview — run inside Tauri desktop for native PTY shell)\x1b[0m"
        );
        writeMockPrompt();
        state.terminalPtyActive = true;
      }
      return true;
    }

    if (state.terminalPtyActive && !forceRestart) {
      return true;
    }

    try {
      fitTerminal();
      const cols = Math.max(state.terminalInstance.cols || 80, 20);
      const rows = Math.max(state.terminalInstance.rows || 14, 4);
      const cwd =
        state.workspace && !fsAdapter.demoWorkspaceOpen ? state.workspace.path : null;

      if (forceRestart) {
        state.terminalInstance.clear();
      }

      const spawnResult = await fsAdapter.invoke("terminal_spawn", { cwd, cols, rows });
      const resolvedCwd =
        typeof spawnResult === "string" ? spawnResult : spawnResult?.cwd || cwd || "";
      if (spawnResult && typeof spawnResult === "object" && spawnResult.shell) {
        state.terminalShell = spawnResult.shell;
      } else {
        state.terminalShell = state.runtimeEnv.defaultShell || "posix";
      }
      state.terminalPtyActive = true;
      dom.terminalCwd.textContent = resolvedCwd;
      dom.terminalCwd.title = resolvedCwd;
      return true;
    } catch (err) {
      showSnackbar(`Terminal failed to start: ${formatError(err)}`, { isError: true, duration: 4000 });
      return false;
    }
  }

  async function setTerminalOpen(open, { focus = true } = {}) {
    const nextOpen = Boolean(open);
    state.terminalOpen = nextOpen;
    dom.terminalDrawer.style.setProperty("--terminal-height", `${state.terminalHeight}px`);
    dom.terminalDrawer.dataset.open = String(nextOpen);
    dom.terminalDrawer.setAttribute("aria-hidden", String(!nextOpen));
    dom.btnToggleTerminal.setAttribute("aria-pressed", String(nextOpen && state.drawerTab === "terminal"));
    dom.btnToggleProblems.setAttribute("aria-pressed", String(nextOpen && state.drawerTab === "problems"));

    if (nextOpen) {
      if (state.drawerTab === "terminal") {
        const wasActive = state.terminalPtyActive;
        await spawnTerminalSession();
        window.setTimeout(() => {
          fitTerminal();
          if (focus && state.terminalInstance) {
            state.terminalInstance.focus();
          }
        }, wasActive ? 260 : 440);
      }
    } else {
      const view = getActiveEditorView();
      if (view && getActiveTab()?.type === "file") {
        view.focus();
      }
    }
  }

  function setupTerminalResizeHandle() {
    let dragging = false;
    let startY = 0;
    let startHeight = state.terminalHeight;

    const onPointerMove = (e) => {
      if (!dragging) return;
      const stageHeight = dom.editorStage.getBoundingClientRect().height || 600;
      const maxHeight = Math.max(180, Math.floor(stageHeight * 0.72));
      const delta = startY - e.clientY;
      const next = Math.min(maxHeight, Math.max(130, startHeight + delta));
      state.terminalHeight = Math.round(next);
      dom.terminalDrawer.style.setProperty("--terminal-height", `${state.terminalHeight}px`);
      fitTerminal();
    };

    const onPointerUp = () => {
      if (!dragging) return;
      dragging = false;
      dom.terminalDrawer.classList.remove("is-resizing");
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      fitTerminal();
    };

    dom.terminalResizeHandle.addEventListener("pointerdown", (e) => {
      if (!state.terminalOpen) return;
      e.preventDefault();
      dragging = true;
      startY = e.clientY;
      startHeight = dom.terminalDrawer.getBoundingClientRect().height || state.terminalHeight;
      dom.terminalDrawer.classList.add("is-resizing");
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
    });

    // Keyboard resize accessibility on separator handle
    dom.terminalResizeHandle.addEventListener("keydown", (e) => {
      if (!state.terminalOpen) return;
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const stageHeight = dom.editorStage.getBoundingClientRect().height || 600;
        const maxHeight = Math.max(180, Math.floor(stageHeight * 0.72));
        const delta = e.key === "ArrowUp" ? 24 : -24;
        state.terminalHeight = Math.min(maxHeight, Math.max(130, state.terminalHeight + delta));
        dom.terminalDrawer.style.setProperty("--terminal-height", `${state.terminalHeight}px`);
        fitTerminal();
      }
    });
  }

  // =========================================================================
  // In-App Run Button (C++ & Python)
  // =========================================================================
  function getFileExtension(filename = "") {
    const dot = filename.lastIndexOf(".");
    return dot === -1 ? "" : filename.slice(dot + 1).toLowerCase();
  }

  function isRunnableFile(tab) {
    if (!tab || tab.type !== "file") return false;
    const ext = getFileExtension(tab.name);
    return RUNNABLE_CPP_EXTS.has(ext) || ext === "py";
  }

  function buildRunCommand(filePath, fileName) {
    const ext = getFileExtension(fileName);
    const onWindows = isWindowsEnv(filePath);
    const normalizedFile = onWindows ? toWindowsPath(filePath) : filePath;
    const sep = onWindows ? "\\" : "/";
    const lastSep = Math.max(normalizedFile.lastIndexOf("/"), normalizedFile.lastIndexOf("\\"));
    let dir = ".";
    if (lastSep !== -1) {
      if (onWindows && lastSep === 2 && normalizedFile[1] === ":") {
        dir = normalizedFile.slice(0, 3);
      } else {
        dir = normalizedFile.slice(0, lastSep) || sep;
      }
    }
    const dotIdx = fileName.lastIndexOf(".");
    const stem = dotIdx === -1 ? fileName : fileName.slice(0, dotIdx);
    const exeSuffix = onWindows ? ".exe" : "";
    const outPath = `${dir}${dir.endsWith(sep) ? "" : sep}${stem}${exeSuffix}`;

    if (RUNNABLE_CPP_EXTS.has(ext)) {
      if (onWindows) {
        if (state.terminalShell === "cmd") {
          return `g++ -std=c++20 -O2 "${normalizedFile}" -o "${outPath}" && "${outPath}"`;
        }
        // Windows PowerShell 5.1 & PowerShell 7 compatible compile-and-run
        return `g++ -std=c++20 -O2 "${normalizedFile}" -o "${outPath}"; if ($?) { & "${outPath}" }`;
      }
      return `g++ -std=c++20 -O2 "${normalizedFile}" -o "${outPath}" && "${outPath}"`;
    }
    if (ext === "py") {
      const pyCmd = state.runtimeEnv.pythonCommand || (onWindows ? "python" : "python3");
      return `${pyCmd} "${normalizedFile}"`;
    }
    return null;
  }

  async function runActiveFile() {
    const active = getActiveTab();
    if (!active || active.type !== "file") {
      showSnackbar("Open a C++ (.cpp/.cc/.cxx) or Python (.py) file to run.", { duration: 3000 });
      return;
    }

    const command = buildRunCommand(active.path, active.name);
    if (!command) {
      showSnackbar(
        `Cannot run "${active.name}" — Run supports C++ (.cpp, .cc, .cxx) and Python (.py).`,
        { isError: true, duration: 3400 }
      );
      return;
    }

    // Save automatically if dirty before executing
    if (active.dirty) {
      const saved = await saveTab(active, { silent: true });
      if (!saved) return;
    }

    const wasAlreadySpawned = state.terminalPtyActive;
    setDrawerTab("terminal");
    if (!state.terminalOpen) {
      await setTerminalOpen(true, { focus: true });
    } else if (!wasAlreadySpawned) {
      await spawnTerminalSession();
    }

    // Recompute command after spawn so shell syntax matches the actual PTY (powershell vs cmd)
    const finalCommand = buildRunCommand(active.path, active.name) || command;

    // Small settle delay when shell just booted so prompt is ready
    const delayMs = wasAlreadySpawned ? 60 : 320;
    window.setTimeout(async () => {
      if (fsAdapter.mode === "tauri" && state.terminalPtyActive) {
        try {
          await fsAdapter.invoke("terminal_write", { data: `${finalCommand}\r` });
        } catch (err) {
          showSnackbar(`Failed to run command: ${formatError(err)}`, { isError: true });
        }
      } else if (state.terminalInstance) {
        state.terminalInstance.writeln(finalCommand);
        state.terminalInstance.writeln(
          `\x1b[32m▶ Preview run command dispatched for ${active.name}\x1b[0m \x1b[90m(executes natively via portable-pty in Tauri)\x1b[0m`
        );
        writeMockPrompt();
      }
      if (state.terminalInstance) {
        state.terminalInstance.focus();
      }
    }, delayMs);
  }

  // =========================================================================
  // Command Palette & Fuzzy File Finder (Ctrl+P / Ctrl+Shift+P)
  // =========================================================================
  function fuzzyMatch(query, target) {
    if (!query) return { score: 0, indices: [] };
    const q = query.toLowerCase();
    const t = target.toLowerCase();
    let qi = 0;
    let score = 0;
    let consecutive = 0;
    const indices = [];

    for (let ti = 0; ti < t.length && qi < q.length; ti++) {
      if (t[ti] === q[qi]) {
        indices.push(ti);
        consecutive++;
        score += 10 + consecutive * 6;
        if (ti === 0 || t[ti - 1] === "/" || t[ti - 1] === "_" || t[ti - 1] === "-" || t[ti - 1] === ".") {
          score += 14;
        }
        qi++;
      } else {
        consecutive = 0;
      }
    }

    if (qi !== q.length) return null;
    // Slightly prefer shorter paths on ties
    score -= t.length * 0.15;
    return { score, indices };
  }

  function highlightMatches(text, indices) {
    if (!indices || indices.length === 0) return escapeHtml(text);
    const set = new Set(indices);
    let out = "";
    let inMark = false;
    for (let i = 0; i < text.length; i++) {
      const ch = escapeHtml(text[i]);
      if (set.has(i)) {
        if (!inMark) {
          out += "<mark>";
          inMark = true;
        }
        out += ch;
      } else {
        if (inMark) {
          out += "</mark>";
          inMark = false;
        }
        out += ch;
      }
    }
    if (inMark) out += "</mark>";
    return out;
  }

  function escapeHtml(str) {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getCommandEntries() {
    const modeTarget = state.settings.mode === "dark" ? "Light" : "Dark";
    const autosaveStatus = state.settings.autosave ? "On" : "Off";

    const commands = [
      {
        id: "open-folder",
        title: "Open Folder",
        subtitle: "Choose a local workspace folder",
        shortcut: "Ctrl+O",
        action: () => handleOpenFolder(),
      },
      {
        id: "toggle-sidebar",
        title: "Toggle Sidebar",
        subtitle: "Show or hide the file explorer",
        shortcut: "Ctrl+B",
        action: () => setSidebarOpen(!state.sidebarOpen),
      },
      {
        id: "toggle-terminal",
        title: "Toggle Terminal",
        subtitle: "Open or collapse the integrated PTY drawer",
        shortcut: "Ctrl+`",
        action: () => setTerminalOpen(!state.terminalOpen),
      },
      {
        id: "run-file",
        title: "Run Active File",
        subtitle: "Compile & run C++ or execute Python in terminal",
        shortcut: "F5",
        action: () => runActiveFile(),
      },
      {
        id: "open-settings",
        title: "Open Settings",
        subtitle: "Customize M3 palette, mode, and autosave",
        shortcut: "Ctrl+,",
        action: () => openSettingsTab(),
      },
      {
        id: "toggle-mode",
        title: `Switch Theme: ${modeTarget} Mode`,
        subtitle: "Toggle between Dark and Light M3 tonal schemes",
        shortcut: "",
        action: () => {
          const nextMode = state.settings.mode === "dark" ? "light" : "dark";
          updateSettings({ mode: nextMode });
          showSnackbar(`Switched to ${nextMode === "dark" ? "Dark" : "Light"} mode`);
        },
      },
      {
        id: "toggle-autosave",
        title: `Toggle Autosave (Currently ${autosaveStatus})`,
        subtitle: "Automatically save files after typing pauses",
        shortcut: "",
        action: () => {
          const next = !state.settings.autosave;
          updateSettings({ autosave: next });
          showSnackbar(`Autosave ${next ? "enabled" : "disabled"}`);
        },
      },
      {
        id: "new-file",
        title: "New File",
        subtitle: "Create a file in the open workspace",
        shortcut: "Ctrl+N",
        action: () => openNamePrompt({ mode: "new-file", parentDir: state.workspace?.path }),
      },
      {
        id: "new-folder",
        title: "New Folder",
        subtitle: "Create a folder in the open workspace",
        shortcut: "",
        action: () => openNamePrompt({ mode: "new-folder", parentDir: state.workspace?.path }),
      },
      {
        id: "global-search",
        title: "Search in Workspace",
        subtitle: "Find text or regex across workspace files",
        shortcut: "Ctrl+Shift+F",
        action: () => setSidebarView("search", { focusInput: true }),
      },
      {
        id: "source-control",
        title: "Source Control (Git)",
        subtitle: "Inspect diffs, stage files, and commit changes",
        shortcut: "Ctrl+Shift+G",
        action: () => setSidebarView("git"),
      },
      {
        id: "format-document",
        title: "Format Document",
        subtitle: "Format active file with clang-format, ruff/black, or prettier",
        shortcut: "Shift+Alt+F",
        action: () => formatActiveFile(),
      },
      {
        id: "toggle-problems",
        title: "Toggle Problems Panel",
        subtitle: "View C++ & Python compiler/linter diagnostics",
        shortcut: "",
        action: () => openDrawerTab("problems"),
      },
      {
        id: "toggle-split",
        title: "Toggle Split Editor",
        subtitle: "Open or close the side-by-side editor pane",
        shortcut: "Ctrl+\\",
        action: () => toggleSplitEditor(),
      },
      {
        id: "refresh-workspace",
        title: "Refresh Workspace & Git Status",
        subtitle: "Reload file tree and Git status badges",
        shortcut: "",
        action: () => refreshWorkspace(),
      },
    ];

    for (const palette of PALETTE_CATALOG) {
      commands.push({
        id: `theme-${palette.id}`,
        title: `Switch Theme: ${palette.name}`,
        subtitle: palette.desc,
        shortcut: state.settings.palette === palette.id ? "Active" : "",
        action: () => {
          updateSettings({ palette: palette.id });
          showSnackbar(`Theme switched to ${palette.name}`);
        },
      });
    }

    for (const theme of state.settings.customThemes) {
      commands.push({
        id: `theme-${theme.id}`,
        title: `Switch Theme: ${theme.name}`,
        subtitle: `Custom dynamic theme (${theme.seedHex})`,
        shortcut: state.settings.palette === theme.id ? "Active" : "",
        action: () => {
          updateSettings({ palette: theme.id, seedHex: theme.seedHex });
          showSnackbar(`Theme switched to ${theme.name}`);
        },
      });
    }

    return commands;
  }

  async function openPalette(mode = "files") {
    state.paletteMode = mode;
    state.paletteSelectedIdx = 0;

    if (mode === "files" && state.workspace) {
      try {
        state.paletteFiles = await fsAdapter.listAllFiles(state.workspace.path);
      } catch {
        state.paletteFiles = [];
      }
    }

    syncPaletteHeader();
    dom.inputPalette.value = "";
    renderPaletteResults("");

    if (!dom.dialogPalette.open) {
      dom.dialogPalette.showModal();
    }
    dom.inputPalette.focus();
  }

  function closePalette() {
    if (dom.dialogPalette.open) {
      dom.dialogPalette.close();
    }
  }

  function syncPaletteHeader() {
    const isCmd = state.paletteMode === "commands";
    dom.btnPaletteMode.textContent = isCmd ? "Commands" : "Files";
    dom.inputPalette.placeholder = isCmd
      ? "Type a command..."
      : "Search workspace files (or type > for commands)...";
  }

  function renderPaletteResults(rawQuery) {
    let query = rawQuery.trim();
    if (state.paletteMode === "files" && query.startsWith(">")) {
      state.paletteMode = "commands";
      query = query.slice(1).trim();
      dom.inputPalette.value = query;
      syncPaletteHeader();
    }

    let items = [];
    if (state.paletteMode === "commands") {
      const commands = getCommandEntries();
      for (const cmd of commands) {
        const titleMatch = fuzzyMatch(query, cmd.title);
        const subMatch = !titleMatch ? fuzzyMatch(query, cmd.subtitle) : null;
        if (titleMatch || subMatch) {
          items.push({
            kind: "command",
            score: titleMatch ? titleMatch.score + 20 : subMatch.score,
            titleHtml: titleMatch ? highlightMatches(cmd.title, titleMatch.indices) : escapeHtml(cmd.title),
            subtitle: cmd.subtitle,
            shortcut: cmd.shortcut,
            run: cmd.action,
          });
        }
      }
    } else {
      for (const file of state.paletteFiles) {
        const nameMatch = fuzzyMatch(query, file.name);
        const pathMatch = fuzzyMatch(query, file.relativePath);
        if (nameMatch || pathMatch) {
          const score = Math.max(
            nameMatch ? nameMatch.score + 25 : -Infinity,
            pathMatch ? pathMatch.score : -Infinity
          );
          const dirPart = file.relativePath.includes("/")
            ? file.relativePath.slice(0, file.relativePath.lastIndexOf("/"))
            : state.workspace?.name || "";
          items.push({
            kind: "file",
            score,
            titleHtml: nameMatch ? highlightMatches(file.name, nameMatch.indices) : escapeHtml(file.name),
            subtitle: dirPart,
            shortcut: getGitBadge(file.path),
            run: () => openFile(file.path),
          });
        }
      }
    }

    items.sort((a, b) => b.score - a.score);
    state.paletteItems = items.slice(0, 60);
    if (state.paletteSelectedIdx >= state.paletteItems.length) {
      state.paletteSelectedIdx = 0;
    }

    dom.paletteResults.innerHTML = "";
    if (state.paletteItems.length === 0) {
      const emptyLi = document.createElement("li");
      emptyLi.className = "palette-empty";
      emptyLi.textContent =
        state.paletteMode === "files" && !state.workspace
          ? "No folder open yet. Press Ctrl+O or switch to Commands to open a folder."
          : "No matching results.";
      dom.paletteResults.appendChild(emptyLi);
      return;
    }

    const fragment = document.createDocumentFragment();
    state.paletteItems.forEach((item, index) => {
      const li = document.createElement("li");
      li.setAttribute("role", "none");

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "palette-item";
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(index === state.paletteSelectedIdx));
      btn.dataset.index = String(index);

      const iconSvg = item.kind === "file" ? ICONS.file : ICONS.command;
      const rightBadge = item.shortcut
        ? `<kbd class="palette-item-kbd">${escapeHtml(item.shortcut)}</kbd>`
        : "";

      btn.innerHTML = `
        <span class="palette-item-main">
          <span class="palette-item-icon">${iconSvg}</span>
          <span class="palette-item-text">
            <span class="palette-item-title">${item.titleHtml}</span>
            ${item.subtitle ? `<span class="palette-item-sub">${escapeHtml(item.subtitle)}</span>` : ""}
          </span>
        </span>
        ${rightBadge}
      `;

      btn.addEventListener("mouseenter", () => {
        setPaletteSelection(index, { scroll: false });
      });
      btn.addEventListener("click", () => {
        executePaletteItem(index);
      });

      li.appendChild(btn);
      fragment.appendChild(li);
    });

    dom.paletteResults.appendChild(fragment);
  }

  function setPaletteSelection(index, { scroll = true } = {}) {
    if (state.paletteItems.length === 0) return;
    const len = state.paletteItems.length;
    state.paletteSelectedIdx = ((index % len) + len) % len;

    const options = dom.paletteResults.querySelectorAll(".palette-item");
    options.forEach((el, i) => {
      const selected = i === state.paletteSelectedIdx;
      el.setAttribute("aria-selected", String(selected));
      if (selected && scroll) {
        el.scrollIntoView({ block: "nearest" });
      }
    });
  }

  function executePaletteItem(index) {
    const item = state.paletteItems[index];
    if (!item) return;
    closePalette();
    item.run();
  }

  // =========================================================================
  // Debounced Autosave Engine
  // =========================================================================
  function clearAutosaveTimer(path) {
    const existing = state.autosaveTimers.get(path);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      state.autosaveTimers.delete(path);
    }
  }

  function clearAllAutosaveTimers() {
    for (const timerId of state.autosaveTimers.values()) {
      window.clearTimeout(timerId);
    }
    state.autosaveTimers.clear();
  }

  function scheduleAutosave(tab) {
    if (!state.settings.autosave || !tab || tab.type !== "file") return;
    clearAutosaveTimer(tab.path);

    const timerId = window.setTimeout(async () => {
      state.autosaveTimers.delete(tab.path);
      const stillOpen = state.tabs.find((t) => t.path === tab.path);
      if (!stillOpen || !stillOpen.dirty || !state.settings.autosave) return;
      await saveTab(stillOpen, { silent: true });
    }, state.settings.autosaveDelay);

    state.autosaveTimers.set(tab.path, timerId);
  }

  // =========================================================================
  // Sidebar Toggle (Spring Transition + Adaptive Drawer)
  // =========================================================================
  function setSidebarOpen(open) {
    state.sidebarOpen = Boolean(open);
    dom.shell.dataset.sidebar = state.sidebarOpen ? "open" : "closed";
    dom.btnToggleSidebar.setAttribute("aria-expanded", String(state.sidebarOpen));
    dom.sidebar.setAttribute("aria-hidden", String(!state.sidebarOpen));
    updateRailSelectionUI();

    window.setTimeout(() => {
      positionTabIndicator();
      fitTerminal();
    }, 440);
  }

  // =========================================================================
  // Recent Workspaces, Resizable Sidebar & Navigation Rail
  // =========================================================================
  function loadRecentWorkspaces() {
    try {
      const raw = localStorage.getItem(RECENT_WORKSPACES_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr)
        ? arr.filter((x) => x && typeof x.path === "string" && typeof x.name === "string").slice(0, 8)
        : [];
    } catch {
      return [];
    }
  }

  function recordRecentWorkspace(folder) {
    if (!folder || !folder.path || fsAdapter.demoWorkspaceOpen) return;
    const prev = loadRecentWorkspaces().filter((item) => !pathsEqual(item.path, folder.path));
    const next = [{ name: folder.name, path: folder.path }, ...prev].slice(0, 8);
    try {
      localStorage.setItem(RECENT_WORKSPACES_KEY, JSON.stringify(next));
    } catch {}
  }

  function openWorkspaceSwitcherMenu() {
    closeContextMenu();
    const rect = dom.btnWorkspaceSwitcher.getBoundingClientRect();
    const recents = loadRecentWorkspaces();

    const fragment = document.createDocumentFragment();
    if (recents.length > 0) {
      const header = document.createElement("div");
      header.className = "context-menu-header";
      header.textContent = "Recent Workspaces";
      fragment.appendChild(header);

      for (const item of recents) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "context-menu-item";
        btn.setAttribute("role", "menuitem");
        btn.innerHTML = `<span>${escapeHtml(item.name)}</span><span class="context-menu-sub">${escapeHtml(item.path)}</span>`;
        btn.addEventListener("click", async () => {
          closeContextMenu();
          try {
            const folder = await fsAdapter.openFolderPath(item.path);
            if (folder) await loadWorkspace(folder);
          } catch (err) {
            showSnackbar(formatError(err), { isError: true, replace: true });
          }
        });
        fragment.appendChild(btn);
      }

      const sep = document.createElement("div");
      sep.className = "context-menu-sep";
      fragment.appendChild(sep);
    }

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "context-menu-item";
    openBtn.setAttribute("role", "menuitem");
    openBtn.textContent = "Open Folder…";
    openBtn.addEventListener("click", () => {
      closeContextMenu();
      handleOpenFolder();
    });
    fragment.appendChild(openBtn);

    const demoBtn = document.createElement("button");
    demoBtn.type = "button";
    demoBtn.className = "context-menu-item";
    demoBtn.setAttribute("role", "menuitem");
    demoBtn.textContent = "Try Demo Workspace";
    demoBtn.addEventListener("click", () => {
      closeContextMenu();
      handleOpenDemoWorkspace();
    });
    fragment.appendChild(demoBtn);

    dom.contextMenu.appendChild(fragment);
    dom.contextMenu.hidden = false;
    dom.btnWorkspaceSwitcher.setAttribute("aria-expanded", "true");

    const menuRect = dom.contextMenu.getBoundingClientRect();
    const x = Math.min(rect.left, window.innerWidth - menuRect.width - 12);
    const y = Math.min(rect.bottom + 6, window.innerHeight - menuRect.height - 12);
    dom.contextMenu.style.left = `${Math.max(8, x)}px`;
    dom.contextMenu.style.top = `${Math.max(8, y)}px`;
  }

  function setupSidebarResizer() {
    let dragging = false;
    let startX = 0;
    let startW = 272;

    const applyWidth = (px) => {
      const clamped = Math.round(Math.max(200, Math.min(480, px)));
      document.documentElement.style.setProperty("--sidebar-width", `${clamped}px`);
      return clamped;
    };

    const onMove = (e) => {
      if (!dragging) return;
      applyWidth(startW + (e.clientX - startX));
    };

    const onUp = (e) => {
      if (!dragging) return;
      dragging = false;
      dom.sidebar.classList.remove("is-resizing");
      dom.sidebarResizer.classList.remove("is-dragging");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const finalW = applyWidth(startW + (e.clientX - startX));
      try {
        localStorage.setItem(SIDEBAR_WIDTH_KEY, String(finalW));
      } catch {}
      positionTabIndicator();
      fitTerminal();
    };

    dom.sidebarResizer.addEventListener("pointerdown", (e) => {
      if (!state.sidebarOpen) return;
      e.preventDefault();
      dragging = true;
      startX = e.clientX;
      startW = dom.sidebar.getBoundingClientRect().width || 272;
      dom.sidebar.classList.add("is-resizing");
      dom.sidebarResizer.classList.add("is-dragging");
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });

    dom.sidebarResizer.addEventListener("keydown", (e) => {
      if (!state.sidebarOpen) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const cur = dom.sidebar.getBoundingClientRect().width || 272;
        const next = applyWidth(cur + (e.key === "ArrowRight" ? 16 : -16));
        try {
          localStorage.setItem(SIDEBAR_WIDTH_KEY, String(next));
        } catch {}
      }
    });
  }

  function updateRailSelectionUI() {
    const view = state.sidebarView;
    const open = state.sidebarOpen;
    dom.railExplorer.setAttribute("aria-pressed", String(open && view === "explorer"));
    dom.railSearch.setAttribute("aria-pressed", String(open && view === "search"));
    dom.railGit.setAttribute("aria-pressed", String(open && view === "git"));
    dom.explorerHeaderActions.hidden = view !== "explorer";
  }

  // =========================================================================
  // Workspace, File Tree, Source Control (Git) & Diagnostics
  // =========================================================================
  async function refreshGitStatus() {
    const reqId = ++state.gitStatusRequestId;
    if (!state.workspace) {
      state.gitSummary = { isRepo: false, branch: "", staged: [], unstaged: [], fileBadges: {} };
      state.gitStatuses = {};
      state.gitStatusesByNorm = {};
      renderGitPanel();
      return;
    }
    const summary = await fsAdapter.getGitStatus();
    if (reqId !== state.gitStatusRequestId) return;
    state.gitSummary = summary || { isRepo: false, branch: "", staged: [], unstaged: [], fileBadges: {} };
    state.gitStatuses = state.gitSummary.fileBadges || {};
    state.gitStatusesByNorm = {};
    for (const [rawPath, badge] of Object.entries(state.gitStatuses)) {
      state.gitStatusesByNorm[normalizePathKey(rawPath)] = badge;
    }
    renderFileTree();
    renderGitPanel();
  }

  function renderGitPanel() {
    const summary = state.gitSummary;
    const totalCount = (summary.staged?.length || 0) + (summary.unstaged?.length || 0);

    dom.railGitBadge.hidden = !summary.isRepo || totalCount === 0;
    dom.railGitBadge.textContent = totalCount > 99 ? "99+" : String(totalCount);

    dom.gitRepoBody.hidden = !summary.isRepo;
    dom.gitEmptyState.hidden = summary.isRepo;
    if (!summary.isRepo) return;

    dom.gitBranchName.textContent = summary.branch || "HEAD";

    const renderList = (ul, items, staged) => {
      ul.innerHTML = "";
      const frag = document.createDocumentFragment();
      for (const item of items) {
        const li = document.createElement("li");
        li.className = "git-file-row";

        const dirPart = item.relativePath.includes("/")
          ? item.relativePath.slice(0, item.relativePath.lastIndexOf("/"))
          : "";

        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "git-file-btn";
        openBtn.title = `Review diff: ${item.relativePath}`;
        openBtn.innerHTML = `
          <span class="tree-icon is-file">${getFileIconHtml(item.name)}</span>
          <span class="git-file-meta">
            <span class="git-file-name"></span>
            ${dirPart ? `<span class="git-file-dir"></span>` : ""}
          </span>
          <span class="git-badge git-badge-${item.status}" title="${getGitBadgeLabel(item.status)}">${item.status}</span>
        `;
        openBtn.querySelector(".git-file-name").textContent = item.name;
        if (dirPart) openBtn.querySelector(".git-file-dir").textContent = dirPart;
        openBtn.addEventListener("click", () => openGitDiffTab(item));

        const stageBtn = document.createElement("button");
        stageBtn.type = "button";
        stageBtn.className = "icon-btn git-action-btn";
        stageBtn.title = staged ? "Unstage file" : "Stage file";
        stageBtn.setAttribute("aria-label", `${staged ? "Unstage" : "Stage"} ${item.name}`);
        stageBtn.innerHTML = staged ? ICONS.minus : ICONS.plus;
        stageBtn.addEventListener("click", async (e) => {
          e.stopPropagation();
          try {
            if (staged) await fsAdapter.gitUnstage(item.path);
            else await fsAdapter.gitStage(item.path);
            await refreshGitStatus();
          } catch (err) {
            showSnackbar(formatError(err), { isError: true, replace: true });
          }
        });

        li.appendChild(openBtn);
        li.appendChild(stageBtn);
        frag.appendChild(li);
      }
      ul.appendChild(frag);
    };

    const stagedList = summary.staged || [];
    const unstagedList = summary.unstaged || [];

    dom.gitStagedSection.hidden = stagedList.length === 0;
    dom.gitStagedCount.textContent = String(stagedList.length);
    renderList(dom.gitStagedList, stagedList, true);

    dom.gitChangesSection.hidden = unstagedList.length === 0;
    dom.gitChangesCount.textContent = String(unstagedList.length);
    renderList(dom.gitChangesList, unstagedList, false);

    dom.gitCleanState.hidden = stagedList.length > 0 || unstagedList.length > 0;
  }

  async function openGitDiffTab(item) {
    try {
      const diffData = await fsAdapter.getGitDiff(item.path, item.staged);
      const tabPath = `${DIFF_TAB_PREFIX}${item.staged ? "staged" : "work"}:${item.path}`;
      const existing = state.tabs.find((t) => t.path === tabPath);
      if (existing) {
        existing.diffData = diffData;
        activateTab(tabPath, { pane: "primary" });
        return;
      }
      state.tabs.push({
        type: "diff",
        path: tabPath,
        name: `Diff: ${item.name}`,
        filePath: item.path,
        diffData,
        dirty: false,
      });
      hideEditorError();
      activateTab(tabPath, { pane: "primary" });
      if (window.innerWidth <= 768) {
        setSidebarOpen(false);
      }
    } catch (err) {
      showSnackbar(formatError(err), { isError: true, replace: true });
    }
  }

  function renderDiffPane(tab) {
    if (!tab || !tab.diffData) return;
    const d = tab.diffData;
    dom.diffTitle.textContent = d.relativePath || d.name;
    dom.diffBadge.textContent = d.staged ? "Staged" : d.isUntracked ? "Untracked" : "Working Tree";
    dom.btnDiffOpenFile.onclick = () => openFile(tab.filePath, { targetPane: "primary" });

    const rawLines = (d.diff || "").split("\n");
    let adds = 0;
    let dels = 0;
    dom.diffLines.innerHTML = "";

    if (!d.diff || !d.diff.trim()) {
      dom.diffStats.innerHTML = "";
      dom.diffLines.innerHTML = `<div class="search-empty-state">No textual differences to display.</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const line of rawLines) {
      const row = document.createElement("div");
      if (line.startsWith("@@")) {
        row.className = "diff-line diff-line-hunk";
        row.textContent = line;
      } else if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff --git") || line.startsWith("index ")) {
        row.className = "diff-line diff-line-meta";
        row.textContent = line;
      } else if (line.startsWith("+")) {
        adds++;
        row.className = "diff-line diff-line-add";
        row.innerHTML = `<span class="diff-line-sign">+</span><span></span>`;
        row.lastChild.textContent = line.slice(1);
      } else if (line.startsWith("-")) {
        dels++;
        row.className = "diff-line diff-line-del";
        row.innerHTML = `<span class="diff-line-sign">−</span><span></span>`;
        row.lastChild.textContent = line.slice(1);
      } else {
        row.className = "diff-line";
        row.innerHTML = `<span class="diff-line-sign"> </span><span></span>`;
        row.lastChild.textContent = line.startsWith(" ") ? line.slice(1) : line;
      }
      frag.appendChild(row);
    }

    dom.diffStats.innerHTML = `<span class="diff-stat-add">+${adds}</span><span class="diff-stat-del">−${dels}</span>`;
    dom.diffLines.appendChild(frag);
  }

  // =========================================================================
  // Real-Time Diagnostics, Problems Drawer Tab & Format Document
  // =========================================================================
  function setDrawerTab(tabName) {
    state.drawerTab = tabName === "problems" ? "problems" : "terminal";
    const isProblems = state.drawerTab === "problems";

    dom.btnDrawerTabTerminal.setAttribute("aria-selected", String(!isProblems));
    dom.btnDrawerTabProblems.setAttribute("aria-selected", String(isProblems));
    dom.terminalMount.hidden = isProblems;
    dom.problemsMount.hidden = !isProblems;
    dom.terminalCwd.hidden = isProblems;
    dom.btnTerminalClear.hidden = isProblems;
    dom.btnTerminalRestart.hidden = isProblems;
    dom.btnToggleProblems.setAttribute("aria-pressed", String(state.terminalOpen && isProblems));
    dom.btnToggleTerminal.setAttribute("aria-pressed", String(state.terminalOpen && !isProblems));

    if (!isProblems && state.terminalOpen) {
      if (!state.terminalPtyActive) {
        spawnTerminalSession();
      }
      window.setTimeout(fitTerminal, 80);
    }
  }

  async function openDrawerTab(tabName) {
    if (state.terminalOpen && state.drawerTab === tabName) {
      await setTerminalOpen(false);
      return;
    }
    setDrawerTab(tabName);
    if (!state.terminalOpen) {
      await setTerminalOpen(true, { focus: tabName === "terminal" });
    }
  }

  async function runDiagnosticsForFile(filePath) {
    if (!filePath || !state.workspace) return;
    const ext = getFileExtension(filePath);
    if (!["cpp", "cc", "cxx", "py", "pyw"].includes(ext)) return;

    const items = await fsAdapter.checkDiagnostics(filePath);
    if (items.length > 0) {
      state.diagnosticsByFile.set(filePath, items);
    } else {
      state.diagnosticsByFile.delete(filePath);
    }

    // Push lint squiggles into whichever open CodeMirror view(s) show this file
    if (state.editorView && state.primaryTabPath === filePath && typeof applyDiagnostics === "function") {
      applyDiagnostics(state.editorView, items);
    }
    if (
      state.editorViewSecondary &&
      state.secondaryTabPath === filePath &&
      typeof applyDiagnostics === "function"
    ) {
      applyDiagnostics(state.editorViewSecondary, items);
    }

    renderProblemsPanel();
  }

  function renderProblemsPanel() {
    let errors = 0;
    let warnings = 0;
    const allProblems = [];

    for (const [filePath, items] of state.diagnosticsByFile.entries()) {
      const name = filePath.split(/[\\/]/).pop() || filePath;
      for (const item of items) {
        if (item.severity === "warning") warnings++;
        else errors++;
        allProblems.push({ filePath, name, ...item });
      }
    }

    const total = errors + warnings;
    dom.problemsBadge.hidden = total === 0;
    dom.problemsBadge.textContent = String(total);
    dom.problemsBadge.classList.toggle("is-warn-only", errors === 0 && warnings > 0);
    dom.statusProblemsLabel.textContent = total === 0 ? "0" : `${errors}E ${warnings}W`;

    dom.problemsMount.innerHTML = "";
    if (allProblems.length === 0) {
      dom.problemsMount.innerHTML = `<div class="search-empty-state">No problems detected in open C++ or Python files.</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const prob of allProblems) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "problem-row";
      btn.innerHTML = `
        <span class="problem-sev-pill problem-sev-${prob.severity === "warning" ? "warning" : "error"}">${
          prob.severity === "warning" ? "Warn" : "Error"
        }</span>
        <span class="problem-msg"></span>
        <span class="problem-loc"></span>
      `;
      btn.querySelector(".problem-msg").textContent = prob.message;
      btn.querySelector(".problem-loc").textContent = `${prob.name}:${prob.line}:${prob.column}`;
      btn.addEventListener("click", () => {
        openFileAndJump(prob.filePath, prob.line, prob.column);
      });
      frag.appendChild(btn);
    }
    dom.problemsMount.appendChild(frag);
  }

  async function formatActiveFile() {
    const active = getActiveTab();
    const view = getActiveEditorView();
    if (!active || active.type !== "file" || !view) {
      showSnackbar("Open a code file to format.", { replace: true });
      return;
    }
    try {
      const current = view.state.doc.toString();
      const res = await fsAdapter.formatDocument(active.path, current);
      if (res.formatted !== current) {
        const prevCursor = view.state.selection.main.head;
        const clamped = Math.min(prevCursor, res.formatted.length);
        view.dispatch({
          changes: { from: 0, to: current.length, insert: res.formatted },
          selection: { anchor: clamped },
        });
      }
      showSnackbar(`Formatted with ${res.formatter}`, { replace: true, duration: 2000 });
    } catch (err) {
      showSnackbar(formatError(err), { isError: true, replace: true, duration: 3600 });
    }
  }

  // =========================================================================
  // Single-Line Editor Breadcrumbs with Sibling Jump Dropdown
  // =========================================================================
  function renderBreadcrumbs(pane = "primary") {
    const navEl = pane === "secondary" ? dom.breadcrumbsSecondary : dom.breadcrumbsPrimary;
    const tabPath = pane === "secondary" ? state.secondaryTabPath : state.primaryTabPath;
    const tab = state.tabs.find((t) => t.path === tabPath);

    if (!tab || tab.type !== "file") {
      navEl.hidden = true;
      navEl.innerHTML = "";
      return;
    }

    navEl.hidden = false;
    navEl.innerHTML = "";

    const sep = isWindowsEnv(tab.path) ? "\\" : "/";
    const rootPath = state.workspace ? state.workspace.path : "";
    const rootName = state.workspace ? state.workspace.name : "";
    const segments = [];

    if (rootPath && isPathInside(tab.path, rootPath)) {
      segments.push({ label: rootName, dirPath: rootPath, isFile: false });
      const rest = getRelativePathFrom(tab.path, rootPath);
      const parts = rest.split(/[\\/]/).filter(Boolean);
      let acc = rootPath;
      parts.forEach((part, idx) => {
        const isFile = idx === parts.length - 1;
        acc = `${acc.endsWith("/") || acc.endsWith("\\") ? acc : `${acc}${sep}`}${part}`;
        segments.push({ label: part, dirPath: isFile ? getParentDirPath(tab.path) : acc, isFile });
      });
    } else {
      segments.push({ label: tab.name, dirPath: getParentDirPath(tab.path), isFile: true });
    }

    const frag = document.createDocumentFragment();
    segments.forEach((seg, idx) => {
      if (idx > 0) {
        const sepSpan = document.createElement("span");
        sepSpan.className = "breadcrumb-sep";
        sepSpan.textContent = "›";
        sepSpan.setAttribute("aria-hidden", "true");
        frag.appendChild(sepSpan);
      }

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `breadcrumb-seg${seg.isFile ? " is-current" : ""}`;
      btn.innerHTML = seg.isFile
        ? `${getFileIconHtml(seg.label)}<span></span>`
        : `<span></span>`;
      btn.querySelector("span").textContent = seg.label;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openBreadcrumbDropdown(btn, seg.dirPath, pane);
      });
      frag.appendChild(btn);
    });

    navEl.appendChild(frag);
  }

  async function openBreadcrumbDropdown(anchorBtn, dirPath, targetPane) {
    closeContextMenu();
    if (!dirPath) return;

    let entries = state.dirCache.get(dirPath);
    if (!entries) {
      try {
        entries = await fsAdapter.listDirectory(dirPath);
        state.dirCache.set(dirPath, entries);
      } catch {
        return;
      }
    }

    const filesOnly = entries.filter((e) => !e.isDir);
    const list = filesOnly.length > 0 ? filesOnly : entries;
    if (list.length === 0) return;

    const frag = document.createDocumentFragment();
    for (const entry of list.slice(0, 30)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "context-menu-item";
      btn.setAttribute("role", "menuitem");
      btn.innerHTML = `${entry.isDir ? ICONS.folder : getFileIconHtml(entry.name)}<span></span>`;
      btn.querySelector("span").textContent = entry.name;
      btn.addEventListener("click", () => {
        closeContextMenu();
        if (entry.isDir) {
          state.expandedDirs.add(entry.path);
          toggleDirectory(entry.path);
        } else {
          openFile(entry.path, { targetPane });
        }
      });
      frag.appendChild(btn);
    }

    dom.contextMenu.appendChild(frag);
    dom.contextMenu.hidden = false;

    const rect = anchorBtn.getBoundingClientRect();
    const menuRect = dom.contextMenu.getBoundingClientRect();
    const x = Math.min(rect.left, window.innerWidth - menuRect.width - 12);
    const y = Math.min(rect.bottom + 4, window.innerHeight - menuRect.height - 12);
    dom.contextMenu.style.left = `${Math.max(8, x)}px`;
    dom.contextMenu.style.top = `${Math.max(8, y)}px`;
  }

  async function loadWorkspace(folder, { silent = false } = {}) {
    state.workspace = folder;
    state.expandedDirs.clear();
    state.dirCache.clear();
    state.dirCache.set(folder.path, folder.entries);
    state.gitStatuses = {};
    state.gitStatusesByNorm = {};
    state.diagnosticsByFile.clear();
    renderProblemsPanel();

    dom.workspaceName.textContent = folder.name;
    dom.workspaceName.title = folder.path;
    dom.btnNewFile.disabled = false;
    dom.btnNewFolder.disabled = false;
    dom.btnRefreshTree.disabled = false;
    dom.treeEmpty.hidden = true;

    recordRecentWorkspace(folder);
    renderFileTree();
    setSidebarOpen(true);
    persistSession();

    refreshGitStatus().catch(() => {});

    if (state.terminalOpen && fsAdapter.mode === "tauri") {
      spawnTerminalSession({ forceRestart: true });
    }

    if (!silent) {
      showSnackbar(`Opened folder "${folder.name}"`, { replace: true });
    }
  }

  async function handleOpenFolder() {
    try {
      const folder = await fsAdapter.pickFolder();
      if (!folder) return;
      await loadWorkspace(folder);
    } catch (err) {
      showSnackbar(formatError(err), { isError: true, duration: 4000 });
    }
  }

  async function handleOpenDemoWorkspace({ silent = false, openDefaults = true } = {}) {
    try {
      const folder = await fsAdapter.openDemoWorkspace();
      await loadWorkspace(folder, { silent });

      state.expandedDirs.add("demo/src");
      const srcEntries = await fsAdapter.listDirectory("demo/src");
      state.dirCache.set("demo/src", srcEntries);
      renderFileTree();

      if (openDefaults) {
        await openFile("demo/README.md");
        await openFile("demo/src/hello.py");
        await openFile("demo/src/tasks.cpp");
      }
    } catch (err) {
      showSnackbar(formatError(err), { isError: true, duration: 4000 });
    }
  }

  async function refreshWorkspace() {
    if (!state.workspace) return;
    try {
      const rootEntries = await fsAdapter.listDirectory(state.workspace.path);
      state.workspace.entries = rootEntries;
      state.dirCache.set(state.workspace.path, rootEntries);

      for (const dirPath of Array.from(state.expandedDirs)) {
        try {
          const children = await fsAdapter.listDirectory(dirPath);
          state.dirCache.set(dirPath, children);
        } catch {
          state.expandedDirs.delete(dirPath);
          state.dirCache.delete(dirPath);
        }
      }
      await refreshGitStatus();
      renderFileTree();
      showSnackbar("Workspace refreshed", { duration: 1600 });
    } catch (err) {
      showSnackbar(formatError(err), { isError: true });
    }
  }

  async function toggleDirectory(dirPath) {
    if (state.expandedDirs.has(dirPath)) {
      state.expandedDirs.delete(dirPath);
      renderFileTree();
      return;
    }
    try {
      if (!state.dirCache.has(dirPath)) {
        const entries = await fsAdapter.listDirectory(dirPath);
        state.dirCache.set(dirPath, entries);
      }
      state.expandedDirs.add(dirPath);
      renderFileTree();
    } catch (err) {
      showSnackbar(formatError(err), { isError: true });
    }
  }

  function getGitBadgeLabel(code) {
    if (code === "M") return "Modified";
    if (code === "U") return "Untracked";
    if (code === "A") return "Added";
    if (code === "D") return "Deleted";
    return "";
  }

  function renderFileTree() {
    dom.fileTree.innerHTML = "";
    if (!state.workspace) {
      dom.treeEmpty.hidden = false;
      return;
    }

    const rootEntries = state.dirCache.get(state.workspace.path) || [];
    if (rootEntries.length === 0) {
      const emptyLi = document.createElement("li");
      emptyLi.className = "tree-empty";
      emptyLi.innerHTML = `<p class="tree-empty-desc">This folder is empty.</p>`;
      dom.fileTree.appendChild(emptyLi);
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const entry of rootEntries) {
      fragment.appendChild(createTreeItemElement(entry, 0));
    }
    dom.fileTree.appendChild(fragment);
  }

  function createTreeItemElement(entry, depth) {
    const li = document.createElement("li");
    li.setAttribute("role", "none");

    const row = document.createElement("button");
    row.type = "button";
    row.className = "tree-row";
    row.style.setProperty("--depth", String(depth));
    row.setAttribute("role", "treeitem");
    row.dataset.path = entry.path;

    const isSelected = !entry.isDir && entry.path === state.activeTabPath;
    row.setAttribute("aria-selected", String(isSelected));

    const openTab = !entry.isDir
      ? state.tabs.find((t) => t.type === "file" && t.path === entry.path)
      : null;

    if (entry.isDir) {
      const isExpanded = state.expandedDirs.has(entry.path);
      row.setAttribute("aria-expanded", String(isExpanded));
      row.innerHTML = `
        <span class="tree-chevron">${ICONS.chevron}</span>
        <span class="tree-icon">${isExpanded ? ICONS.folderOpen : ICONS.folder}</span>
        <span class="tree-label"></span>
      `;
      row.querySelector(".tree-label").textContent = entry.name;
      row.addEventListener("click", () => toggleDirectory(entry.path));
    } else {
      const gitCode = getGitBadge(entry.path);
      const gitLabel = getGitBadgeLabel(gitCode);
      const gitHtml = gitCode
        ? `<span class="git-badge git-badge-${gitCode}" title="Git: ${gitLabel}" aria-label="Git status ${gitLabel}">${gitCode}</span>`
        : "";
      const dirtyHtml =
        openTab && openTab.dirty
          ? '<span class="tree-dirty-dot" title="Unsaved changes" aria-label="Unsaved changes"></span>'
          : "";

      row.innerHTML = `
        <span class="tree-chevron" aria-hidden="true"></span>
        <span class="tree-icon is-file">${getFileIconHtml(entry.name)}</span>
        <span class="tree-label"></span>
        ${gitHtml}
        ${dirtyHtml}
      `;
      row.querySelector(".tree-label").textContent = entry.name;
      row.addEventListener("click", () => {
        openFile(entry.path, { targetPane: state.splitOpen ? state.activePane : "primary" });
        if (window.innerWidth <= 768) {
          setSidebarOpen(false);
        }
      });
    }

    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openContextMenu(e.clientX, e.clientY, entry);
    });

    li.appendChild(row);

    if (entry.isDir) {
      const isExpanded = state.expandedDirs.has(entry.path);
      const childWrap = document.createElement("div");
      childWrap.className = "tree-children";
      childWrap.dataset.open = String(isExpanded);

      const childInner = document.createElement("ul");
      childInner.className = "tree-children-inner";
      childInner.setAttribute("role", "group");

      if (isExpanded) {
        const children = state.dirCache.get(entry.path) || [];
        for (const child of children) {
          childInner.appendChild(createTreeItemElement(child, depth + 1));
        }
      }

      childWrap.appendChild(childInner);
      li.appendChild(childWrap);
    }

    return li;
  }

  // =========================================================================
  // Sidebar File Management (Context Menu, Create, Rename, Duplicate, Delete)
  // =========================================================================
  function getParentDirPath(filePath) {
    if (!filePath) return state.workspace ? state.workspace.path : "";
    let cleaned = filePath;
    while (
      cleaned.length > 1 &&
      (cleaned.endsWith("/") || cleaned.endsWith("\\")) &&
      !(cleaned.length === 3 && cleaned[1] === ":")
    ) {
      cleaned = cleaned.slice(0, -1);
    }
    const idx = Math.max(cleaned.lastIndexOf("/"), cleaned.lastIndexOf("\\"));
    if (idx === 2 && cleaned[1] === ":") {
      return cleaned.slice(0, 3);
    }
    if (idx === 0) {
      return cleaned.slice(0, 1);
    }
    return idx > 0 ? cleaned.slice(0, idx) : state.workspace?.path || "";
  }

  async function refreshSingleDirectory(dirPath) {
    if (!state.workspace || !dirPath) return;
    try {
      const entries = await fsAdapter.listDirectory(dirPath);
      state.dirCache.set(dirPath, entries);
      if (pathsEqual(dirPath, state.workspace.path)) {
        state.workspace.entries = entries;
      }
      renderFileTree();
    } catch {
      await refreshWorkspace();
    }
  }

  async function copyPathToClipboard(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      showSnackbar("Copied path to clipboard", { replace: true, duration: 1800 });
    } catch {
      showSnackbar("Could not copy path to clipboard", { isError: true });
    }
  }

  function closeContextMenu() {
    dom.contextMenu.hidden = true;
    dom.contextMenu.innerHTML = "";
    dom.btnWorkspaceSwitcher.setAttribute("aria-expanded", "false");
  }

  function openContextMenu(clientX, clientY, entry = null) {
    if (!state.workspace) return;
    closeContextMenu();

    const items = [];
    if (!entry) {
      // Right-click on empty sidebar space
      items.push(
        { label: "New File", action: () => openNamePrompt({ mode: "new-file", parentDir: state.workspace.path }) },
        { label: "New Folder", action: () => openNamePrompt({ mode: "new-folder", parentDir: state.workspace.path }) },
        { sep: true },
        { label: "Refresh Workspace", action: () => refreshWorkspace() }
      );
    } else if (entry.isDir) {
      items.push(
        { label: "New File", action: () => openNamePrompt({ mode: "new-file", parentDir: entry.path }) },
        { label: "New Folder", action: () => openNamePrompt({ mode: "new-folder", parentDir: entry.path }) },
        { sep: true },
        { label: "Rename", action: () => openNamePrompt({ mode: "rename", targetPath: entry.path, currentName: entry.name }) },
        { label: "Copy Path", action: () => copyPathToClipboard(entry.path) },
        { sep: true },
        { label: "Delete Folder", danger: true, action: () => openDeleteConfirm(entry) }
      );
    } else {
      const parentDir = getParentDirPath(entry.path);
      items.push(
        { label: "Rename", action: () => openNamePrompt({ mode: "rename", targetPath: entry.path, currentName: entry.name }) },
        { label: "Duplicate", action: () => handleDuplicateFile(entry) },
        { label: "Copy Path", action: () => copyPathToClipboard(entry.path) },
        { sep: true },
        { label: "New File", action: () => openNamePrompt({ mode: "new-file", parentDir }) },
        { label: "New Folder", action: () => openNamePrompt({ mode: "new-folder", parentDir }) },
        { sep: true },
        { label: "Delete File", danger: true, action: () => openDeleteConfirm(entry) }
      );
    }

    const fragment = document.createDocumentFragment();
    for (const item of items) {
      if (item.sep) {
        const sep = document.createElement("div");
        sep.className = "context-menu-sep";
        sep.setAttribute("role", "separator");
        fragment.appendChild(sep);
        continue;
      }
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `context-menu-item${item.danger ? " is-danger" : ""}`;
      btn.setAttribute("role", "menuitem");
      btn.textContent = item.label;
      btn.addEventListener("click", () => {
        closeContextMenu();
        item.action();
      });
      fragment.appendChild(btn);
    }

    dom.contextMenu.appendChild(fragment);
    dom.contextMenu.hidden = false;

    const menuRect = dom.contextMenu.getBoundingClientRect();
    const x = Math.min(clientX, window.innerWidth - menuRect.width - 12);
    const y = Math.min(clientY, window.innerHeight - menuRect.height - 12);
    dom.contextMenu.style.left = `${Math.max(8, x)}px`;
    dom.contextMenu.style.top = `${Math.max(8, y)}px`;
  }

  function openNamePrompt({ mode, parentDir, targetPath, currentName = "" }) {
    if (!state.workspace) {
      showSnackbar("Open a folder first.", { replace: true });
      return;
    }
    const targetParent = parentDir || state.workspace.path;
    const parentLabel = targetParent.split(/[\\/]/).pop() || state.workspace.name;
    state.namePrompt = { mode, parentDir: targetParent, targetPath, currentName };
    dom.newFileError.hidden = true;

    if (mode === "new-file") {
      dom.newFileTitle.textContent = "New file";
      dom.newFileParentHint.textContent = `Create a new file inside "${parentLabel}".`;
      dom.newFileFieldLabel.textContent = "File name";
      dom.inputNewFile.placeholder = "tasks.cpp";
      dom.inputNewFile.value = "";
      dom.btnNewFileSubmit.textContent = "Create";
    } else if (mode === "new-folder") {
      dom.newFileTitle.textContent = "New folder";
      dom.newFileParentHint.textContent = `Create a new folder inside "${parentLabel}".`;
      dom.newFileFieldLabel.textContent = "Folder name";
      dom.inputNewFile.placeholder = "components";
      dom.inputNewFile.value = "";
      dom.btnNewFileSubmit.textContent = "Create";
    } else {
      dom.newFileTitle.textContent = "Rename";
      dom.newFileParentHint.textContent = `Enter a new name for "${currentName}".`;
      dom.newFileFieldLabel.textContent = "New name";
      dom.inputNewFile.placeholder = currentName;
      dom.inputNewFile.value = currentName;
      dom.btnNewFileSubmit.textContent = "Rename";
    }

    dom.dialogNewFile.showModal();
    dom.inputNewFile.focus();
    if (mode === "rename") {
      const dotIdx = currentName.lastIndexOf(".");
      dom.inputNewFile.setSelectionRange(0, dotIdx > 0 ? dotIdx : currentName.length);
    }
  }

  function openDeleteConfirm(entry) {
    state.pendingDeleteEntry = entry;
    dom.deleteTitle.textContent = entry.isDir ? "Delete folder?" : "Delete file?";
    dom.deleteDesc.textContent = entry.isDir
      ? `Permanently delete folder "${entry.name}" and all files inside it?`
      : `Permanently delete "${entry.name}" from disk?`;
    dom.dialogDelete.showModal();
  }

  async function handleDuplicateFile(entry) {
    try {
      const created = await fsAdapter.duplicateFile(entry.path);
      const parentDir = getParentDirPath(entry.path);
      await refreshSingleDirectory(parentDir);
      refreshGitStatus().catch(() => {});
      await openFile(created.path, { targetPane: state.splitOpen ? state.activePane : "primary" });
      showSnackbar(`Duplicated as ${created.name}`, { replace: true });
    } catch (err) {
      showSnackbar(formatError(err), { isError: true, duration: 3500 });
    }
  }

  function updateTabsAfterRename(oldPath, newEntry) {
    const sep = isWindowsEnv(newEntry.path || oldPath) ? "\\" : "/";

    for (const tab of state.tabs) {
      if (tab.type !== "file") continue;
      if (pathsEqual(tab.path, oldPath)) {
        const oldName = tab.name;
        tab.path = newEntry.path;
        tab.name = newEntry.name;
        if (getFileExtension(oldName) !== getFileExtension(newEntry.name)) {
          tab.editorState = createTabEditorState(tab, "primary");
          if (tab.secondaryEditorState) {
            tab.secondaryEditorState = createTabEditorState(tab, "secondary");
          }
          if (pathsEqual(state.primaryTabPath, oldPath) && state.editorView) {
            state.editorView.setState(tab.editorState);
          }
          if (pathsEqual(state.secondaryTabPath, oldPath) && state.editorViewSecondary) {
            state.editorViewSecondary.setState(tab.secondaryEditorState);
          }
        }
      } else if (newEntry.isDir && isPathInside(tab.path, oldPath)) {
        const rel = getRelativePathFrom(tab.path, oldPath).replace(/[\\/]/g, sep);
        tab.path = `${newEntry.path}${newEntry.path.endsWith(sep) ? "" : sep}${rel}`;
      }
    }

    const remapPath = (p) => {
      if (!p) return p;
      if (pathsEqual(p, oldPath)) return newEntry.path;
      if (newEntry.isDir && isPathInside(p, oldPath)) {
        const rel = getRelativePathFrom(p, oldPath).replace(/[\\/]/g, sep);
        return `${newEntry.path}${newEntry.path.endsWith(sep) ? "" : sep}${rel}`;
      }
      return p;
    };

    state.primaryTabPath = remapPath(state.primaryTabPath);
    state.secondaryTabPath = remapPath(state.secondaryTabPath);
    state.activeTabPath = remapPath(state.activeTabPath);

    if (newEntry.isDir) {
      const nextExpanded = new Set();
      for (const dir of state.expandedDirs) {
        nextExpanded.add(remapPath(dir));
      }
      state.expandedDirs = nextExpanded;
      state.dirCache.delete(oldPath);
    }

    renderTabs();
    updateSplitHeaders();
    updateSaveAndStatusUI();
    persistSession();
  }

  function closeTabsForDeletedPath(deletedPath, isDir) {
    const affected = state.tabs
      .filter(
        (t) =>
          t.type === "file" &&
          (pathsEqual(t.path, deletedPath) || (isDir && isPathInside(t.path, deletedPath)))
      )
      .map((t) => t.path);

    for (const p of affected) {
      forceCloseTab(p);
    }
    if (isDir) {
      state.expandedDirs.delete(deletedPath);
      state.dirCache.delete(deletedPath);
    }
  }

  // =========================================================================
  // Global Workspace Search (Ctrl+Shift+F)
  // =========================================================================
  function setSidebarView(view, { focusInput = false, toggleIfActive = false } = {}) {
    const validView = view === "search" || view === "git" ? view : "explorer";
    if (toggleIfActive && state.sidebarOpen && state.sidebarView === validView) {
      setSidebarOpen(false);
      return;
    }

    state.sidebarView = validView;
    dom.sidebarExplorerView.hidden = validView !== "explorer";
    dom.sidebarSearchView.hidden = validView !== "search";
    dom.sidebarGitView.hidden = validView !== "git";

    if (!state.sidebarOpen) {
      setSidebarOpen(true);
    } else {
      updateRailSelectionUI();
    }

    if (validView === "search" && focusInput) {
      dom.inputGlobalSearch.focus();
      dom.inputGlobalSearch.select();
    } else if (validView === "git") {
      refreshGitStatus().catch(() => {});
    }
  }

  function scheduleGlobalSearch() {
    if (state.searchDebounceTimer !== null) {
      window.clearTimeout(state.searchDebounceTimer);
    }
    state.searchDebounceTimer = window.setTimeout(() => {
      state.searchDebounceTimer = null;
      runGlobalSearch();
    }, 220);
  }

  function highlightSearchPreview(preview, query, caseSensitive, useRegex) {
    if (!query) return escapeHtml(preview);
    try {
      const pattern = useRegex
        ? query
        : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(pattern, caseSensitive ? "g" : "gi");
      let out = "";
      let lastIndex = 0;
      let m;
      let safety = 0;
      while ((m = re.exec(preview)) !== null && safety++ < 20) {
        if (m[0].length === 0) {
          re.lastIndex++;
          continue;
        }
        out += escapeHtml(preview.slice(lastIndex, m.index));
        out += `<mark>${escapeHtml(m[0])}</mark>`;
        lastIndex = m.index + m[0].length;
      }
      out += escapeHtml(preview.slice(lastIndex));
      return out;
    } catch {
      return escapeHtml(preview);
    }
  }

  async function runGlobalSearch() {
    const reqId = ++state.searchRequestId;
    const query = dom.inputGlobalSearch.value.trim();

    if (!state.workspace) {
      dom.searchSummary.textContent = "Open a folder";
      dom.searchResults.innerHTML = `<div class="search-empty-state">Open a workspace folder to search across files.</div>`;
      return;
    }

    if (!query) {
      dom.searchSummary.textContent = "Type to search";
      dom.searchResults.innerHTML = "";
      return;
    }

    dom.searchSummary.textContent = "Searching…";
    try {
      const res = await fsAdapter.searchWorkspace(query, {
        caseSensitive: state.searchCaseSensitive,
        useRegex: state.searchRegex,
      });
      if (reqId !== state.searchRequestId) return;

      renderSearchResults(res, query);
    } catch (err) {
      if (reqId !== state.searchRequestId) return;
      dom.searchSummary.textContent = "Pattern error";
      dom.searchResults.innerHTML = `<div class="search-empty-state">${escapeHtml(formatError(err))}</div>`;
    }
  }

  function renderSearchResults(res, query) {
    dom.searchResults.innerHTML = "";
    const files = res.files || [];

    if (files.length === 0) {
      dom.searchSummary.textContent = "0 results";
      dom.searchResults.innerHTML = `<div class="search-empty-state">No matches found for "${escapeHtml(query)}".</div>`;
      return;
    }

    dom.searchSummary.textContent = res.truncated
      ? `${res.totalMatches}+ matches (${files.length} files)`
      : `${res.totalMatches} match${res.totalMatches === 1 ? "" : "es"} (${files.length} file${files.length === 1 ? "" : "s"})`;

    const fragment = document.createDocumentFragment();
    for (const group of files) {
      const collapsed = state.collapsedSearchGroups.has(group.filePath);
      const card = document.createElement("div");
      card.className = "search-group-card";

      const dirPart = group.relativePath.includes("/")
        ? group.relativePath.slice(0, group.relativePath.lastIndexOf("/"))
        : "";

      const header = document.createElement("button");
      header.type = "button";
      header.className = "search-group-header";
      header.setAttribute("aria-expanded", String(!collapsed));
      header.innerHTML = `
        <span class="search-group-chevron">${ICONS.chevron}</span>
        <span class="tree-icon is-file">${getFileIconHtml(group.name)}</span>
        <span class="search-group-meta">
          <span class="search-group-name"></span>
          ${dirPart ? `<span class="search-group-dir"></span>` : ""}
        </span>
        <span class="search-group-count">${group.matches.length}</span>
      `;
      header.querySelector(".search-group-name").textContent = group.name;
      if (dirPart) {
        header.querySelector(".search-group-dir").textContent = dirPart;
      }

      const list = document.createElement("ul");
      list.className = "search-match-list";
      list.hidden = collapsed;

      header.addEventListener("click", () => {
        const nowCollapsed = !list.hidden;
        list.hidden = nowCollapsed;
        header.setAttribute("aria-expanded", String(!nowCollapsed));
        if (nowCollapsed) state.collapsedSearchGroups.add(group.filePath);
        else state.collapsedSearchGroups.delete(group.filePath);
      });

      for (const match of group.matches) {
        const li = document.createElement("li");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "search-match-btn";
        btn.title = `${group.relativePath}:${match.line}:${match.column}`;
        btn.innerHTML = `
          <span class="search-match-line">${match.line}</span>
          <span class="search-match-preview">${highlightSearchPreview(
            match.preview,
            query,
            state.searchCaseSensitive,
            state.searchRegex
          )}</span>
        `;
        btn.addEventListener("click", () => {
          openFileAndJump(group.filePath, match.line, match.column);
          if (window.innerWidth <= 768) {
            setSidebarOpen(false);
          }
        });
        li.appendChild(btn);
        list.appendChild(li);
      }

      card.appendChild(header);
      card.appendChild(list);
      fragment.appendChild(card);
    }

    dom.searchResults.appendChild(fragment);
  }

  async function openFileAndJump(filePath, line, column) {
    const targetPane = state.splitOpen ? state.activePane : "primary";
    const opened = await openFile(filePath, { targetPane });
    if (!opened) return;
    requestAnimationFrame(() => {
      const view = targetPane === "secondary" ? state.editorViewSecondary : state.editorView;
      if (view && typeof jumpToLine === "function") {
        jumpToLine(view, line, column);
      }
    });
  }

  // =========================================================================
  // Split Editor View (Side-by-Side Panes + Live Sync + Draggable Splitter)
  // =========================================================================
  function getActiveEditorView() {
    if (state.splitOpen && state.activePane === "secondary") {
      return state.editorViewSecondary;
    }
    return state.editorView;
  }

  function setActivePane(pane) {
    const nextPane = pane === "secondary" && state.splitOpen ? "secondary" : "primary";
    state.activePane = nextPane;
    dom.panePrimary.dataset.active = String(nextPane === "primary");
    dom.paneSecondary.dataset.active = String(nextPane === "secondary");

    state.activeTabPath = nextPane === "secondary" ? state.secondaryTabPath : state.primaryTabPath;
    renderTabs();
    renderFileTree();
    updateSplitHeaders();
    updateSaveAndStatusUI();
  }

  function updateSplitHeaders() {
    dom.panePrimaryHeader.hidden = !state.splitOpen;

    const pTab = state.tabs.find((t) => t.path === state.primaryTabPath);
    dom.panePrimaryTitle.textContent = pTab ? pTab.name : "No file open";
    dom.panePrimaryDirty.hidden = !(pTab && pTab.dirty);

    const sTab = state.tabs.find((t) => t.path === state.secondaryTabPath);
    dom.paneSecondaryTitle.textContent = sTab ? sTab.name : "Secondary Pane";
    dom.paneSecondaryDirty.hidden = !(sTab && sTab.dirty);

    if (state.splitOpen && !sTab) {
      renderSecondaryTabPicker();
    }
  }

  function renderSecondaryTabPicker() {
    dom.secondaryTabPicker.innerHTML = "";
    const fileTabs = state.tabs.filter((t) => t.type === "file");
    if (fileTabs.length === 0) return;

    for (const tab of fileTabs) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "secondary-tab-chip";
      chip.textContent = tab.name;
      chip.addEventListener("click", () => {
        setActivePane("secondary");
        activateTab(tab.path, { pane: "secondary" });
      });
      dom.secondaryTabPicker.appendChild(chip);
    }
  }

  function applySplitRatio() {
    if (!state.splitOpen) {
      dom.panePrimary.style.flex = "";
      dom.paneSecondary.style.flex = "";
      return;
    }
    const pct = Math.max(20, Math.min(80, state.splitRatio * 100));
    dom.panePrimary.style.flex = `0 0 ${pct.toFixed(2)}%`;
    dom.paneSecondary.style.flex = "1 1 0";
  }

  function toggleSplitEditor(forceState) {
    const nextOpen = typeof forceState === "boolean" ? forceState : !state.splitOpen;
    if (nextOpen === state.splitOpen) return;

    state.splitOpen = nextOpen;
    dom.editorViewport.dataset.split = String(nextOpen);
    dom.btnToggleSplit.setAttribute("aria-pressed", String(nextOpen));
    dom.splitResizer.hidden = !nextOpen;
    dom.paneSecondary.hidden = !nextOpen;

    if (nextOpen) {
      applySplitRatio();
      // Pick an alternate open file tab for the secondary pane if available, else show active file
      const fileTabs = state.tabs.filter((t) => t.type === "file");
      const otherFile = fileTabs.find((t) => t.path !== state.primaryTabPath);
      const initialSecondary = otherFile || fileTabs[0] || null;
      if (initialSecondary) {
        activateTab(initialSecondary.path, { pane: "secondary", focus: false });
      } else {
        state.secondaryTabPath = null;
        dom.editorHostSecondary.hidden = true;
        dom.secondaryEmpty.hidden = false;
      }
      setActivePane(state.activePane);
    } else {
      if (state.editorViewSecondary && state.secondaryTabPath) {
        const prevSec = state.tabs.find((t) => t.path === state.secondaryTabPath);
        if (prevSec && prevSec.type === "file") {
          prevSec.secondaryEditorState = state.editorViewSecondary.state;
        }
      }
      if (state.editorViewSecondary) {
        state.editorViewSecondary.destroy();
        state.editorViewSecondary = null;
      }
      state.secondaryTabPath = null;
      applySplitRatio();
      setActivePane("primary");
    }

    updateSplitHeaders();
    window.setTimeout(fitTerminal, 120);
  }

  function setupSplitResizer() {
    let dragging = false;

    const updateRatioFromX = (clientX) => {
      const rect = dom.editorViewport.getBoundingClientRect();
      if (rect.width <= 460) return;
      const minPx = 220;
      const clampedX = Math.max(minPx, Math.min(rect.width - minPx, clientX - rect.left));
      state.splitRatio = clampedX / rect.width;
      applySplitRatio();
    };

    const onMove = (e) => {
      if (!dragging) return;
      updateRatioFromX(e.clientX);
    };

    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      dom.splitResizer.classList.remove("is-dragging");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    dom.splitResizer.addEventListener("pointerdown", (e) => {
      if (!state.splitOpen) return;
      e.preventDefault();
      dragging = true;
      dom.splitResizer.classList.add("is-dragging");
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });

    dom.splitResizer.addEventListener("keydown", (e) => {
      if (!state.splitOpen) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        state.splitRatio = Math.max(0.25, Math.min(0.75, state.splitRatio + (e.key === "ArrowRight" ? 0.04 : -0.04)));
        applySplitRatio();
      }
    });
  }

  // =========================================================================
  // Tabs (Files + Native Settings Tab) & CodeMirror 6 Editor Management
  // =========================================================================
  function getActiveTab() {
    return state.tabs.find((t) => t.path === state.activeTabPath) || null;
  }

  function openSettingsTab() {
    const existing = state.tabs.find((t) => t.path === SETTINGS_TAB_PATH);
    if (existing) {
      activateTab(SETTINGS_TAB_PATH, { pane: "primary" });
      return;
    }

    state.tabs.push({
      type: "settings",
      path: SETTINGS_TAB_PATH,
      name: "Settings",
      dirty: false,
    });
    hideEditorError();
    activateTab(SETTINGS_TAB_PATH, { pane: "primary" });
    if (window.innerWidth <= 768) {
      setSidebarOpen(false);
    }
  }

  function createTabEditorState(tab, pane = "primary") {
    const customSyntax = state.activeDynamicTheme ? state.activeDynamicTheme.syntax : null;
    const { languageName, extensions } = createEditorExtensions({
      filename: tab.name,
      mode: state.settings.mode,
      palette: VALID_PALETTES.includes(state.settings.palette) ? state.settings.palette : "cobalt",
      customSyntax,
      onSave: () => saveActiveFile(),
      onFormat: () => formatActiveFile(),
      onDocChange: (newContent, meta = {}) => {
        tab.currentContent = newContent;
        const wasDirty = tab.dirty;
        tab.dirty = tab.currentContent !== tab.savedContent;

        // Live sync across split panes when the same file is open in both panes
        if (
          !meta.isSiblingSync &&
          meta.changes &&
          state.splitOpen &&
          state.primaryTabPath === tab.path &&
          state.secondaryTabPath === tab.path
        ) {
          const siblingView =
            meta.view === state.editorView ? state.editorViewSecondary : state.editorView;
          if (siblingView && siblingView.state.doc.toString() !== newContent) {
            siblingView.dispatch({
              changes: meta.changes.toJSON(),
              annotations: syncFromSiblingAnnotation.of(true),
            });
          }
        }

        if (wasDirty !== tab.dirty) {
          renderTabs();
          renderFileTree();
          updateSplitHeaders();
          updateSaveAndStatusUI();
        }
        if (tab.dirty && state.settings.autosave) {
          scheduleAutosave(tab);
        } else if (!tab.dirty) {
          clearAutosaveTimer(tab.path);
        }
      },
      onCursorChange: (cursor) => {
        tab.cursor = cursor;
        const isCurrentPane =
          (pane === "primary" && state.activePane === "primary" && state.primaryTabPath === tab.path) ||
          (pane === "secondary" && state.activePane === "secondary" && state.secondaryTabPath === tab.path);
        if (isCurrentPane) {
          dom.statusCursor.textContent = `Ln ${cursor.line}, Col ${cursor.col}`;
        }
      },
    });

    tab.languageName = languageName;
    return EditorState.create({
      doc: tab.currentContent,
      extensions,
    });
  }

  async function openFile(path, { silentError = false, targetPane = null } = {}) {
    const pane = targetPane || (state.splitOpen ? state.activePane : "primary");
    const existing = state.tabs.find((t) => pathsEqual(t.path, path));
    if (existing) {
      activateTab(existing.path, { pane });
      return true;
    }

    const fileName = path.split(/[\\/]/).pop() || path;
    const ext = getFileExtension(fileName);
    if (ext && BINARY_EXTS.has(ext)) {
      if (!silentError) {
        showEditorError(
          `"${fileName}" is a binary file (.${ext}) and cannot be opened in the text editor.`
        );
      }
      return false;
    }

    try {
      const file = await fsAdapter.readFile(path);
      if (file.content.indexOf("\u0000") !== -1) {
        if (!silentError) {
          showEditorError(`"${file.name}" appears to be a binary file and cannot be edited as plain text.`);
        }
        return false;
      }
      const tab = {
        type: "file",
        path: file.path,
        name: file.name,
        savedContent: file.content,
        currentContent: file.content,
        dirty: false,
        saving: false,
        languageName: "Plain Text",
        cursor: { line: 1, col: 1, lines: 1 },
        editorState: null,
        secondaryEditorState: null,
      };
      tab.editorState = createTabEditorState(tab, "primary");

      state.tabs.push(tab);
      hideEditorError();
      activateTab(tab.path, { pane });
      runDiagnosticsForFile(tab.path).catch(() => {});
      return true;
    } catch (err) {
      if (!silentError) {
        showEditorError(formatError(err));
      }
      return false;
    }
  }

  function activateTab(path, { pane = null, focus = true } = {}) {
    const nextTab = state.tabs.find((t) => t.path === path);
    // Settings tab always displays in the primary pane
    const targetPane =
      nextTab && (nextTab.type === "settings" || nextTab.type === "diff")
        ? "primary"
        : pane || (state.splitOpen ? state.activePane : "primary");

    if (targetPane === "secondary" && state.splitOpen) {
      // Save outgoing secondary state
      if (state.editorViewSecondary && state.secondaryTabPath) {
        const prevSec = state.tabs.find((t) => t.path === state.secondaryTabPath);
        if (prevSec && prevSec.type === "file") {
          prevSec.secondaryEditorState = state.editorViewSecondary.state;
        }
      }

      if (!nextTab || nextTab.type !== "file") {
        state.secondaryTabPath = null;
        if (state.editorViewSecondary) {
          state.editorViewSecondary.destroy();
          state.editorViewSecondary = null;
        }
        dom.editorHostSecondary.hidden = true;
        dom.secondaryEmpty.hidden = false;
        if (state.activePane === "secondary") {
          state.activeTabPath = null;
        }
        renderBreadcrumbs("secondary");
        renderTabs();
        renderFileTree();
        updateSplitHeaders();
        updateSaveAndStatusUI();
        return;
      }

      const switched = state.secondaryTabPath !== nextTab.path;
      state.secondaryTabPath = nextTab.path;
      if (focus) {
        state.activePane = "secondary";
        dom.panePrimary.dataset.active = "false";
        dom.paneSecondary.dataset.active = "true";
        state.activeTabPath = nextTab.path;
      }

      // Ensure secondary state exists and reflects latest buffer content
      if (
        !nextTab.secondaryEditorState ||
        nextTab.secondaryEditorState.doc.toString() !== nextTab.currentContent
      ) {
        nextTab.secondaryEditorState = createTabEditorState(nextTab, "secondary");
      }

      dom.secondaryEmpty.hidden = true;
      dom.editorHostSecondary.hidden = false;

      if (!state.editorViewSecondary) {
        state.editorViewSecondary = new EditorView({
          state: nextTab.secondaryEditorState,
          parent: dom.editorHostSecondary,
        });
      } else if (switched) {
        dom.editorHostSecondary.classList.add("is-switching");
        state.editorViewSecondary.setState(nextTab.secondaryEditorState);
        requestAnimationFrame(() => {
          dom.editorHostSecondary.classList.remove("is-switching");
        });
      }
      if (focus && !state.restoringSession) {
        state.editorViewSecondary.focus();
      }

      const cachedSecDiag = state.diagnosticsByFile.get(nextTab.path);
      if (cachedSecDiag && typeof applyDiagnostics === "function") {
        applyDiagnostics(state.editorViewSecondary, cachedSecDiag);
      }

      renderBreadcrumbs("secondary");
      renderTabs();
      renderFileTree();
      updateSplitHeaders();
      updateSaveAndStatusUI();
      persistSession();
      return;
    }

    // Primary pane activation
    if (state.editorView && state.primaryTabPath) {
      const prevTab = state.tabs.find((t) => t.path === state.primaryTabPath);
      if (prevTab && prevTab.type === "file") {
        prevTab.editorState = state.editorView.state;
      }
    }

    if (!nextTab) {
      state.primaryTabPath = null;
      if (state.activePane === "primary") {
        state.activeTabPath = null;
      }
      if (state.editorView) {
        state.editorView.destroy();
        state.editorView = null;
      }
      dom.editorHost.hidden = true;
      dom.diffPane.hidden = true;
      dom.settingsPane.hidden = true;
      dom.editorEmpty.hidden = false;
      renderBreadcrumbs("primary");
      renderTabs();
      renderFileTree();
      updateSplitHeaders();
      updateSaveAndStatusUI();
      persistSession();
      return;
    }

    const switched = state.primaryTabPath !== nextTab.path;
    state.primaryTabPath = nextTab.path;
    state.activePane = "primary";
    state.activeTabPath = nextTab.path;
    dom.panePrimary.dataset.active = "true";
    dom.paneSecondary.dataset.active = "false";
    hideEditorError();
    dom.editorEmpty.hidden = true;

    if (nextTab.type === "settings") {
      dom.editorHost.hidden = true;
      dom.diffPane.hidden = true;
      dom.settingsPane.hidden = false;
      renderSettingsUI();
    } else if (nextTab.type === "diff") {
      dom.editorHost.hidden = true;
      dom.settingsPane.hidden = true;
      dom.diffPane.hidden = false;
      renderDiffPane(nextTab);
    } else {
      dom.settingsPane.hidden = true;
      dom.diffPane.hidden = true;
      dom.editorHost.hidden = false;

      if (!nextTab.editorState || nextTab.editorState.doc.toString() !== nextTab.currentContent) {
        nextTab.editorState = createTabEditorState(nextTab, "primary");
      }

      if (!state.editorView) {
        state.editorView = new EditorView({
          state: nextTab.editorState,
          parent: dom.editorHost,
        });
      } else if (switched) {
        dom.editorHost.classList.add("is-switching");
        state.editorView.setState(nextTab.editorState);
        requestAnimationFrame(() => {
          dom.editorHost.classList.remove("is-switching");
        });
      }
      if (focus && !state.restoringSession) {
        state.editorView.focus();
      }
      const cachedDiag = state.diagnosticsByFile.get(nextTab.path);
      if (cachedDiag && typeof applyDiagnostics === "function") {
        applyDiagnostics(state.editorView, cachedDiag);
      }
    }

    renderBreadcrumbs("primary");
    renderTabs();
    renderFileTree();
    updateSplitHeaders();
    updateSaveAndStatusUI();
    persistSession();
  }

  async function saveTab(tab, { silent = false } = {}) {
    if (!tab || tab.type !== "file") return false;
    clearAutosaveTimer(tab.path);

    try {
      if (state.activePane === "secondary" && state.editorViewSecondary && state.secondaryTabPath === tab.path) {
        tab.currentContent = state.editorViewSecondary.state.doc.toString();
      } else if (state.editorView && state.primaryTabPath === tab.path) {
        tab.currentContent = state.editorView.state.doc.toString();
      }
      tab.saving = true;
      if (state.activeTabPath === tab.path) {
        updateSaveAndStatusUI();
      }

      const contentToWrite = tab.currentContent;
      await fsAdapter.writeFile(tab.path, contentToWrite);

      tab.saving = false;
      tab.savedContent = contentToWrite;
      tab.dirty = tab.currentContent !== tab.savedContent;

      renderTabs();
      updateSplitHeaders();
      updateSaveAndStatusUI();
      refreshGitStatus().catch(() => {});
      runDiagnosticsForFile(tab.path).catch(() => {});

      if (!silent) {
        showSnackbar(`Saved ${tab.name}`, { replace: true });
      }
      return true;
    } catch (err) {
      tab.saving = false;
      updateSaveAndStatusUI();
      showSnackbar(`Save failed: ${formatError(err)}`, { isError: true, duration: 4000 });
      return false;
    }
  }

  async function saveActiveFile() {
    const active = getActiveTab();
    if (!active || active.type !== "file") return;
    await saveTab(active, { silent: false });
  }

  function requestCloseTab(path) {
    const tab = state.tabs.find((t) => t.path === path);
    if (!tab) return;

    if (tab.type === "file" && tab.dirty) {
      state.pendingClosePath = path;
      dom.unsavedDesc.textContent = `"${tab.name}" has unsaved changes. Save before closing?`;
      dom.dialogUnsaved.showModal();
      return;
    }

    forceCloseTab(path);
  }

  function forceCloseTab(path) {
    clearAutosaveTimer(path);
    const idx = state.tabs.findIndex((t) => t.path === path);
    if (idx === -1) return;

    const wasPrimary = state.primaryTabPath === path;
    const wasSecondary = state.secondaryTabPath === path;
    state.tabs.splice(idx, 1);

    if (wasSecondary && state.splitOpen) {
      const nextFile = state.tabs.find((t) => t.type === "file" && t.path !== state.primaryTabPath) || null;
      activateTab(nextFile ? nextFile.path : null, {
        pane: "secondary",
        focus: state.activePane === "secondary",
      });
    }

    if (wasPrimary) {
      const next = state.tabs[idx] || state.tabs[idx - 1] || null;
      activateTab(next ? next.path : null, {
        pane: "primary",
        focus: state.activePane === "primary",
      });
    } else {
      renderTabs();
      renderFileTree();
      updateSplitHeaders();
      updateSaveAndStatusUI();
      persistSession();
    }
  }

  function cycleTab(direction = 1) {
    if (state.tabs.length <= 1) return;
    const idx = state.tabs.findIndex((t) => t.path === state.activeTabPath);
    const nextIdx = (idx + direction + state.tabs.length) % state.tabs.length;
    activateTab(state.tabs[nextIdx].path);
  }

  // =========================================================================
  // Pill Tab Bar Rendering & Spring Sliding Indicator
  // =========================================================================
  function renderTabs() {
    const existingPills = dom.tabList.querySelectorAll(".tab-pill");
    existingPills.forEach((node) => node.remove());

    dom.tabsPlaceholder.hidden = state.tabs.length > 0;

    const fragment = document.createDocumentFragment();
    for (const tab of state.tabs) {
      const isSelected = tab.path === state.activeTabPath;
      const pill = document.createElement("div");
      pill.className = "tab-pill";
      pill.setAttribute("role", "tab");
      pill.setAttribute("tabindex", isSelected ? "0" : "-1");
      pill.setAttribute("aria-selected", String(isSelected));
      pill.setAttribute(
        "aria-label",
        tab.dirty ? `${tab.name}, unsaved changes` : tab.name
      );
      pill.dataset.path = tab.path;
      pill.title =
        tab.type === "settings"
          ? "Settings"
          : tab.type === "diff"
            ? tab.diffData?.relativePath || tab.name
            : tab.path;

      const iconSpan = document.createElement("span");
      iconSpan.className = "tab-icon";
      if (tab.type === "settings") {
        iconSpan.innerHTML = ICONS.gear;
      } else if (tab.type === "diff") {
        iconSpan.innerHTML = ICONS.diff;
      } else {
        iconSpan.innerHTML = getFileIconHtml(tab.name);
      }
      pill.appendChild(iconSpan);

      const titleSpan = document.createElement("span");
      titleSpan.className = "tab-title";
      titleSpan.textContent = tab.name;
      pill.appendChild(titleSpan);

      if (tab.dirty) {
        const dot = document.createElement("span");
        dot.className = "tab-dirty";
        dot.setAttribute("aria-hidden", "true");
        dot.title = "Unsaved changes";
        pill.appendChild(dot);
      }

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "tab-close";
      closeBtn.setAttribute("aria-label", `Close ${tab.name}`);
      closeBtn.title = `Close ${tab.name} (Ctrl+W)`;
      closeBtn.innerHTML = ICONS.close;
      closeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        requestCloseTab(tab.path);
      });
      pill.appendChild(closeBtn);

      pill.addEventListener("click", () => activateTab(tab.path));
      // Prevent browser autoscroll icon on middle-click and close tab cleanly
      pill.addEventListener("mousedown", (e) => {
        if (e.button === 1) {
          e.preventDefault();
        }
      });
      pill.addEventListener("auxclick", (e) => {
        if (e.button === 1) {
          e.preventDefault();
          requestCloseTab(tab.path);
        }
      });
      pill.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activateTab(tab.path);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          cycleTab(1);
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          cycleTab(-1);
        }
      });

      fragment.appendChild(pill);
    }

    dom.tabList.appendChild(fragment);
    requestAnimationFrame(positionTabIndicator);
  }

  function positionTabIndicator() {
    const activePill = dom.tabList.querySelector('.tab-pill[aria-selected="true"]');
    if (!activePill) {
      dom.tabIndicator.classList.remove("is-visible");
      return;
    }

    activePill.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });

    const left = activePill.offsetLeft;
    const width = activePill.offsetWidth;
    dom.tabIndicator.style.width = `${width}px`;
    dom.tabIndicator.style.transform = `translateX(${left}px)`;
    dom.tabIndicator.classList.add("is-visible");
  }

  function updateSaveAndStatusUI() {
    const active = getActiveTab();
    const settingsActive = Boolean(active && active.type === "settings");
    dom.btnOpenSettings.setAttribute("aria-pressed", String(settingsActive));

    const runnable = isRunnableFile(active);
    dom.btnRun.classList.toggle("is-runnable", runnable);

    if (!active) {
      dom.btnSave.disabled = true;
      dom.btnSave.classList.remove("is-dirty", "is-saving");
      dom.btnSaveLabel.textContent = "Saved";
      dom.statusPath.textContent = state.workspace ? state.workspace.path : "Ready";
      dom.statusDirty.hidden = true;
      dom.statusCursor.hidden = false;
      dom.statusCursor.textContent = "Ln 1, Col 1";
      dom.statusLang.textContent = "Plain Text";
      dom.statusEncoding.hidden = false;
      document.title = "Material IDE";
      return;
    }

    if (active.type === "settings") {
      dom.btnSave.disabled = true;
      dom.btnSave.classList.remove("is-dirty", "is-saving");
      dom.btnSaveLabel.textContent = "Saved";
      dom.btnSave.setAttribute("aria-label", "Settings save automatically");
      dom.statusPath.textContent = "Preferences";
      dom.statusDirty.hidden = true;
      dom.statusCursor.hidden = true;
      dom.statusLang.textContent = `${getActiveThemeLabel()} · ${state.settings.mode === "dark" ? "Dark" : "Light"}`;
      dom.statusEncoding.hidden = true;
      document.title = "Settings — Material IDE";
      return;
    }

    if (active.type === "diff") {
      dom.btnSave.disabled = true;
      dom.btnSave.classList.remove("is-dirty", "is-saving");
      dom.btnSaveLabel.textContent = "Saved";
      dom.statusPath.textContent = active.filePath || active.name;
      dom.statusDirty.hidden = true;
      dom.statusCursor.hidden = true;
      dom.statusLang.textContent = "Git Diff";
      dom.statusEncoding.hidden = true;
      document.title = `${active.name} — Material IDE`;
      return;
    }

    dom.btnSave.disabled = false;
    dom.btnSave.classList.toggle("is-saving", Boolean(active.saving));
    dom.btnSave.classList.toggle("is-dirty", !active.saving && active.dirty);
    dom.btnSaveLabel.textContent = active.saving ? "Saving…" : active.dirty ? "Save" : "Saved";
    dom.btnSave.setAttribute(
      "aria-label",
      active.dirty ? `Save changes to ${active.name}` : `${active.name} is saved`
    );

    dom.statusPath.textContent = active.path;
    dom.statusDirty.hidden = !active.dirty;
    dom.statusCursor.hidden = false;
    dom.statusCursor.textContent = `Ln ${active.cursor.line}, Col ${active.cursor.col}`;
    dom.statusLang.textContent = active.languageName;
    dom.statusEncoding.hidden = false;
    document.title = `${active.dirty ? "● " : ""}${active.name} — Material IDE`;
  }

  function showEditorError(message) {
    dom.editorHost.hidden = true;
    dom.diffPane.hidden = true;
    dom.settingsPane.hidden = true;
    dom.editorEmpty.hidden = true;
    dom.editorError.hidden = false;
    dom.editorErrorMsg.textContent = message;
  }

  function hideEditorError() {
    dom.editorError.hidden = true;
  }

  function formatError(err) {
    if (!err) return "An unexpected error occurred.";
    if (typeof err === "string") return err;
    return err.message || String(err);
  }

  // =========================================================================
  // Session Restore on Startup
  // =========================================================================
  async function expandAncestorsForFile(filePath) {
    if (!state.workspace) return;
    const root = state.workspace.path;
    if (!isPathInside(filePath, root)) return;

    const sep = isWindowsEnv(root) ? "\\" : "/";
    const rel = getRelativePathFrom(filePath, root);
    const parts = rel.split(/[\\/]/).filter(Boolean);
    parts.pop(); // Remove filename

    let current = root;
    for (const part of parts) {
      current = `${current.endsWith("/") || current.endsWith("\\") ? current : `${current}${sep}`}${part}`;
      if (!state.dirCache.has(current)) {
        try {
          const entries = await fsAdapter.listDirectory(current);
          state.dirCache.set(current, entries);
        } catch {
          break;
        }
      }
      state.expandedDirs.add(current);
    }
  }

  async function restoreLastSession() {
    const saved = loadSession();
    if (!saved) return;

    state.restoringSession = true;
    let workspaceRestored = false;

    try {
      if (saved.isDemo) {
        await handleOpenDemoWorkspace({ silent: true, openDefaults: false });
        workspaceRestored = Boolean(state.workspace);
      } else if (saved.workspacePath && fsAdapter.mode === "tauri") {
        try {
          const folder = await fsAdapter.openFolderPath(saved.workspacePath);
          if (folder) {
            await loadWorkspace(folder, { silent: true });
            workspaceRestored = true;
          }
        } catch {
          // Last workspace folder no longer exists or is unreadable; clear stale path cleanly
          state.workspace = null;
          showSnackbar("Previous workspace folder is no longer available.", { duration: 3200 });
        }
      }

      if (workspaceRestored && saved.openTabs.length > 0) {
        for (const tabPath of saved.openTabs) {
          if (tabPath === SETTINGS_TAB_PATH) {
            state.tabs.push({
              type: "settings",
              path: SETTINGS_TAB_PATH,
              name: "Settings",
              dirty: false,
            });
          } else {
            const opened = await openFile(tabPath, { silentError: true });
            if (opened) {
              await expandAncestorsForFile(tabPath);
            }
          }
        }

        const restoredActive = saved.activeTab
          ? state.tabs.find((t) => pathsEqual(t.path, saved.activeTab))
          : null;
        if (restoredActive) {
          activateTab(restoredActive.path);
        } else if (state.tabs.length > 0) {
          activateTab(state.tabs[0].path);
        }
      } else if (saved.openTabs.includes(SETTINGS_TAB_PATH)) {
        openSettingsTab();
      }
    } catch {
      // Never crash startup on corrupt/inaccessible session state; fall back to empty state
      state.workspace = null;
      state.tabs = [];
      state.activeTabPath = null;
    } finally {
      state.restoringSession = false;
      renderTabs();
      renderFileTree();
      updateSaveAndStatusUI();
      persistSession();
    }
  }

  // =========================================================================
  // Event Wiring
  // =========================================================================
  dom.btnOpenSettings.addEventListener("click", openSettingsTab);
  dom.btnModeDark.addEventListener("click", () => updateSettings({ mode: "dark" }));
  dom.btnModeLight.addEventListener("click", () => updateSettings({ mode: "light" }));

  dom.switchAutosave.addEventListener("click", () => {
    updateSettings({ autosave: !state.settings.autosave });
  });

  dom.autosaveDelayGroup.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-delay-option]");
    if (!btn || btn.disabled) return;
    const delay = Number(btn.dataset.delayOption);
    if (VALID_DELAYS.includes(delay)) {
      updateSettings({ autosaveDelay: delay });
    }
  });

  // Terminal controls
  dom.btnToggleTerminal.addEventListener("click", () => openDrawerTab("terminal"));
  dom.btnTerminalClose.addEventListener("click", () => setTerminalOpen(false));
  dom.btnTerminalClear.addEventListener("click", () => {
    if (state.terminalInstance) {
      state.terminalInstance.clear();
      if (fsAdapter.mode !== "tauri") writeMockPrompt();
    }
  });
  dom.btnTerminalRestart.addEventListener("click", () => {
    spawnTerminalSession({ forceRestart: true });
  });
  setupTerminalResizeHandle();

  // Command Palette modal controls
  dom.btnPaletteMode.addEventListener("click", () => {
    const next = state.paletteMode === "files" ? "commands" : "files";
    openPalette(next);
  });

  dom.inputPalette.addEventListener("input", () => {
    state.paletteSelectedIdx = 0;
    renderPaletteResults(dom.inputPalette.value);
  });

  dom.inputPalette.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setPaletteSelection(state.paletteSelectedIdx + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setPaletteSelection(state.paletteSelectedIdx - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      executePaletteItem(state.paletteSelectedIdx);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closePalette();
    }
  });

  // Close palette when clicking backdrop scrim
  dom.dialogPalette.addEventListener("click", (e) => {
    if (e.target === dom.dialogPalette) {
      closePalette();
    }
  });

  // Dialogs: Unsaved Changes & New File
  dom.btnUnsavedCancel.addEventListener("click", () => {
    state.pendingClosePath = null;
    dom.dialogUnsaved.close();
  });

  dom.btnUnsavedDiscard.addEventListener("click", () => {
    const path = state.pendingClosePath;
    state.pendingClosePath = null;
    dom.dialogUnsaved.close();
    if (path) forceCloseTab(path);
  });

  dom.btnUnsavedSave.addEventListener("click", async () => {
    const path = state.pendingClosePath;
    state.pendingClosePath = null;
    dom.dialogUnsaved.close();
    if (!path) return;
    const tab = state.tabs.find((t) => t.path === path);
    if (tab && (await saveTab(tab))) {
      forceCloseTab(path);
    }
  });

  function openNewFileDialog() {
    openNamePrompt({ mode: "new-file", parentDir: state.workspace?.path });
  }

  dom.btnNewFileCancel.addEventListener("click", () => {
    state.namePrompt = null;
    dom.dialogNewFile.close();
  });

  dom.formNewFile.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.workspace || !state.namePrompt) return;
    const { mode, parentDir, targetPath } = state.namePrompt;
    const name = dom.inputNewFile.value.trim();

    try {
      if (mode === "new-file") {
        const entry = await fsAdapter.createFile(parentDir, name);
        dom.dialogNewFile.close();
        state.expandedDirs.add(parentDir);
        await refreshSingleDirectory(parentDir);
        refreshGitStatus().catch(() => {});
        await openFile(entry.path, { targetPane: state.splitOpen ? state.activePane : "primary" });
        showSnackbar(`Created ${entry.name}`, { replace: true });
      } else if (mode === "new-folder") {
        const entry = await fsAdapter.createFolder(parentDir, name);
        dom.dialogNewFile.close();
        state.expandedDirs.add(parentDir);
        await refreshSingleDirectory(parentDir);
        showSnackbar(`Created folder "${entry.name}"`, { replace: true });
      } else if (mode === "rename") {
        const renamed = await fsAdapter.renamePath(targetPath, name);
        dom.dialogNewFile.close();
        const affectedParent = getParentDirPath(targetPath);
        updateTabsAfterRename(targetPath, renamed);
        await refreshSingleDirectory(affectedParent);
        refreshGitStatus().catch(() => {});
        showSnackbar(`Renamed to "${renamed.name}"`, { replace: true });
      }
      state.namePrompt = null;
    } catch (err) {
      dom.newFileError.textContent = formatError(err);
      dom.newFileError.hidden = false;
    }
  });

  // Delete confirmation dialog
  dom.btnDeleteCancel.addEventListener("click", () => {
    state.pendingDeleteEntry = null;
    dom.dialogDelete.close();
  });

  dom.btnDeleteConfirm.addEventListener("click", async () => {
    const target = state.pendingDeleteEntry;
    state.pendingDeleteEntry = null;
    dom.dialogDelete.close();
    if (!target) return;

    try {
      const parentDir = getParentDirPath(target.path);
      await fsAdapter.deletePath(target.path);
      closeTabsForDeletedPath(target.path, target.isDir);
      await refreshSingleDirectory(parentDir);
      refreshGitStatus().catch(() => {});
      showSnackbar(`Deleted "${target.name}"`, { replace: true });
    } catch (err) {
      showSnackbar(formatError(err), { isError: true, duration: 4000 });
    }
  });

  // Right-click on empty sidebar file tree space
  dom.treeScroll.addEventListener("contextmenu", (e) => {
    if (e.target.closest(".tree-row")) return;
    if (!state.workspace) return;
    e.preventDefault();
    openContextMenu(e.clientX, e.clientY, null);
  });

  window.addEventListener("pointerdown", (e) => {
    if (!dom.contextMenu.hidden && !dom.contextMenu.contains(e.target)) {
      closeContextMenu();
    }
  });
  window.addEventListener("blur", closeContextMenu);

  // Navigation Rail & Workspace Switcher & Resizable Sidebar
  dom.railExplorer.addEventListener("click", () => setSidebarView("explorer", { toggleIfActive: true }));
  dom.railSearch.addEventListener("click", () => setSidebarView("search", { focusInput: true, toggleIfActive: true }));
  dom.railGit.addEventListener("click", () => setSidebarView("git", { toggleIfActive: true }));
  dom.btnWorkspaceSwitcher.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!dom.contextMenu.hidden && dom.btnWorkspaceSwitcher.getAttribute("aria-expanded") === "true") {
      closeContextMenu();
    } else {
      openWorkspaceSwitcherMenu();
    }
  });
  setupSidebarResizer();

  // Source Control (Git) controls
  dom.btnGitRefresh.addEventListener("click", () => refreshGitStatus());
  dom.formGitCommit.addEventListener("submit", async (e) => {
    e.preventDefault();
    const message = dom.inputGitCommit.value.trim();
    if (!message) {
      showSnackbar("Enter a commit message first.", { isError: true, replace: true });
      dom.inputGitCommit.focus();
      return;
    }
    try {
      const summary = await fsAdapter.gitCommit(message);
      dom.inputGitCommit.value = "";
      await refreshGitStatus();
      showSnackbar(summary || "Committed changes", { replace: true });
    } catch (err) {
      showSnackbar(formatError(err), { isError: true, replace: true, duration: 4000 });
    }
  });

  // Bottom Drawer Pill Tabs (Terminal & Problems)
  dom.btnDrawerTabTerminal.addEventListener("click", () => setDrawerTab("terminal"));
  dom.btnDrawerTabProblems.addEventListener("click", () => setDrawerTab("problems"));
  dom.btnToggleProblems.addEventListener("click", () => openDrawerTab("problems"));

  dom.inputGlobalSearch.addEventListener("input", scheduleGlobalSearch);
  dom.inputGlobalSearch.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (state.searchDebounceTimer !== null) {
        window.clearTimeout(state.searchDebounceTimer);
        state.searchDebounceTimer = null;
      }
      runGlobalSearch();
    } else if (e.key === "Escape") {
      setSidebarView("explorer");
    }
  });

  dom.btnSearchCase.addEventListener("click", () => {
    state.searchCaseSensitive = !state.searchCaseSensitive;
    dom.btnSearchCase.setAttribute("aria-pressed", String(state.searchCaseSensitive));
    runGlobalSearch();
  });

  dom.btnSearchRegex.addEventListener("click", () => {
    state.searchRegex = !state.searchRegex;
    dom.btnSearchRegex.setAttribute("aria-pressed", String(state.searchRegex));
    runGlobalSearch();
  });

  // Split Editor controls & active pane focus tracking
  dom.btnToggleSplit.addEventListener("click", () => toggleSplitEditor());
  dom.btnCloseSplit.addEventListener("click", () => toggleSplitEditor(false));
  dom.panePrimary.addEventListener("pointerdown", () => {
    if (state.splitOpen && state.activePane !== "primary") {
      setActivePane("primary");
    }
  });
  dom.paneSecondary.addEventListener("pointerdown", () => {
    if (state.splitOpen && state.activePane !== "secondary") {
      setActivePane("secondary");
    }
  });
  setupSplitResizer();

  // Main shell buttons
  dom.btnToggleSidebar.addEventListener("click", () => setSidebarOpen(!state.sidebarOpen));
  dom.sidebarScrim.addEventListener("click", () => setSidebarOpen(false));

  dom.btnOpenFolder.addEventListener("click", handleOpenFolder);
  dom.btnWelcomeOpen.addEventListener("click", handleOpenFolder);
  dom.btnWelcomeDemo.addEventListener("click", () => handleOpenDemoWorkspace());
  dom.btnLoadDemoSidebar.addEventListener("click", () => handleOpenDemoWorkspace());
  dom.btnNewFile.addEventListener("click", () => openNamePrompt({ mode: "new-file", parentDir: state.workspace?.path }));
  dom.btnNewFolder.addEventListener("click", () => openNamePrompt({ mode: "new-folder", parentDir: state.workspace?.path }));
  dom.btnRefreshTree.addEventListener("click", refreshWorkspace);
  dom.btnRun.addEventListener("click", runActiveFile);
  dom.btnSave.addEventListener("click", saveActiveFile);

  dom.btnDismissError.addEventListener("click", () => {
    hideEditorError();
    const active = getActiveTab();
    if (!active) {
      dom.editorEmpty.hidden = false;
    } else if (active.type === "settings") {
      dom.settingsPane.hidden = false;
    } else if (active.type === "diff") {
      dom.diffPane.hidden = false;
    } else {
      dom.editorHost.hidden = false;
    }
  });

  // Horizontal mouse-wheel scrolling on pill tab bar
  dom.tabList.addEventListener(
    "wheel",
    (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        dom.tabList.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    },
    { passive: false }
  );

  if (typeof ResizeObserver === "function") {
    const ro = new ResizeObserver(() => positionTabIndicator());
    ro.observe(dom.tabList);
  }
  window.addEventListener("resize", () => {
    positionTabIndicator();
    fitTerminal();
  });
  window.addEventListener("beforeunload", () => {
    persistSession();
  });

  // Global IDE keyboard shortcuts (capture phase so IDE chords work cleanly everywhere)
  window.addEventListener(
    "keydown",
    (e) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      // Navigation Rail views: Explorer (Ctrl+Shift+E), Search (Ctrl+Shift+F), Git (Ctrl+Shift+G)
      if (mod && e.shiftKey && key === "e") {
        e.preventDefault();
        e.stopPropagation();
        setSidebarView("explorer");
        return;
      }

      if (mod && e.shiftKey && key === "f") {
        e.preventDefault();
        e.stopPropagation();
        setSidebarView("search", { focusInput: true });
        return;
      }

      if (mod && e.shiftKey && key === "g") {
        e.preventDefault();
        e.stopPropagation();
        setSidebarView("git");
        return;
      }

      // Format Document (Shift+Alt+F)
      if (e.shiftKey && e.altKey && key === "f") {
        e.preventDefault();
        e.stopPropagation();
        formatActiveFile();
        return;
      }

      // Toggle Split Editor (Ctrl+\)
      if (mod && (e.code === "Backslash" || key === "\\")) {
        e.preventDefault();
        e.stopPropagation();
        toggleSplitEditor();
        return;
      }

      // Command Palette (Ctrl+Shift+P) & Fuzzy File Finder (Ctrl+P)
      if (mod && key === "p") {
        e.preventDefault();
        e.stopPropagation();
        openPalette(e.shiftKey ? "commands" : "files");
        return;
      }

      // Toggle Terminal Drawer (Ctrl+`)
      if (mod && (e.code === "Backquote" || key === "`")) {
        e.preventDefault();
        e.stopPropagation();
        openDrawerTab("terminal");
        return;
      }

      // Run Active File (F5 or Ctrl+Enter)
      if (e.key === "F5" || (mod && e.key === "Enter")) {
        e.preventDefault();
        e.stopPropagation();
        runActiveFile();
        return;
      }

      if (mod && key === ",") {
        e.preventDefault();
        e.stopPropagation();
        openSettingsTab();
        return;
      }

      if (mod && key === "b") {
        e.preventDefault();
        e.stopPropagation();
        setSidebarOpen(!state.sidebarOpen);
        return;
      }

      if (mod && key === "o") {
        e.preventDefault();
        e.stopPropagation();
        handleOpenFolder();
        return;
      }

      if (mod && key === "n") {
        e.preventDefault();
        e.stopPropagation();
        openNewFileDialog();
        return;
      }

      if (mod && key === "w") {
        if (state.activeTabPath && !dom.dialogPalette.open) {
          e.preventDefault();
          e.stopPropagation();
          requestCloseTab(state.activeTabPath);
        }
        return;
      }

      if (e.ctrlKey && e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        cycleTab(e.shiftKey ? -1 : 1);
        return;
      }

      if (e.key === "Escape") {
        if (!dom.contextMenu.hidden) {
          closeContextMenu();
          return;
        }
        if (window.innerWidth <= 768 && state.sidebarOpen) {
          setSidebarOpen(false);
        }
      }
    },
    { capture: true }
  );

  // Bubble-phase Ctrl+S fallback when focus is outside CodeMirror
  window.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "s") {
      if (e.defaultPrevented) return; // Already handled by CodeMirror Mod-s
      e.preventDefault();
      saveActiveFile();
    }
  });

  // =========================================================================
  // Initialize
  // =========================================================================
  async function init() {
    setupColorWheel();
    applyTheme();
    renderSettingsUI();
    renderProblemsPanel();
    renderGitPanel();
    setDrawerTab("terminal");
    setSidebarOpen(state.sidebarOpen);
    updateRailSelectionUI();
    updateSaveAndStatusUI();
    state.runtimeEnv = await fsAdapter.getRuntimeEnv();
    state.terminalShell = state.runtimeEnv.defaultShell || state.terminalShell;
    await restoreLastSession();
  }

  init();
})();
