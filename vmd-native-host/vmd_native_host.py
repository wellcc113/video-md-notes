import json
import os
import re
import struct
import subprocess
import sys
import threading
import time
from datetime import datetime
from pathlib import Path, PureWindowsPath

CONFIG_PATH = Path.home() / ".vmd_notes_host.json"

stdout_lock = threading.Lock()
state_lock = threading.Lock()

active_folder: Path | None = None
watched_file: str = ""
watched_mtime_ms: int = 0

IGNORED_DIRECTORIES = {".obsidian", ".git", "node_modules"}
WINDOWS_RESERVED_NAMES = {"CON", "PRN", "AUX", "NUL"} | {
    f"{prefix}{number}"
    for prefix in ("COM", "LPT")
    for number in range(1, 10)
}


def is_safe_path_component(part: str) -> bool:
    if not part or part in {".", ".."} or part != part.rstrip(" .") or ":" in part or "\x00" in part:
        return False
    device_name = part.split(".", 1)[0].upper()
    return device_name not in WINDOWS_RESERVED_NAMES


def load_config() -> None:
    global active_folder
    if CONFIG_PATH.exists():
        try:
            data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            folder_str = data.get("folderPath", "")
            if folder_str and Path(folder_str).is_dir():
                active_folder = Path(folder_str).resolve()
        except Exception:
            pass


def save_config(folder: Path) -> None:
    try:
        CONFIG_PATH.write_text(
            json.dumps({"folderPath": str(folder)}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
    except Exception:
        pass


def send_message(payload: dict) -> None:
    raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    header = struct.pack("<I", len(raw))
    with stdout_lock:
        sys.stdout.buffer.write(header)
        sys.stdout.buffer.write(raw)
        sys.stdout.buffer.flush()


def read_message() -> dict | None:
    header = sys.stdin.buffer.read(4)
    if not header or len(header) < 4:
        return None
    msg_len = struct.unpack("<I", header)[0]
    body = sys.stdin.buffer.read(msg_len)
    if not body or len(body) < msg_len:
        return None
    return json.loads(body.decode("utf-8"))


def normalize_md_relative_name(raw_name: str, parent_path: str = "") -> str | None:
    raw = str(raw_name or "").strip().replace("\\", "/")
    parent = str(parent_path or "").strip().replace("\\", "/")

    if parent.startswith("/") or PureWindowsPath(parent).drive:
        return None
    parent = parent.strip("/")
    if raw:
        if raw.startswith("/") or PureWindowsPath(raw).drive:
            return None
        parts = raw.split("/")
        if any(part in {"", ".", ".."} for part in parts):
            return None
        if len(parts) == 1 and parent:
            parent_parts = parent.split("/")
            if any(part in {"", ".", ".."} for part in parent_parts):
                return None
            parts = parent_parts + parts
    else:
        parts = parent.split("/") if parent else []
        if any(part in {"", ".", ".."} for part in parts):
            return None
        parts.append(datetime.now().strftime("筆記_%Y-%m-%d_%H%M"))

    parts = [re.sub(r'[<>:"|?*\x00]', "_", part).rstrip(" .") for part in parts]
    if not parts or any(not part or part.startswith(".") or part.lower() in IGNORED_DIRECTORIES
                        for part in parts[:-1]):
        return None
    if not parts[-1]:
        return None
    if not parts[-1].lower().endswith(".md"):
        parts[-1] += ".md"
    return "/".join(parts)


def resolve_safe_md_path(file_name: str) -> Path | None:
    if not active_folder or not isinstance(file_name, str) or not file_name:
        return None
    relative_name = file_name.replace("\\", "/")
    if "\x00" in relative_name or relative_name.startswith("/") or PureWindowsPath(relative_name).drive:
        return None
    parts = relative_name.split("/")
    if any(not is_safe_path_component(part) for part in parts):
        return None
    if any(part.startswith(".") or part.lower() in IGNORED_DIRECTORIES for part in parts[:-1]):
        return None

    try:
        root = active_folder.resolve()
        unresolved_candidate = root / Path(*parts)
        current = root
        for part in parts:
            current = current / part
            if current.is_symlink():
                return None
        candidate = unresolved_candidate.resolve()
        candidate.relative_to(root)
    except (OSError, RuntimeError, ValueError):
        return None
    if candidate == root or candidate.suffix.lower() != ".md":
        return None
    return candidate


def is_safe_directory(root: Path, directory: Path) -> bool:
    if directory.is_symlink():
        return False
    try:
        directory.resolve().relative_to(root.resolve())
        return True
    except (OSError, RuntimeError, ValueError):
        return False


def is_hidden_directory(directory: Path) -> bool:
    if directory.name.startswith(".") or directory.name.lower() in IGNORED_DIRECTORIES:
        return True
    try:
        return bool(getattr(directory.stat(), "st_file_attributes", 0) & 0x2)
    except OSError:
        return True


def pick_folder_dialog(initial_dir: Path | None) -> str:
    # 優先使用 Python 內建 tkinter 原生視窗（置頂顯示）
    try:
        import tkinter as tk
        from tkinter import filedialog

        root = tk.Tk()
        root.withdraw()
        root.attributes("-topmost", True)
        root.lift()
        chosen = filedialog.askdirectory(
            parent=root,
            title="選擇本機 Obsidian 筆記資料夾",
            initialdir=str(initial_dir) if initial_dir else str(Path.home()),
        )
        root.destroy()
        return chosen or ""
    except Exception:
        # 備援：呼叫 PowerShell Windows Forms 資料夾選擇視窗
        ps_script = (
            "Add-Type -AssemblyName System.Windows.Forms; "
            "$d = New-Object System.Windows.Forms.FolderBrowserDialog; "
            "$d.Description = '選擇本機 Obsidian 筆記資料夾'; "
            "if ($d.ShowDialog() -eq 'OK') { Write-Output $d.SelectedPath }"
        )
        res = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_script],
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        return res.stdout.strip()


def watcher_loop() -> None:
    global watched_mtime_ms
    while True:
        time.sleep(1.0)
        with state_lock:
            folder = active_folder
            fname = watched_file
            last_mtime = watched_mtime_ms

        if not folder or not fname:
            continue

        try:
            with state_lock:
                fpath = resolve_safe_md_path(fname)
            if not fpath:
                continue
            if not fpath.is_file():
                continue
            current_mtime_ms = int(fpath.stat().st_mtime * 1000)
            if current_mtime_ms > last_mtime + 50:
                content = fpath.read_text(encoding="utf-8")
                with state_lock:
                    if watched_file != fname or active_folder != folder:
                        continue
                    watched_mtime_ms = current_mtime_ms
                send_message(
                    {
                        "type": "VMD_FS_EXTERNAL_UPDATE",
                        "fileName": fname,
                        "content": content,
                        "lastModified": current_mtime_ms,
                    }
                )
        except Exception:
            pass


def handle_request(msg: dict) -> dict:
    global active_folder, watched_file, watched_mtime_ms
    msg_type = msg.get("type", "")

    if msg_type == "VMD_FS_STATUS":
        with state_lock:
            if active_folder and active_folder.is_dir():
                return {
                    "ok": True,
                    "status": "granted",
                    "folderName": active_folder.name,
                }
            return {"ok": True, "status": "unlinked", "folderName": ""}

    if msg_type == "VMD_FS_PICK_FOLDER":
        chosen = pick_folder_dialog(active_folder)
        if not chosen:
            return {"ok": False, "cancelled": True}
        picked_path = Path(chosen).resolve()
        if not picked_path.is_dir():
            return {"ok": False, "error": "無效的資料夾路徑"}
        with state_lock:
            active_folder = picked_path
            watched_file = ""
            watched_mtime_ms = 0
        save_config(picked_path)
        return {"ok": True, "status": "granted", "folderName": picked_path.name}

    if msg_type == "VMD_FS_LIST":
        with state_lock:
            folder = active_folder
        if not folder or not folder.is_dir():
            return {"ok": False, "status": "unlinked", "files": []}

        files = []
        for root, dirnames, filenames in os.walk(folder, topdown=True, followlinks=False):
            root_path = Path(root)
            dirnames[:] = [
                dirname for dirname in dirnames
                if not is_hidden_directory(root_path / dirname)
                and is_safe_directory(folder, root_path / dirname)
            ]
            for filename in filenames:
                if not filename.lower().endswith(".md"):
                    continue
                entry = root_path / filename
                relative_name = entry.relative_to(folder).as_posix()
                safe_path = resolve_safe_md_path(relative_name)
                if not safe_path or not safe_path.is_file():
                    continue
                try:
                    mtime_ms = int(safe_path.stat().st_mtime * 1000)
                except Exception:
                    mtime_ms = 0
                files.append({"name": relative_name, "lastModified": mtime_ms})

        files.sort(key=lambda x: x["lastModified"], reverse=True)
        return {
            "ok": True,
            "status": "granted",
            "folderName": folder.name,
            "files": files,
        }

    if msg_type in {"VMD_FS_READ", "VMD_FS_READ_PREVIEW"}:
        fname = msg.get("fileName", "")
        with state_lock:
            fpath = resolve_safe_md_path(fname)
        if not fpath or not fpath.is_file():
            return {"ok": False, "error": "找不到檔案"}
        try:
            fname = fpath.relative_to(active_folder.resolve()).as_posix()
            content = fpath.read_text(encoding="utf-8")
            mtime_ms = int(fpath.stat().st_mtime * 1000)
            if msg_type == "VMD_FS_READ":
                with state_lock:
                    watched_file = fname
                    watched_mtime_ms = mtime_ms
            return {
                "ok": True,
                "fileName": fname,
                "content": content,
                "lastModified": mtime_ms,
            }
        except Exception as e:
            return {"ok": False, "error": str(e)}

    if msg_type == "VMD_FS_WRITE":
        fname = msg.get("fileName", "")
        content = msg.get("content", "")
        with state_lock:
            fpath = resolve_safe_md_path(fname)
        if not fpath or not fpath.is_file():
            return {"ok": False, "status": "unlinked", "error": "未連結資料夾或檔名無效"}
        try:
            fname = fpath.relative_to(active_folder.resolve()).as_posix()
            with state_lock:
                with open(fpath, "w", encoding="utf-8", newline="\n") as f:
                    f.write(content)
                mtime_ms = int(fpath.stat().st_mtime * 1000)
                if watched_file == fname:
                    watched_mtime_ms = mtime_ms
            return {"ok": True, "fileName": fname, "lastModified": mtime_ms}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    if msg_type == "VMD_FS_CREATE":
        with state_lock:
            folder = active_folder
        if not folder or not folder.is_dir():
            return {"ok": False, "status": "unlinked"}

        fname = normalize_md_relative_name(
            msg.get("fileName", ""),
            msg.get("parentPath", ""),
        )
        if not fname:
            return {"ok": False, "error": "檔名或相對路徑無效"}
        with state_lock:
            fpath = resolve_safe_md_path(fname)
        if not fpath:
            return {"ok": False, "error": "檔名或相對路徑無效"}
        initial_content = msg.get("initialContent", "")
        try:
            if fpath.is_file():
                content = fpath.read_text(encoding="utf-8")
                mtime_ms = int(fpath.stat().st_mtime * 1000)
                return {
                    "ok": True,
                    "existed": True,
                    "fileName": fname,
                    "content": content,
                    "lastModified": mtime_ms,
                }
            fpath.parent.mkdir(parents=True, exist_ok=True)
            with state_lock:
                fpath = resolve_safe_md_path(fname)
            if not fpath:
                return {"ok": False, "error": "檔名或相對路徑無效"}
            with open(fpath, "x", encoding="utf-8", newline="\n") as f:
                f.write(initial_content)
            mtime_ms = int(fpath.stat().st_mtime * 1000)
            return {
                "ok": True,
                "existed": False,
                "fileName": fname,
                "content": initial_content,
                "lastModified": mtime_ms,
            }
        except Exception as e:
            return {"ok": False, "error": str(e)}

    if msg_type == "VMD_FS_RENAME":
        old_name = msg.get("fileName", "")
        new_name = normalize_md_relative_name(msg.get("newFileName", ""))
        if not new_name:
            return {"ok": False, "error": "新檔名或相對路徑無效"}
        with state_lock:
            source = resolve_safe_md_path(old_name)
            target = resolve_safe_md_path(new_name)
            if not source or not target or not source.is_file():
                return {"ok": False, "error": "找不到要重新命名的 Markdown 檔案"}
            canonical_old_name = source.relative_to(active_folder.resolve()).as_posix()
            canonical_new_name = target.relative_to(active_folder.resolve()).as_posix()
            if source == target:
                return {"ok": True, "fileName": canonical_new_name, "lastModified": int(source.stat().st_mtime * 1000)}
            if target.exists():
                return {"ok": False, "error": "目標檔案已存在"}
            try:
                target.parent.mkdir(parents=True, exist_ok=True)
                source = resolve_safe_md_path(old_name)
                target = resolve_safe_md_path(new_name)
                if not source or not target or not source.is_file():
                    return {"ok": False, "error": "檔案路徑無效"}
                if target.exists():
                    return {"ok": False, "error": "目標檔案已存在"}
                source.rename(target)
                mtime_ms = int(target.stat().st_mtime * 1000)
                if watched_file == canonical_old_name:
                    watched_file = canonical_new_name
                    watched_mtime_ms = mtime_ms
            except Exception as e:
                return {"ok": False, "error": str(e)}
        return {
            "ok": True,
            "fileName": canonical_new_name,
            "lastModified": mtime_ms,
        }

    if msg_type == "VMD_FS_DELETE":
        fname = msg.get("fileName", "")
        with state_lock:
            fpath = resolve_safe_md_path(fname)
            if not fpath or not fpath.is_file():
                return {"ok": False, "error": "找不到要刪除的 Markdown 檔案"}
            canonical_name = fpath.relative_to(active_folder.resolve()).as_posix()
            try:
                fpath.unlink()
                if watched_file == canonical_name:
                    watched_file = ""
                    watched_mtime_ms = 0
            except Exception as e:
                return {"ok": False, "error": str(e)}
        return {"ok": True, "fileName": canonical_name}

    return {"ok": False, "error": f"Unknown message type: {msg_type}"}


def main() -> None:
    load_config()
    t = threading.Thread(target=watcher_loop, daemon=True)
    t.start()

    while True:
        msg = read_message()
        if msg is None:
            break
        req_id = msg.get("id")
        res = handle_request(msg)
        if req_id is not None:
            res["id"] = req_id
        send_message(res)


if __name__ == "__main__":
    main()