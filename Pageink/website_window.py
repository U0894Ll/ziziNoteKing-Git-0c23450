import ctypes
import re
import subprocess
import threading
from pathlib import Path
from urllib.parse import urlsplit


class WebsiteWindow:
    def __init__(self):
        self.lock=threading.Lock()
        self.process=None
        self.args=None

    def show(self,data,url,brightness,accent):
        parts=urlsplit(url)
        if url and (parts.scheme!="https" or not parts.hostname or parts.username is not None or parts.password is not None):
            raise ValueError("请在设置里填写有效的 HTTPS 入口地址")
        if not re.fullmatch(r"#[0-9a-fA-F]{6}",accent):accent="#78629c"
        path=Path(__file__).resolve().parent/"sites"/"PageinkSites.exe"
        args=[str(path),url,str(data.resolve()),"dark" if brightness=="dark" else "light",accent]
        with self.lock:
            if self.process is not None and self.process.poll() is None and self.args==args:
                from ctypes import wintypes
                user=ctypes.windll.user32
                @ctypes.WINFUNCTYPE(wintypes.BOOL,wintypes.HWND,wintypes.LPARAM)
                def visit(hwnd,_):
                    pid=wintypes.DWORD()
                    user.GetWindowThreadProcessId(hwnd,ctypes.byref(pid))
                    if pid.value==self.process.pid and user.IsWindowVisible(hwnd):
                        if user.IsIconic(hwnd):user.ShowWindow(hwnd,9)
                        user.SetForegroundWindow(hwnd)
                        return False
                    return True
                user.EnumWindows(visit,0)
                return
            self.process=subprocess.Popen(args,cwd=path.parent)
            self.args=args
