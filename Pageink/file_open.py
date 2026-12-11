"""Books opened from the file manager ("Open with").

The launcher passes the chosen files on the command line. If a reader window is already open,
the new process hands the files to it and exits; otherwise this process opens them itself.
Either way the reader page picks up the imported books with a long poll (/api/wait-open).
"""
import hmac
import json
import os
import secrets
import select
import socket
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

SUPPORTED = {".pdf", ".epub", ".mobi"}


def requested_files(argv):
    """Existing book files among the command-line arguments, as absolute paths."""
    files = []
    for arg in argv:
        if arg.startswith("--"):
            continue
        path = Path(arg).expanduser()
        if path.suffix.lower() in SUPPORTED and path.is_file():
            files.append(str(path.resolve()))
    return files


def connected(sock):
    """False once the other side closed the connection (a closed page ends its long poll)."""
    try:
        readable, _, _ = select.select([sock], [], [], 0)
        return not readable or sock.recv(1, socket.MSG_PEEK) != b""
    except OSError:
        return False


class OpenQueue:
    """Books waiting for the reader page, plus whether a page is listening at all."""

    def __init__(self):
        self.condition = threading.Condition()
        self.items = []
        self.waiting = 0
        self.last_poll = 0.0

    def put(self, items):
        with self.condition:
            self.items.extend(items)
            self.condition.notify_all()

    def take(self, timeout, alive=lambda: True):
        """Wait for books; return [] early, leaving them queued, if the page goes away."""
        deadline = time.monotonic() + timeout
        gone = False
        with self.condition:
            self.waiting += 1
            try:
                while not self.items and time.monotonic() < deadline and alive():
                    self.condition.wait(min(1.0, max(0.0, deadline - time.monotonic())))
                if not alive():
                    gone = True
                    return []
                items, self.items = self.items, []
                return items
            finally:
                self.waiting -= 1
                self.last_poll = 0.0 if gone else time.monotonic()

    def has_window(self):
        # The page polls again right after each answer, so a gap of a few seconds means it is gone.
        with self.condition:
            return self.waiting > 0 or time.monotonic() - self.last_poll < 8


class Instance:
    """instance.json in the data folder tells a second launch where the running reader listens."""

    def __init__(self, data):
        self.path = Path(data) / "instance.json"
        self.key = secrets.token_urlsafe(32)

    def authorized(self, value):
        return hmac.compare_digest(value or "", self.key)

    def hand_off(self, files):
        """Ask a running reader to open files. Returns True when it accepted them."""
        try:
            info = json.loads(self.path.read_text(encoding="utf-8"))
            port, key = int(info["port"]), str(info["key"])
        except (OSError, ValueError, KeyError, TypeError):
            return False
        request = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/remote-open",
            data=json.dumps({"files": files}).encode("utf-8"),
            headers={"Content-Type": "application/json", "X-Pageink-Instance": key},
            method="POST",
        )
        # Never route this local call through a system proxy (e.g. Clash), which may not reach 127.0.0.1.
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open(request, timeout=5) as response:
                return response.status == 200
        except (OSError, ValueError):
            return False

    def publish(self, port):
        data = json.dumps({"port": port, "key": self.key, "pid": os.getpid()})
        with tempfile.NamedTemporaryFile("w", dir=self.path.parent, delete=False, encoding="utf-8") as out:
            out.write(data)
        os.replace(out.name, self.path)

    def withdraw(self):
        # Only remove the file if a later launch has not replaced it.
        try:
            if json.loads(self.path.read_text(encoding="utf-8")).get("key") == self.key:
                self.path.unlink()
        except (OSError, ValueError, AttributeError):
            pass
