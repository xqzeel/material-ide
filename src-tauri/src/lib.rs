use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use regex::{Regex, RegexBuilder};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_dialog::DialogExt;

const MAX_FILE_SIZE_BYTES: u64 = 10 * 1024 * 1024; // 10 MiB editor guard
const MAX_SEARCH_FILE_BYTES: u64 = 2 * 1024 * 1024; // 2 MiB search guard
const MAX_DIFF_FILE_BYTES: u64 = 1024 * 1024; // 1 MiB untracked diff guard
const MAX_DIR_ENTRIES: usize = 2000;
const MAX_SEARCH_FILES: usize = 3000;
const MAX_SEARCH_DEPTH: usize = 8;
const MAX_SEARCH_RESULTS: usize = 500;
const MAX_MATCHES_PER_FILE: usize = 80;
const MAX_GIT_STATUS_ENTRIES: usize = 1000;

const SKIPPED_DIRS: &[&str] = &[
  ".git",
  "node_modules",
  "target",
  "dist",
  "build",
  ".next",
  "__pycache__",
  ".venv",
  "vendor",
];

const SKIPPED_FILES: &[&str] = &[".DS_Store", "Thumbs.db"];

const BINARY_EXTENSIONS: &[&str] = &[
  "exe", "dll", "so", "dylib", "bin", "o", "obj", "a", "lib", "out",
  "zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar", "zst",
  "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "icns", "tiff", "psd",
  "pdf", "woff", "woff2", "ttf", "otf", "eot",
  "mp3", "mp4", "wav", "ogg", "flac", "avi", "mov", "mkv", "webm",
  "wasm", "pyc", "pyo", "class", "jar", "war",
  "db", "sqlite", "sqlite3", "appimage", "deb", "rpm", "dmg", "iso", "img",
];

struct WorkspaceState {
  root: Mutex<Option<PathBuf>>,
}

struct PtySession {
  master: Box<dyn MasterPty + Send>,
  writer: Box<dyn Write + Send>,
  child: Box<dyn Child + Send + Sync>,
}

struct TerminalState {
  session: Mutex<Option<PtySession>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FileEntry {
  name: String,
  path: String,
  is_dir: bool,
  size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceFileItem {
  name: String,
  path: String,
  relative_path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceFolder {
  name: String,
  path: String,
  entries: Vec<FileEntry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReadFileResult {
  path: String,
  name: String,
  content: String,
  size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchMatch {
  line: usize,
  column: usize,
  match_length: usize,
  preview: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchFileGroup {
  file_path: String,
  relative_path: String,
  name: String,
  matches: Vec<SearchMatch>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchWorkspaceResponse {
  files: Vec<SearchFileGroup>,
  total_matches: usize,
  truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DiagnosticItem {
  line: usize,
  column: usize,
  end_column: usize,
  severity: String,
  message: String,
  source: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FormatResult {
  formatted: String,
  formatter: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GitChangeItem {
  path: String,
  relative_path: String,
  name: String,
  status: String,
  staged: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GitStatusSummary {
  is_repo: bool,
  branch: String,
  staged: Vec<GitChangeItem>,
  unstaged: Vec<GitChangeItem>,
  file_badges: HashMap<String, String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GitDiffResult {
  path: String,
  relative_path: String,
  name: String,
  diff: String,
  staged: bool,
  is_untracked: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalOutputPayload {
  data: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalSpawnResult {
  cwd: String,
  shell: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeEnvInfo {
  os: String,
  path_sep: String,
  default_shell: String,
  python_command: String,
}

/// Strip Windows `\\?\` verbatim prefixes returned by `fs::canonicalize()` so paths
/// stay clean for shells, compilers (`g++`), Git lookups, UI display, and `localStorage`.
fn strip_windows_verbatim(path: PathBuf) -> PathBuf {
  #[cfg(target_os = "windows")]
  {
    let s = path.to_string_lossy();
    if let Some(unc) = s.strip_prefix(r"\\?\UNC\") {
      return PathBuf::from(format!(r"\\{unc}"));
    }
    if let Some(rest) = s.strip_prefix(r"\\?\") {
      return PathBuf::from(rest);
    }
  }
  path
}

fn path_to_string(path: &Path) -> String {
  strip_windows_verbatim(path.to_path_buf())
    .to_string_lossy()
    .to_string()
}

fn join_git_rel_path(base: &Path, git_rel: &str) -> PathBuf {
  let mut out = strip_windows_verbatim(base.to_path_buf());
  for segment in git_rel.split(|c| c == '/' || c == '\\') {
    if !segment.is_empty() && segment != "." {
      out.push(segment);
    }
  }
  out
}

fn silent_command(program: &str) -> Command {
  #[allow(unused_mut)]
  let mut cmd = Command::new(program);
  #[cfg(target_os = "windows")]
  {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
  }
  cmd
}

fn detect_python_command() -> String {
  #[cfg(target_os = "windows")]
  let candidates: &[&str] = &["python", "python3", "py"];

  #[cfg(not(target_os = "windows"))]
  let candidates: &[&str] = &["python3", "python"];

  for &candidate in candidates {
    if let Ok(output) = silent_command(candidate).arg("--version").output() {
      if output.status.success() {
        return candidate.to_string();
      }
    }
  }

  #[cfg(target_os = "windows")]
  {
    "python".to_string()
  }
  #[cfg(not(target_os = "windows"))]
  {
    "python3".to_string()
  }
}

fn is_skipped_dir(name: &str) -> bool {
  SKIPPED_DIRS.iter().any(|&skip| skip == name)
}

fn is_skipped_file(name: &str) -> bool {
  SKIPPED_FILES.iter().any(|&skip| skip == name)
}

fn is_binary_extension(path: &Path) -> bool {
  path
    .extension()
    .and_then(|e| e.to_str())
    .map(|ext| {
      let lower = ext.to_ascii_lowercase();
      BINARY_EXTENSIONS.iter().any(|&b| b == lower)
    })
    .unwrap_or(false)
}

fn validate_entry_name(raw: &str, kind: &str) -> Result<String, String> {
  let trimmed = raw.trim();
  if trimmed.is_empty()
    || trimmed.contains('/')
    || trimmed.contains('\\')
    || trimmed.contains('\0')
    || trimmed == "."
    || trimmed == ".."
  {
    return Err(format!("Enter a valid {kind} name without path separators."));
  }
  Ok(trimmed.to_string())
}

fn get_workspace_root(state: &State<'_, WorkspaceState>) -> Result<PathBuf, String> {
  let root_guard = state
    .root
    .lock()
    .map_err(|_| "Workspace lock poisoned".to_string())?;
  root_guard
    .clone()
    .ok_or_else(|| "No workspace folder is currently open.".to_string())
}

fn ensure_within_root(root: &Path, target: &Path) -> Result<PathBuf, String> {
  let canonical_root =
    fs::canonicalize(root).map_err(|e| format!("Failed to resolve workspace root: {e}"))?;

  let canonical_target = if target.exists() {
    fs::canonicalize(target).map_err(|e| format!("Failed to resolve path: {e}"))?
  } else {
    let parent = target
      .parent()
      .ok_or_else(|| "Invalid target path.".to_string())?;
    let file_name = target
      .file_name()
      .ok_or_else(|| "Invalid entry name.".to_string())?;
    let canonical_parent = fs::canonicalize(parent)
      .map_err(|e| format!("Failed to resolve parent directory: {e}"))?;
    canonical_parent.join(file_name)
  };

  if !canonical_target.starts_with(&canonical_root) {
    return Err("Access denied: path is outside the open workspace folder.".to_string());
  }

  Ok(strip_windows_verbatim(canonical_target))
}

fn read_dir_entries(dir_path: &Path) -> Result<Vec<FileEntry>, String> {
  let read_dir = fs::read_dir(dir_path)
    .map_err(|e| format!("Could not read directory '{}': {e}", dir_path.display()))?;

  let mut entries = Vec::new();
  for entry_result in read_dir {
    if entries.len() >= MAX_DIR_ENTRIES {
      break;
    }
    let Ok(entry) = entry_result else {
      continue;
    };
    let name = entry.file_name().to_string_lossy().to_string();
    if is_skipped_file(&name) {
      continue;
    }

    let Ok(file_type) = entry.file_type() else {
      continue;
    };
    let path = entry.path();

    let (is_dir, size) = if file_type.is_symlink() {
      let Ok(meta) = fs::metadata(&path) else {
        continue;
      };
      (meta.is_dir(), if meta.is_dir() { 0 } else { meta.len() })
    } else if file_type.is_dir() {
      (true, 0)
    } else if file_type.is_file() {
      let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
      (false, size)
    } else {
      continue;
    };

    if is_dir && is_skipped_dir(&name) {
      continue;
    }

    entries.push(FileEntry {
      name,
      path: path_to_string(&path),
      is_dir,
      size,
    });
  }

  entries.sort_by(|a, b| match (a.is_dir, b.is_dir) {
    (true, false) => std::cmp::Ordering::Less,
    (false, true) => std::cmp::Ordering::Greater,
    _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
  });

  Ok(entries)
}

fn collect_workspace_files(
  root: &Path,
  current: &Path,
  depth: usize,
  out: &mut Vec<WorkspaceFileItem>,
) {
  if depth > MAX_SEARCH_DEPTH || out.len() >= MAX_SEARCH_FILES {
    return;
  }

  let Ok(read_dir) = fs::read_dir(current) else {
    return;
  };

  let mut dirs = Vec::new();
  let mut files = Vec::new();

  for entry_result in read_dir {
    let Ok(entry) = entry_result else {
      continue;
    };
    let name = entry.file_name().to_string_lossy().to_string();
    if is_skipped_file(&name) || is_skipped_dir(&name) {
      continue;
    }
    let Ok(file_type) = entry.file_type() else {
      continue;
    };
    if file_type.is_symlink() {
      continue;
    }
    let path = entry.path();
    if file_type.is_dir() {
      dirs.push(path);
    } else if file_type.is_file() {
      files.push((name, path));
    }
  }

  files.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
  dirs.sort();

  for (name, path) in files {
    if out.len() >= MAX_SEARCH_FILES {
      return;
    }
    let relative_path = path
      .strip_prefix(root)
      .unwrap_or(&path)
      .to_string_lossy()
      .replace('\\', "/");

    out.push(WorkspaceFileItem {
      name,
      path: path_to_string(&path),
      relative_path,
    });
  }

  if depth < MAX_SEARCH_DEPTH {
    for dir in dirs {
      if out.len() >= MAX_SEARCH_FILES {
        return;
      }
      collect_workspace_files(root, &dir, depth + 1, out);
    }
  }
}

fn load_workspace_folder(path_buf: PathBuf) -> Result<(PathBuf, WorkspaceFolder), String> {
  let canonical = strip_windows_verbatim(
    fs::canonicalize(&path_buf)
      .map_err(|e| format!("Could not access folder '{}': {e}", path_buf.display()))?,
  );
  if !canonical.is_dir() {
    return Err("Selected path is not a directory.".to_string());
  }
  let entries = read_dir_entries(&canonical)?;
  let name = canonical
    .file_name()
    .map(|n| n.to_string_lossy().to_string())
    .unwrap_or_else(|| path_to_string(&canonical));

  let folder = WorkspaceFolder {
    name,
    path: path_to_string(&canonical),
    entries,
  };
  Ok((canonical, folder))
}

fn truncate_preview(line: &str, max_chars: usize) -> String {
  let trimmed = line.trim();
  let mut iter = trimmed.chars();
  let collected: String = iter.by_ref().take(max_chars).collect();
  if iter.next().is_some() {
    format!("{collected}…")
  } else {
    collected
  }
}

fn resolve_git_repo_top(canonical_root: &Path) -> Option<PathBuf> {
  let top_out = silent_command("git")
    .args(["rev-parse", "--show-toplevel"])
    .current_dir(canonical_root)
    .output()
    .ok()?;
  if !top_out.status.success() {
    return None;
  }
  let top_str = String::from_utf8_lossy(&top_out.stdout).trim().to_string();
  if top_str.is_empty() {
    return None;
  }
  let resolved = fs::canonicalize(&top_str).unwrap_or_else(|_| PathBuf::from(&top_str));
  Some(strip_windows_verbatim(resolved))
}

fn run_formatter_stdin(
  program: &str,
  args: &[&str],
  cwd: &Path,
  content: &str,
) -> Option<Result<String, String>> {
  let mut child = match silent_command(program)
    .args(args)
    .current_dir(cwd)
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .spawn()
  {
    Ok(c) => c,
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => return None,
    Err(e) => return Some(Err(format!("Failed to launch {program}: {e}"))),
  };

  if let Some(mut stdin) = child.stdin.take() {
    if let Err(e) = stdin.write_all(content.as_bytes()) {
      return Some(Err(format!("Failed to send buffer to {program}: {e}")));
    }
  }

  let output = match child.wait_with_output() {
    Ok(o) => o,
    Err(e) => return Some(Err(format!("{program} failed: {e}"))),
  };

  if !output.status.success() {
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    return Some(Err(if stderr.is_empty() {
      format!("{program} exited with status {}", output.status)
    } else {
      format!("{program}: {stderr}")
    }));
  }

  match String::from_utf8(output.stdout) {
    Ok(formatted) => Some(Ok(formatted)),
    Err(_) => Some(Err(format!("{program} produced non-UTF-8 output."))),
  }
}

#[tauri::command]
async fn pick_folder(
  app: AppHandle,
  state: State<'_, WorkspaceState>,
) -> Result<Option<WorkspaceFolder>, String> {
  let (tx, rx) = std::sync::mpsc::channel();
  app
    .dialog()
    .file()
    .set_title("Open Workspace Folder")
    .pick_folder(move |picked| {
      let _ = tx.send(picked);
    });

  let picked = tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten())
    .await
    .map_err(|e| format!("Folder dialog task failed: {e}"))?;

  let Some(file_path) = picked else {
    return Ok(None);
  };

  let path_buf = file_path
    .into_path()
    .map_err(|e| format!("Selected folder is not a local filesystem path: {e}"))?;

  let (canonical, folder) =
    tauri::async_runtime::spawn_blocking(move || load_workspace_folder(path_buf))
      .await
      .map_err(|e| format!("Workspace load task failed: {e}"))??;

  {
    let mut root_guard = state
      .root
      .lock()
      .map_err(|_| "Workspace lock poisoned".to_string())?;
    *root_guard = Some(canonical);
  }

  Ok(Some(folder))
}

#[tauri::command]
async fn open_workspace_path(
  path: String,
  state: State<'_, WorkspaceState>,
) -> Result<WorkspaceFolder, String> {
  let path_buf = PathBuf::from(&path);
  let (canonical, folder) =
    tauri::async_runtime::spawn_blocking(move || load_workspace_folder(path_buf))
      .await
      .map_err(|e| format!("Workspace load task failed: {e}"))??;

  {
    let mut root_guard = state
      .root
      .lock()
      .map_err(|_| "Workspace lock poisoned".to_string())?;
    *root_guard = Some(canonical);
  }

  Ok(folder)
}

#[tauri::command]
async fn list_directory(
  path: String,
  state: State<'_, WorkspaceState>,
) -> Result<Vec<FileEntry>, String> {
  let root = get_workspace_root(&state)?;
  tauri::async_runtime::spawn_blocking(move || {
    let target = ensure_within_root(&root, Path::new(&path))?;
    if !target.is_dir() {
      return Err("Target path is not a directory.".to_string());
    }
    read_dir_entries(&target)
  })
  .await
  .map_err(|e| format!("Directory read task failed: {e}"))?
}

#[tauri::command]
async fn list_workspace_files(
  state: State<'_, WorkspaceState>,
) -> Result<Vec<WorkspaceFileItem>, String> {
  let root = match state.root.lock() {
    Ok(guard) => guard.clone(),
    Err(_) => return Err("Workspace lock poisoned".to_string()),
  };

  let Some(root_path) = root else {
    return Ok(Vec::new());
  };

  tauri::async_runtime::spawn_blocking(move || {
    let canonical = strip_windows_verbatim(
      fs::canonicalize(&root_path).map_err(|e| format!("Failed to read workspace root: {e}"))?,
    );
    let mut files = Vec::new();
    collect_workspace_files(&canonical, &canonical, 0, &mut files);
    Ok(files)
  })
  .await
  .map_err(|e| format!("Workspace file index task failed: {e}"))?
}

#[tauri::command]
async fn read_text_file(
  path: String,
  state: State<'_, WorkspaceState>,
) -> Result<ReadFileResult, String> {
  let root = get_workspace_root(&state)?;
  tauri::async_runtime::spawn_blocking(move || {
    let target = ensure_within_root(&root, Path::new(&path))?;
    let metadata = fs::metadata(&target).map_err(|e| format!("Could not inspect file: {e}"))?;

    if !metadata.is_file() {
      return Err("Target path is not a regular file.".to_string());
    }
    if is_binary_extension(&target) {
      return Err("Binary files cannot be opened in the text editor.".to_string());
    }
    if metadata.len() > MAX_FILE_SIZE_BYTES {
      return Err(format!(
        "File is too large to open in the editor ({:.1} MB, max 10 MB).",
        metadata.len() as f64 / (1024.0 * 1024.0)
      ));
    }

    let bytes = fs::read(&target).map_err(|e| format!("Could not read file: {e}"))?;
    if bytes.iter().take(8192).any(|&b| b == 0) {
      return Err("Binary files cannot be edited as plain text.".to_string());
    }

    let content = String::from_utf8(bytes)
      .map_err(|_| "File is not valid UTF-8 text and cannot be opened in this editor.".to_string())?;

    let name = target
      .file_name()
      .map(|n| n.to_string_lossy().to_string())
      .unwrap_or_else(|| target.to_string_lossy().to_string());

    Ok(ReadFileResult {
      path: path_to_string(&target),
      name,
      content,
      size: metadata.len(),
    })
  })
  .await
  .map_err(|e| format!("File read task failed: {e}"))?
}

#[tauri::command]
async fn write_text_file(
  path: String,
  content: String,
  state: State<'_, WorkspaceState>,
) -> Result<(), String> {
  let root = get_workspace_root(&state)?;
  tauri::async_runtime::spawn_blocking(move || {
    let target = ensure_within_root(&root, Path::new(&path))?;
    fs::write(&target, content).map_err(|e| format!("Could not save file: {e}"))
  })
  .await
  .map_err(|e| format!("File write task failed: {e}"))?
}

#[tauri::command]
async fn create_file(
  parent_dir: String,
  file_name: String,
  state: State<'_, WorkspaceState>,
) -> Result<FileEntry, String> {
  let trimmed = validate_entry_name(&file_name, "file")?;
  let root = get_workspace_root(&state)?;

  tauri::async_runtime::spawn_blocking(move || {
    let parent = ensure_within_root(&root, Path::new(&parent_dir))?;
    if !parent.is_dir() {
      return Err("Destination is not a directory.".to_string());
    }

    let target = parent.join(&trimmed);
    if target.exists() {
      return Err(format!("'{trimmed}' already exists."));
    }

    fs::write(&target, "").map_err(|e| format!("Could not create file: {e}"))?;

    Ok(FileEntry {
      name: trimmed,
      path: path_to_string(&target),
      is_dir: false,
      size: 0,
    })
  })
  .await
  .map_err(|e| format!("Create file task failed: {e}"))?
}

#[tauri::command]
async fn create_text_file(
  parent_dir: String,
  file_name: String,
  state: State<'_, WorkspaceState>,
) -> Result<FileEntry, String> {
  create_file(parent_dir, file_name, state).await
}

#[tauri::command]
async fn create_folder(
  parent_dir: String,
  folder_name: String,
  state: State<'_, WorkspaceState>,
) -> Result<FileEntry, String> {
  let trimmed = validate_entry_name(&folder_name, "folder")?;
  let root = get_workspace_root(&state)?;

  tauri::async_runtime::spawn_blocking(move || {
    let parent = ensure_within_root(&root, Path::new(&parent_dir))?;
    if !parent.is_dir() {
      return Err("Destination is not a directory.".to_string());
    }

    let target = parent.join(&trimmed);
    if target.exists() {
      return Err(format!("Folder '{trimmed}' already exists."));
    }

    fs::create_dir(&target).map_err(|e| format!("Could not create folder: {e}"))?;

    Ok(FileEntry {
      name: trimmed,
      path: path_to_string(&target),
      is_dir: true,
      size: 0,
    })
  })
  .await
  .map_err(|e| format!("Create folder task failed: {e}"))?
}

#[tauri::command]
async fn rename_path(
  old_path: String,
  new_name: String,
  state: State<'_, WorkspaceState>,
) -> Result<FileEntry, String> {
  let trimmed = validate_entry_name(&new_name, "item")?;
  let root = get_workspace_root(&state)?;

  tauri::async_runtime::spawn_blocking(move || {
    let canonical_root = strip_windows_verbatim(
      fs::canonicalize(&root).map_err(|e| format!("Failed to resolve workspace root: {e}"))?,
    );
    let source = ensure_within_root(&root, Path::new(&old_path))?;

    if source == canonical_root {
      return Err("Cannot rename the open workspace root folder.".to_string());
    }

    let parent = source
      .parent()
      .ok_or_else(|| "Could not determine parent directory.".to_string())?;
    let target = parent.join(&trimmed);

    if target == source {
      let meta = fs::metadata(&source).map_err(|e| format!("Could not inspect item: {e}"))?;
      return Ok(FileEntry {
        name: trimmed,
        path: path_to_string(&source),
        is_dir: meta.is_dir(),
        size: if meta.is_dir() { 0 } else { meta.len() },
      });
    }

    if target.exists() {
      return Err(format!("'{trimmed}' already exists in this folder."));
    }

    fs::rename(&source, &target).map_err(|e| format!("Could not rename item: {e}"))?;
    let meta = fs::metadata(&target).map_err(|e| format!("Could not inspect renamed item: {e}"))?;

    Ok(FileEntry {
      name: trimmed,
      path: path_to_string(&target),
      is_dir: meta.is_dir(),
      size: if meta.is_dir() { 0 } else { meta.len() },
    })
  })
  .await
  .map_err(|e| format!("Rename task failed: {e}"))?
}

#[tauri::command]
async fn duplicate_file(
  source_path: String,
  state: State<'_, WorkspaceState>,
) -> Result<FileEntry, String> {
  let root = get_workspace_root(&state)?;

  tauri::async_runtime::spawn_blocking(move || {
    let source = ensure_within_root(&root, Path::new(&source_path))?;
    let meta = fs::metadata(&source).map_err(|e| format!("Could not inspect source file: {e}"))?;
    if !meta.is_file() {
      return Err("Only regular files can be duplicated.".to_string());
    }

    let parent = source
      .parent()
      .ok_or_else(|| "Could not determine parent directory.".to_string())?;
    let stem = source
      .file_stem()
      .map(|s| s.to_string_lossy().to_string())
      .unwrap_or_else(|| "file".to_string());
    let ext = source
      .extension()
      .map(|e| format!(".{}", e.to_string_lossy()))
      .unwrap_or_default();

    let mut candidate_name = format!("{stem} copy{ext}");
    let mut target = parent.join(&candidate_name);
    let mut counter: usize = 2;
    while target.exists() && counter < 1000 {
      candidate_name = format!("{stem} copy {counter}{ext}");
      target = parent.join(&candidate_name);
      counter += 1;
    }

    if target.exists() {
      return Err("Could not generate a unique copy filename.".to_string());
    }

    fs::copy(&source, &target).map_err(|e| format!("Could not duplicate file: {e}"))?;
    let new_size = fs::metadata(&target).map(|m| m.len()).unwrap_or(0);

    Ok(FileEntry {
      name: candidate_name,
      path: path_to_string(&target),
      is_dir: false,
      size: new_size,
    })
  })
  .await
  .map_err(|e| format!("Duplicate task failed: {e}"))?
}

#[tauri::command]
async fn delete_path(
  target_path: String,
  state: State<'_, WorkspaceState>,
) -> Result<(), String> {
  let root = get_workspace_root(&state)?;

  tauri::async_runtime::spawn_blocking(move || {
    let canonical_root = strip_windows_verbatim(
      fs::canonicalize(&root).map_err(|e| format!("Failed to resolve workspace root: {e}"))?,
    );
    let target = ensure_within_root(&root, Path::new(&target_path))?;

    if target == canonical_root {
      return Err("Cannot delete the open workspace root folder.".to_string());
    }

    let meta = fs::metadata(&target).map_err(|e| format!("Could not inspect target: {e}"))?;
    if meta.is_dir() {
      fs::remove_dir_all(&target).map_err(|e| format!("Could not delete folder: {e}"))?;
    } else {
      fs::remove_file(&target).map_err(|e| format!("Could not delete file: {e}"))?;
    }
    Ok(())
  })
  .await
  .map_err(|e| format!("Delete task failed: {e}"))?
}

#[tauri::command]
async fn search_workspace(
  query: String,
  case_sensitive: bool,
  use_regex: bool,
  state: State<'_, WorkspaceState>,
) -> Result<SearchWorkspaceResponse, String> {
  let trimmed = query.trim().to_string();
  if trimmed.is_empty() {
    return Ok(SearchWorkspaceResponse {
      files: Vec::new(),
      total_matches: 0,
      truncated: false,
    });
  }

  let root = get_workspace_root(&state)?;

  tauri::async_runtime::spawn_blocking(move || {
    let pattern = if use_regex {
      trimmed.clone()
    } else {
      regex::escape(&trimmed)
    };

    let re = RegexBuilder::new(&pattern)
      .case_insensitive(!case_sensitive)
      .size_limit(2 * 1024 * 1024)
      .build()
      .map_err(|e| format!("Invalid search pattern: {e}"))?;

    let canonical_root = strip_windows_verbatim(
      fs::canonicalize(&root).map_err(|e| format!("Failed to resolve workspace root: {e}"))?,
    );

    let mut files_to_scan = Vec::new();
    collect_workspace_files(&canonical_root, &canonical_root, 0, &mut files_to_scan);

    let mut groups = Vec::new();
    let mut total_matches: usize = 0;
    let mut truncated = false;

    for item in files_to_scan {
      if total_matches >= MAX_SEARCH_RESULTS {
        truncated = true;
        break;
      }

      let path = Path::new(&item.path);
      if is_binary_extension(path) {
        continue;
      }

      let Ok(meta) = fs::metadata(path) else {
        continue;
      };
      if !meta.is_file() || meta.len() > MAX_SEARCH_FILE_BYTES {
        continue;
      }

      let Ok(bytes) = fs::read(path) else {
        continue;
      };
      if bytes.iter().take(4096).any(|&b| b == 0) {
        continue;
      }
      let Ok(content) = String::from_utf8(bytes) else {
        continue;
      };

      let mut file_matches = Vec::new();
      for (line_idx, line_text) in content.lines().enumerate() {
        if total_matches >= MAX_SEARCH_RESULTS {
          truncated = true;
          break;
        }
        if file_matches.len() >= MAX_MATCHES_PER_FILE {
          break;
        }
        if let Some(m) = re.find(line_text) {
          let col = line_text[..m.start()].chars().count() + 1;
          let match_len = m.as_str().chars().count().max(1);
          file_matches.push(SearchMatch {
            line: line_idx + 1,
            column: col,
            match_length: match_len,
            preview: truncate_preview(line_text, 160),
          });
          total_matches += 1;
        }
      }

      if !file_matches.is_empty() {
        groups.push(SearchFileGroup {
          file_path: item.path,
          relative_path: item.relative_path,
          name: item.name,
          matches: file_matches,
        });
      }
    }

    Ok(SearchWorkspaceResponse {
      files: groups,
      total_matches,
      truncated,
    })
  })
  .await
  .map_err(|e| format!("Workspace search task failed: {e}"))?
}

#[tauri::command]
async fn check_diagnostics(
  file_path: String,
  state: State<'_, WorkspaceState>,
) -> Result<Vec<DiagnosticItem>, String> {
  let root = match state.root.lock() {
    Ok(guard) => guard.clone(),
    Err(_) => return Ok(Vec::new()),
  };
  let Some(root_path) = root else {
    return Ok(Vec::new());
  };

  tauri::async_runtime::spawn_blocking(move || {
    let Ok(target) = ensure_within_root(&root_path, Path::new(&file_path)) else {
      return Vec::new();
    };
    if !target.is_file() {
      return Vec::new();
    }

    let ext = target
      .extension()
      .and_then(|e| e.to_str())
      .map(|s| s.to_ascii_lowercase())
      .unwrap_or_default();

    let mut items = Vec::new();

    if matches!(ext.as_str(), "cpp" | "cc" | "cxx") {
      let Ok(output) = silent_command("g++")
        .args(["-std=c++20", "-fsyntax-only", "-Wall"])
        .arg(&target)
        .current_dir(&root_path)
        .output()
      else {
        return Vec::new();
      };

      let stderr = String::from_utf8_lossy(&output.stderr);
      let Ok(re) = Regex::new(r"^.+?:(\d+):(?:(\d+):)?\s*(fatal error|error|warning):\s*(.+)$") else {
        return Vec::new();
      };

      for line in stderr.lines() {
        if items.len() >= 100 {
          break;
        }
        if let Some(caps) = re.captures(line.trim_end_matches('\r')) {
          let ln = caps.get(1).and_then(|m| m.as_str().parse::<usize>().ok()).unwrap_or(1);
          let col = caps.get(2).and_then(|m| m.as_str().parse::<usize>().ok()).unwrap_or(1);
          let raw_sev = caps.get(3).map(|m| m.as_str()).unwrap_or("error");
          let msg = caps.get(4).map(|m| m.as_str().trim().to_string()).unwrap_or_default();
          if msg.is_empty() {
            continue;
          }
          let severity = if raw_sev == "warning" { "warning" } else { "error" };
          items.push(DiagnosticItem {
            line: ln,
            column: col,
            end_column: col + 1,
            severity: severity.to_string(),
            message: msg,
            source: "g++".to_string(),
          });
        }
      }
      return items;
    }

    if matches!(ext.as_str(), "py" | "pyw") {
      // Try ruff first for fast lint + syntax diagnostics
      if let Ok(output) = silent_command("ruff")
        .args(["check", "--output-format=json", "--no-fix"])
        .arg(&target)
        .current_dir(&root_path)
        .output()
      {
        let stdout = String::from_utf8_lossy(&output.stdout);
        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&stdout) {
          if let Some(arr) = parsed.as_array() {
            for entry in arr.iter().take(100) {
              let row = entry
                .get("location")
                .and_then(|l| l.get("row"))
                .and_then(|v| v.as_u64())
                .unwrap_or(1) as usize;
              let col = entry
                .get("location")
                .and_then(|l| l.get("column"))
                .and_then(|v| v.as_u64())
                .unwrap_or(1) as usize;
              let end_col = entry
                .get("end_location")
                .and_then(|l| l.get("column"))
                .and_then(|v| v.as_u64())
                .unwrap_or((col + 1) as u64) as usize;
              let code = entry.get("code").and_then(|v| v.as_str()).unwrap_or("");
              let msg_body = entry.get("message").and_then(|v| v.as_str()).unwrap_or("").trim();
              if msg_body.is_empty() {
                continue;
              }
              let severity = if code.is_empty() || code.starts_with("E9") || code == "F821" || code == "F822" {
                "error"
              } else {
                "warning"
              };
              let full_msg = if code.is_empty() {
                msg_body.to_string()
              } else {
                format!("[{code}] {msg_body}")
              };
              items.push(DiagnosticItem {
                line: row.max(1),
                column: col.max(1),
                end_column: end_col.max(col + 1),
                severity: severity.to_string(),
                message: full_msg,
                source: "ruff".to_string(),
              });
            }
            return items;
          }
        }
      }

      // Fallback to python / python3 -m py_compile for syntax errors
      let py_bin = detect_python_command();
      let Ok(output) = silent_command(&py_bin)
        .args(["-m", "py_compile"])
        .arg(&target)
        .current_dir(&root_path)
        .output()
      else {
        return Vec::new();
      };

      if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        if stderr.trim().is_empty() {
          return Vec::new();
        }
        let line_num = Regex::new(r"line (\d+)")
          .ok()
          .and_then(|re| re.captures(&stderr))
          .and_then(|c| c.get(1))
          .and_then(|m| m.as_str().parse::<usize>().ok())
          .unwrap_or(1);

        let message = stderr
          .lines()
          .rev()
          .find(|l| !l.trim().is_empty())
          .map(|l| l.trim().to_string())
          .unwrap_or_else(|| "Python syntax error".to_string());

        items.push(DiagnosticItem {
          line: line_num.max(1),
          column: 1,
          end_column: 2,
          severity: "error".to_string(),
          message,
          source: py_bin,
        });
      }
    }

    items
  })
  .await
  .map_err(|e| format!("Diagnostics task failed: {e}"))
}

#[tauri::command]
async fn format_document(
  file_path: String,
  content: String,
  state: State<'_, WorkspaceState>,
) -> Result<FormatResult, String> {
  let root = get_workspace_root(&state)?;

  tauri::async_runtime::spawn_blocking(move || {
    let target = ensure_within_root(&root, Path::new(&file_path))?;
    let target_str = target.to_string_lossy().to_string();
    let ext = target
      .extension()
      .and_then(|e| e.to_str())
      .map(|s| s.to_ascii_lowercase())
      .unwrap_or_default();

    match ext.as_str() {
      "cpp" | "cc" | "cxx" | "hpp" | "hh" | "hxx" | "c" | "h" => {
        let arg = format!("--assume-filename={target_str}");
        if let Some(res) = run_formatter_stdin("clang-format", &[&arg], &root, &content) {
          let formatted = res?;
          return Ok(FormatResult {
            formatted,
            formatter: "clang-format".to_string(),
          });
        }
        Err("No C/C++ formatter found. Install clang-format to format C++ files.".to_string())
      }
      "py" | "pyw" => {
        if let Some(res) = run_formatter_stdin(
          "ruff",
          &["format", "--stdin-filename", &target_str, "-"],
          &root,
          &content,
        ) {
          let formatted = res?;
          return Ok(FormatResult {
            formatted,
            formatter: "ruff".to_string(),
          });
        }
        if let Some(res) = run_formatter_stdin("black", &["--quiet", "-"], &root, &content) {
          let formatted = res?;
          return Ok(FormatResult {
            formatted,
            formatter: "black".to_string(),
          });
        }
        Err("No Python formatter found. Install ruff or black to format Python files.".to_string())
      }
      "html" | "htm" | "css" | "scss" | "js" | "mjs" | "cjs" | "jsx" | "ts" | "mts" | "tsx"
      | "json" | "jsonc" | "md" => {
        #[cfg(target_os = "windows")]
        let local_prettier = root.join("node_modules").join(".bin").join("prettier.cmd");
        #[cfg(not(target_os = "windows"))]
        let local_prettier = root.join("node_modules").join(".bin").join("prettier");

        if local_prettier.is_file() {
          let bin = path_to_string(&local_prettier);
          if let Some(res) =
            run_formatter_stdin(&bin, &["--stdin-filepath", &target_str], &root, &content)
          {
            let formatted = res?;
            return Ok(FormatResult {
              formatted,
              formatter: "prettier".to_string(),
            });
          }
        }
        #[cfg(target_os = "windows")]
        let global_candidates: &[&str] = &["prettier.cmd", "prettier"];
        #[cfg(not(target_os = "windows"))]
        let global_candidates: &[&str] = &["prettier"];

        for &candidate in global_candidates {
          if let Some(res) =
            run_formatter_stdin(candidate, &["--stdin-filepath", &target_str], &root, &content)
          {
            let formatted = res?;
            return Ok(FormatResult {
              formatted,
              formatter: "prettier".to_string(),
            });
          }
        }
        Err("No web formatter found. Install prettier to format HTML/CSS/JS/JSON files.".to_string())
      }
      _ => Err("Formatting is not configured for this file type.".to_string()),
    }
  })
  .await
  .map_err(|e| format!("Format task failed: {e}"))?
}

fn collect_git_summary(root_path: &Path) -> GitStatusSummary {
  let empty = GitStatusSummary {
    is_repo: false,
    branch: String::new(),
    staged: Vec::new(),
    unstaged: Vec::new(),
    file_badges: HashMap::new(),
  };

  let Ok(canonical_root_raw) = fs::canonicalize(root_path) else {
    return empty;
  };
  let canonical_root = strip_windows_verbatim(canonical_root_raw);

  let Some(repo_top) = resolve_git_repo_top(&canonical_root) else {
    return empty;
  };

  let Ok(output) = silent_command("git")
    .args(["status", "--porcelain", "-b", "--untracked-files=normal", "--", "."])
    .current_dir(&canonical_root)
    .output()
  else {
    return empty;
  };

  if !output.status.success() {
    return empty;
  }

  let stdout = String::from_utf8_lossy(&output.stdout);
  let mut branch = "HEAD".to_string();
  let mut staged = Vec::new();
  let mut unstaged = Vec::new();
  let mut file_badges = HashMap::new();

  for line in stdout.lines() {
    if let Some(rest) = line.strip_prefix("## ") {
      let clean = rest
        .split("...")
        .next()
        .unwrap_or(rest)
        .trim_start_matches("No commits yet on ")
        .trim();
      if !clean.is_empty() {
        branch = clean.to_string();
      }
      continue;
    }

    if file_badges.len() >= MAX_GIT_STATUS_ENTRIES {
      break;
    }
    if line.len() < 4 {
      continue;
    }

    let bytes = line.as_bytes();
    let x = bytes[0] as char;
    let y = bytes[1] as char;
    let mut raw_path = line[3..].trim();

    if let Some((_, new_part)) = raw_path.rsplit_once(" -> ") {
      raw_path = new_part.trim();
    }
    let unquoted =
      if raw_path.starts_with('"') && raw_path.ends_with('"') && raw_path.len() >= 2 {
        &raw_path[1..raw_path.len() - 1]
      } else {
        raw_path
      };
    let trimmed_path = unquoted.trim_end_matches('/');
    if trimmed_path.is_empty() {
      continue;
    }

    let full_path = join_git_rel_path(&repo_top, trimmed_path);
    let full_path_str = path_to_string(&full_path);
    let rel_to_workspace = full_path
      .strip_prefix(&canonical_root)
      .unwrap_or(Path::new(trimmed_path))
      .to_string_lossy()
      .replace('\\', "/");
    let name = full_path
      .file_name()
      .map(|n| n.to_string_lossy().to_string())
      .unwrap_or_else(|| trimmed_path.to_string());

    if x == '?' && y == '?' {
      file_badges.insert(full_path_str.clone(), "U".to_string());
      unstaged.push(GitChangeItem {
        path: full_path_str,
        relative_path: rel_to_workspace,
        name,
        status: "U".to_string(),
        staged: false,
      });
      continue;
    }

    if x != ' ' && x != '?' {
      let badge = match x {
        'A' => "A",
        'D' => "D",
        _ => "M",
      };
      file_badges.insert(full_path_str.clone(), badge.to_string());
      staged.push(GitChangeItem {
        path: full_path_str.clone(),
        relative_path: rel_to_workspace.clone(),
        name: name.clone(),
        status: badge.to_string(),
        staged: true,
      });
    }

    if y != ' ' && y != '?' {
      let badge = match y {
        'D' => "D",
        'A' => "A",
        _ => "M",
      };
      file_badges.insert(full_path_str.clone(), badge.to_string());
      unstaged.push(GitChangeItem {
        path: full_path_str,
        relative_path: rel_to_workspace,
        name,
        status: badge.to_string(),
        staged: false,
      });
    }
  }

  GitStatusSummary {
    is_repo: true,
    branch,
    staged,
    unstaged,
    file_badges,
  }
}

#[tauri::command]
async fn git_status(state: State<'_, WorkspaceState>) -> Result<GitStatusSummary, String> {
  let root = match state.root.lock() {
    Ok(guard) => guard.clone(),
    Err(_) => {
      return Ok(GitStatusSummary {
        is_repo: false,
        branch: String::new(),
        staged: Vec::new(),
        unstaged: Vec::new(),
        file_badges: HashMap::new(),
      })
    }
  };

  let Some(root_path) = root else {
    return Ok(GitStatusSummary {
      is_repo: false,
      branch: String::new(),
      staged: Vec::new(),
      unstaged: Vec::new(),
      file_badges: HashMap::new(),
    });
  };

  tauri::async_runtime::spawn_blocking(move || collect_git_summary(&root_path))
    .await
    .map_err(|e| format!("Git status task failed: {e}"))
}

#[tauri::command]
async fn git_diff(
  file_path: String,
  staged: bool,
  state: State<'_, WorkspaceState>,
) -> Result<GitDiffResult, String> {
  let root = get_workspace_root(&state)?;

  tauri::async_runtime::spawn_blocking(move || {
    let canonical_root = strip_windows_verbatim(
      fs::canonicalize(&root).map_err(|e| format!("Failed to resolve workspace root: {e}"))?,
    );
    let repo_top =
      resolve_git_repo_top(&canonical_root).ok_or_else(|| "Workspace is not a Git repository.".to_string())?;
    let target = ensure_within_root(&root, Path::new(&file_path))?;

    let rel_repo = target
      .strip_prefix(&repo_top)
      .map_err(|_| "File is outside the Git repository.".to_string())?;
    let rel_workspace = target
      .strip_prefix(&canonical_root)
      .unwrap_or(rel_repo)
      .to_string_lossy()
      .replace('\\', "/");
    let name = target
      .file_name()
      .map(|n| n.to_string_lossy().to_string())
      .unwrap_or_else(|| rel_workspace.clone());

    // Check if untracked so we can synthesize a readable added-lines diff
    let status_out = silent_command("git")
      .args(["status", "--porcelain", "--"])
      .arg(rel_repo)
      .current_dir(&repo_top)
      .output()
      .map_err(|e| format!("Git status check failed: {e}"))?;
    let status_str = String::from_utf8_lossy(&status_out.stdout);
    let is_untracked = status_str.trim_start().starts_with("??");

    if is_untracked && !staged {
      if is_binary_extension(&target) {
        return Ok(GitDiffResult {
          path: path_to_string(&target),
          relative_path: rel_workspace,
          name,
          diff: "Binary file (untracked) — preview unavailable.".to_string(),
          staged: false,
          is_untracked: true,
        });
      }
      let meta = fs::metadata(&target).map_err(|e| format!("Could not inspect file: {e}"))?;
      if !meta.is_file() {
        return Ok(GitDiffResult {
          path: path_to_string(&target),
          relative_path: rel_workspace,
          name,
          diff: "Untracked directory — expand in Explorer to inspect files.".to_string(),
          staged: false,
          is_untracked: true,
        });
      }
      if meta.len() > MAX_DIFF_FILE_BYTES {
        return Ok(GitDiffResult {
          path: path_to_string(&target),
          relative_path: rel_workspace,
          name,
          diff: "Untracked file is larger than 1 MB — preview skipped.".to_string(),
          staged: false,
          is_untracked: true,
        });
      }
      let bytes = fs::read(&target).map_err(|e| format!("Could not read untracked file: {e}"))?;
      if bytes.iter().take(4096).any(|&b| b == 0) {
        return Ok(GitDiffResult {
          path: path_to_string(&target),
          relative_path: rel_workspace,
          name,
          diff: "Binary file (untracked) — preview unavailable.".to_string(),
          staged: false,
          is_untracked: true,
        });
      }
      let text = String::from_utf8_lossy(&bytes);
      let line_count = text.lines().count();
      let mut synth = format!("--- /dev/null\n+++ b/{rel_workspace}\n@@ -0,0 +1,{line_count} @@\n");
      for line in text.lines() {
        synth.push('+');
        synth.push_str(line);
        synth.push('\n');
      }
      return Ok(GitDiffResult {
        path: path_to_string(&target),
        relative_path: rel_workspace,
        name,
        diff: synth,
        staged: false,
        is_untracked: true,
      });
    }

    let mut args = vec!["diff", "--no-color"];
    if staged {
      args.push("--cached");
    }
    args.push("--");

    let diff_out = silent_command("git")
      .args(&args)
      .arg(rel_repo)
      .current_dir(&repo_top)
      .output()
      .map_err(|e| format!("Git diff failed: {e}"))?;

    let diff_text = String::from_utf8_lossy(&diff_out.stdout).to_string();

    Ok(GitDiffResult {
      path: path_to_string(&target),
      relative_path: rel_workspace,
      name,
      diff: diff_text,
      staged,
      is_untracked: false,
    })
  })
  .await
  .map_err(|e| format!("Git diff task failed: {e}"))?
}

#[tauri::command]
async fn git_stage(
  file_path: String,
  state: State<'_, WorkspaceState>,
) -> Result<(), String> {
  let root = get_workspace_root(&state)?;

  tauri::async_runtime::spawn_blocking(move || {
    let canonical_root = strip_windows_verbatim(
      fs::canonicalize(&root).map_err(|e| format!("Failed to resolve workspace root: {e}"))?,
    );
    let repo_top =
      resolve_git_repo_top(&canonical_root).ok_or_else(|| "Workspace is not a Git repository.".to_string())?;
    let target = ensure_within_root(&root, Path::new(&file_path))?;
    let rel_repo = target
      .strip_prefix(&repo_top)
      .map_err(|_| "File is outside the Git repository.".to_string())?;

    let out = silent_command("git")
      .args(["add", "--"])
      .arg(rel_repo)
      .current_dir(&repo_top)
      .output()
      .map_err(|e| format!("Failed to stage file: {e}"))?;

    if !out.status.success() {
      let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
      return Err(if err.is_empty() { "git add failed.".to_string() } else { err });
    }
    Ok(())
  })
  .await
  .map_err(|e| format!("Git stage task failed: {e}"))?
}

#[tauri::command]
async fn git_unstage(
  file_path: String,
  state: State<'_, WorkspaceState>,
) -> Result<(), String> {
  let root = get_workspace_root(&state)?;

  tauri::async_runtime::spawn_blocking(move || {
    let canonical_root = strip_windows_verbatim(
      fs::canonicalize(&root).map_err(|e| format!("Failed to resolve workspace root: {e}"))?,
    );
    let repo_top =
      resolve_git_repo_top(&canonical_root).ok_or_else(|| "Workspace is not a Git repository.".to_string())?;
    let target = ensure_within_root(&root, Path::new(&file_path))?;
    let rel_repo = target
      .strip_prefix(&repo_top)
      .map_err(|_| "File is outside the Git repository.".to_string())?;

    let restore = silent_command("git")
      .args(["restore", "--staged", "--"])
      .arg(rel_repo)
      .current_dir(&repo_top)
      .output();

    if let Ok(out) = restore {
      if out.status.success() {
        return Ok(());
      }
    }

    // Fallback for repos without an initial commit yet
    let rm_cached = silent_command("git")
      .args(["rm", "--cached", "--"])
      .arg(rel_repo)
      .current_dir(&repo_top)
      .output()
      .map_err(|e| format!("Failed to unstage file: {e}"))?;

    if !rm_cached.status.success() {
      let err = String::from_utf8_lossy(&rm_cached.stderr).trim().to_string();
      return Err(if err.is_empty() { "Could not unstage file.".to_string() } else { err });
    }
    Ok(())
  })
  .await
  .map_err(|e| format!("Git unstage task failed: {e}"))?
}

#[tauri::command]
async fn git_commit(
  message: String,
  state: State<'_, WorkspaceState>,
) -> Result<String, String> {
  let trimmed = message.trim().to_string();
  if trimmed.is_empty() {
    return Err("Enter a commit message before committing.".to_string());
  }

  let root = get_workspace_root(&state)?;

  tauri::async_runtime::spawn_blocking(move || {
    let canonical_root = strip_windows_verbatim(
      fs::canonicalize(&root).map_err(|e| format!("Failed to resolve workspace root: {e}"))?,
    );
    let repo_top =
      resolve_git_repo_top(&canonical_root).ok_or_else(|| "Workspace is not a Git repository.".to_string())?;

    let out = silent_command("git")
      .args(["commit", "-m", &trimmed])
      .current_dir(&repo_top)
      .output()
      .map_err(|e| format!("Failed to run git commit: {e}"))?;

    if !out.status.success() {
      let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
      let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
      let detail = if !stderr.is_empty() { stderr } else { stdout };
      return Err(if detail.is_empty() {
        "Nothing staged to commit.".to_string()
      } else {
        detail
      });
    }

    let first_line = String::from_utf8_lossy(&out.stdout)
      .lines()
      .next()
      .unwrap_or("Commit created.")
      .trim()
      .to_string();
    Ok(first_line)
  })
  .await
  .map_err(|e| format!("Git commit task failed: {e}"))?
}

#[tauri::command]
async fn get_runtime_env() -> Result<RuntimeEnvInfo, String> {
  tauri::async_runtime::spawn_blocking(|| {
    #[cfg(target_os = "windows")]
    let (path_sep, default_shell) = ("\\", "powershell");

    #[cfg(not(target_os = "windows"))]
    let (path_sep, default_shell) = ("/", "posix");

    RuntimeEnvInfo {
      os: std::env::consts::OS.to_string(),
      path_sep: path_sep.to_string(),
      default_shell: default_shell.to_string(),
      python_command: detect_python_command(),
    }
  })
  .await
  .map_err(|e| format!("Runtime env detection failed: {e}"))
}

#[tauri::command]
fn terminal_spawn(
  app: AppHandle,
  cwd: Option<String>,
  cols: u16,
  rows: u16,
  workspace: State<'_, WorkspaceState>,
  term_state: State<'_, TerminalState>,
) -> Result<TerminalSpawnResult, String> {
  {
    let mut guard = term_state
      .session
      .lock()
      .map_err(|_| "Terminal lock poisoned".to_string())?;
    if let Some(mut old) = guard.take() {
      let _ = old.child.kill();
    }
  }

  let resolved_cwd = strip_windows_verbatim(
    cwd
      .filter(|s| !s.trim().is_empty())
      .map(PathBuf::from)
      .filter(|p| p.is_dir())
      .or_else(|| workspace.root.lock().ok().and_then(|g| g.clone()))
      .or_else(|| std::env::current_dir().ok())
      .unwrap_or_else(|| PathBuf::from(".")),
  );

  let pty_system = native_pty_system();
  let pair = pty_system
    .openpty(PtySize {
      rows: rows.max(4),
      cols: cols.max(20),
      pixel_width: 0,
      pixel_height: 0,
    })
    .map_err(|e| format!("Failed to open PTY: {e}"))?;

  #[cfg(target_os = "windows")]
  let candidates: Vec<(String, Vec<&str>, &str)> = {
    let comspec = std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".to_string());
    let mut list = vec![
      ("powershell.exe".to_string(), vec!["-NoLogo"], "powershell"),
      (comspec, Vec::new(), "cmd"),
    ];
    if list[1].0.to_ascii_lowercase() != "cmd.exe" {
      list.push(("cmd.exe".to_string(), Vec::new(), "cmd"));
    }
    list
  };

  #[cfg(not(target_os = "windows"))]
  let candidates: Vec<(String, Vec<&str>, &str)> = {
    let user_shell = std::env::var("SHELL")
      .ok()
      .filter(|s| !s.trim().is_empty())
      .unwrap_or_else(|| "/bin/bash".to_string());
    let mut list = vec![(user_shell.clone(), Vec::new(), "posix")];
    if user_shell != "/bin/bash" {
      list.push(("/bin/bash".to_string(), Vec::new(), "posix"));
    }
    if user_shell != "/bin/sh" {
      list.push(("/bin/sh".to_string(), Vec::new(), "posix"));
    }
    list
  };

  let mut spawned: Option<(Box<dyn Child + Send + Sync>, &str)> = None;
  let mut last_err = String::new();

  for (program, args, shell_kind) in &candidates {
    let mut cmd = CommandBuilder::new(program);
    for arg in args {
      cmd.arg(arg);
    }
    cmd.cwd(&resolved_cwd);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");

    match pair.slave.spawn_command(cmd) {
      Ok(child) => {
        spawned = Some((child, *shell_kind));
        break;
      }
      Err(e) => {
        last_err = format!("Failed to spawn shell '{program}': {e}");
      }
    }
  }

  let (child, shell_kind) = spawned.ok_or_else(|| {
    if last_err.is_empty() {
      "Failed to spawn terminal shell.".to_string()
    } else {
      last_err
    }
  })?;

  drop(pair.slave);

  let mut reader = pair
    .master
    .try_clone_reader()
    .map_err(|e| format!("Failed to attach PTY reader: {e}"))?;

  let writer = pair
    .master
    .take_writer()
    .map_err(|e| format!("Failed to attach PTY writer: {e}"))?;

  {
    let mut guard = term_state
      .session
      .lock()
      .map_err(|_| "Terminal lock poisoned".to_string())?;
    *guard = Some(PtySession {
      master: pair.master,
      writer,
      child,
    });
  }

  std::thread::spawn(move || {
    let mut buf = [0u8; 4096];
    loop {
      match reader.read(&mut buf) {
        Ok(0) => {
          let _ = app.emit("terminal-exit", ());
          break;
        }
        Ok(n) => {
          let data = String::from_utf8_lossy(&buf[..n]).to_string();
          let _ = app.emit("terminal-output", TerminalOutputPayload { data });
        }
        Err(_) => {
          let _ = app.emit("terminal-exit", ());
          break;
        }
      }
    }
  });

  Ok(TerminalSpawnResult {
    cwd: path_to_string(&resolved_cwd),
    shell: shell_kind.to_string(),
  })
}

#[tauri::command]
fn terminal_write(
  data: String,
  term_state: State<'_, TerminalState>,
) -> Result<(), String> {
  let mut guard = term_state
    .session
    .lock()
    .map_err(|_| "Terminal lock poisoned".to_string())?;

  let session = guard
    .as_mut()
    .ok_or_else(|| "Terminal session is not running.".to_string())?;

  session
    .writer
    .write_all(data.as_bytes())
    .map_err(|e| format!("Failed to write to terminal: {e}"))?;
  session
    .writer
    .flush()
    .map_err(|e| format!("Failed to flush terminal input: {e}"))?;
  Ok(())
}

#[tauri::command]
fn terminal_resize(
  cols: u16,
  rows: u16,
  term_state: State<'_, TerminalState>,
) -> Result<(), String> {
  let guard = term_state
    .session
    .lock()
    .map_err(|_| "Terminal lock poisoned".to_string())?;

  let Some(session) = guard.as_ref() else {
    return Ok(());
  };

  session
    .master
    .resize(PtySize {
      rows: rows.max(2),
      cols: cols.max(10),
      pixel_width: 0,
      pixel_height: 0,
    })
    .map_err(|e| format!("Failed to resize PTY: {e}"))
}

#[tauri::command]
fn terminal_kill(term_state: State<'_, TerminalState>) -> Result<(), String> {
  let mut guard = term_state
    .session
    .lock()
    .map_err(|_| "Terminal lock poisoned".to_string())?;
  if let Some(mut session) = guard.take() {
    let _ = session.child.kill();
  }
  Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let res = tauri::Builder::default()
    .manage(WorkspaceState {
      root: Mutex::new(None),
    })
    .manage(TerminalState {
      session: Mutex::new(None),
    })
    .plugin(tauri_plugin_dialog::init())
    .invoke_handler(tauri::generate_handler![
      pick_folder,
      open_workspace_path,
      list_directory,
      list_workspace_files,
      read_text_file,
      write_text_file,
      create_file,
      create_text_file,
      create_folder,
      rename_path,
      duplicate_file,
      delete_path,
      search_workspace,
      check_diagnostics,
      format_document,
      git_status,
      git_diff,
      git_stage,
      git_unstage,
      git_commit,
      get_runtime_env,
      terminal_spawn,
      terminal_write,
      terminal_resize,
      terminal_kill
    ])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!());

  if let Err(err) = res {
    eprintln!("Material IDE failed to start: {err}");
  }
}
