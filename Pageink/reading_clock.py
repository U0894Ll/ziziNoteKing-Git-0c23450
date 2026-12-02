"""The two reading reminders share the same persistent, local clock."""
from contextlib import closing
import threading
import time
import uuid
import os
import shutil
import subprocess


def play_chime():
    if os.name == "nt":
        import winsound
        winsound.MessageBeep(winsound.MB_ICONEXCLAMATION)
    elif shutil.which("canberra-gtk-play"):
        subprocess.Popen(["canberra-gtk-play", "-i", "alarm-clock-elapsed"])


class ReadingClock:
    def __init__(self, db, chime=play_chime):
        self.db = db
        self.chime = chime
        self.wake = threading.Event()

    @staticmethod
    def initialize(con):
        con.execute("""CREATE TABLE IF NOT EXISTS reading_clock(
            kind TEXT PRIMARY KEY, id TEXT NOT NULL, phase TEXT NOT NULL,
            due INTEGER NOT NULL, remaining INTEGER NOT NULL)""")

    def state(self):
        with closing(self.db()) as con:
            return {row["kind"]: dict(row) for row in con.execute("SELECT * FROM reading_clock")}

    def change(self, body):
        kind, op = body.get("kind"), body.get("op")
        if kind not in ("alarm", "countdown"):
            raise ValueError("请选择闹钟或倒计时")
        with closing(self.db()) as con, con:
            con.execute("BEGIN IMMEDIATE")
            now = time.time_ns() // 1_000_000
            row = con.execute("SELECT * FROM reading_clock WHERE kind=?", (kind,)).fetchone()
            if op == "start":
                if row:
                    raise ValueError("已有提醒，请先取消或确认")
                if kind == "alarm":
                    due = int(body["due"])
                    if not now < due <= now + 26*3600_000:
                        raise ValueError("请选择下一个有效的闹钟时间")
                else:
                    seconds = int(body["seconds"])
                    if not 1 <= seconds <= 24*3600:
                        raise ValueError("倒计时应在 1 秒到 24 小时之间")
                    due = now + seconds*1000
                con.execute("INSERT INTO reading_clock VALUES(?,?,?,?,0)", (kind,uuid.uuid4().hex,"running",due))
            elif not row or row["id"] != body.get("id"):
                raise ValueError("提醒状态已更新，请重新查看")
            elif op == "cancel" or (op == "ack" and row["phase"] == "ringing"):
                con.execute("DELETE FROM reading_clock WHERE kind=?", (kind,))
            elif kind == "countdown" and op == "pause" and row["phase"] == "running" and row["due"] > now:
                con.execute("UPDATE reading_clock SET phase='paused',remaining=?,due=0 WHERE kind=?", (row["due"]-now, kind))
            elif kind == "countdown" and op == "resume" and row["phase"] == "paused":
                con.execute("UPDATE reading_clock SET phase='running',due=?,remaining=0 WHERE kind=?", (now+row["remaining"],kind))
            else:
                raise ValueError("提醒状态已变化，请重新查看")
        self.wake.set()
        return self.state()

    def tick(self):
        now = time.time_ns() // 1_000_000
        fired = 0
        with closing(self.db()) as con, con:
            query = "SELECT min(due) FROM reading_clock WHERE phase='running'"
            due = con.execute(query).fetchone()[0]
            if due is not None and due <= now:
                fired = con.execute("UPDATE reading_clock SET phase='ringing' WHERE phase='running' AND due<=?", (now,)).rowcount
                due = con.execute(query).fetchone()[0]
        if fired:
            try:
                self.chime()
            except (OSError, RuntimeError):
                pass
        return 30 if due is None else max(.05,min(5,(due-now)/1000))

    def run(self):
        while True:
            self.wake.clear()
            self.wake.wait(self.tick())
