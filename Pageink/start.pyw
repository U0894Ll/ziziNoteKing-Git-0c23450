from pathlib import Path
import ctypes
import os
import sys
import traceback

base = Path(__file__).resolve().parent
sys.path.insert(0, str(base))
try:
    import reader
    reader.main()
except Exception:
    log = Path(os.environ.get("LOCALAPPDATA", base)) / "Pageink" / "startup-error.txt"
    log.parent.mkdir(parents=True, exist_ok=True)
    log.write_text(traceback.format_exc(), encoding="utf8")
    ctypes.windll.user32.MessageBoxW(None, "启动失败。诊断信息保存在：\n" + str(log), "滋滋笔记大王", 16)

