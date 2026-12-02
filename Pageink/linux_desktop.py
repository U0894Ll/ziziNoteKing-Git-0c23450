"""Desktop integration for Debian and Ubuntu."""
import csv
import io
import os
import shutil
import subprocess
import webbrowser
from pathlib import Path


def data_directory():
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "pageink"


def open_reader(url):
    for command in ("chromium", "chromium-browser", "google-chrome", "microsoft-edge"):
        executable = shutil.which(command)
        if executable:
            subprocess.Popen([executable, "--app=" + url])
            return
    webbrowser.open(url)


def choose_folder():
    picker = shutil.which("zenity")
    if not picker:
        raise ValueError("可直接输入文件夹路径，也可安装 zenity 使用文件夹选择器。")
    dialog = subprocess.run([picker, "--file-selection", "--directory", "--title=选择书架文件夹"],
                            stdout=subprocess.PIPE, text=True)
    return dialog.stdout.rstrip("\n") if dialog.returncode == 0 else ""


def recognize(image, width, height):
    languages = subprocess.run(["tesseract", "--list-langs"], capture_output=True,
                               check=True, text=True, timeout=15).stdout.splitlines()[1:]
    selected = "+".join(lang for lang in ("chi_sim", "eng") if lang in languages)
    if not selected:
        raise ValueError("请安装 tesseract-ocr-chi-sim 或 tesseract-ocr-eng。")
    proc = subprocess.run(["tesseract", str(image), "stdout", "-l", selected, "tsv"],
                          capture_output=True, timeout=90)
    if proc.returncode:
        raise ValueError("Tesseract 识别失败：" + proc.stderr.decode("utf-8", "replace").strip())
    groups = {}
    for row in csv.DictReader(io.StringIO(proc.stdout.decode("utf-8")), delimiter="\t", quoting=csv.QUOTE_NONE):
        if row["level"] != "5" or not row["text"].strip():
            continue
        key = tuple(row[k] for k in ("block_num", "par_num", "line_num"))
        x, y, w, h = (int(row[k]) for k in ("left", "top", "width", "height"))
        groups.setdefault(key, []).append([row["text"], x / width, y / height,
                                          (x + w) / width, (y + h) / height])
    return list(groups.values())
