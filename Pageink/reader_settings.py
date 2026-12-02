"""Persist reader preferences using the existing settings key/value table."""

import json
import os
from contextlib import closing
from pathlib import Path


def read_setting(database, key):
    with closing(database()) as connection:
        row = connection.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return row[0] if row else ""


def installed_sai():
    if os.name != "nt":
        return ""
    roots = [Path(os.environ[key]) for key in ("ProgramFiles", "ProgramFiles(x86)") if key in os.environ]
    roots.extend(Path(f"{drive}:/Software") for drive in ("C", "D"))
    for root in roots:
        if root.is_dir():
            for candidate in root.glob("*[Ss][Aa][Ii]*/sai2.exe"):
                if candidate.is_file():
                    return str(candidate)
    return ""


def client_settings(database):
    keys = ("sai", "theme", "brushes", "preferences", "lastMode")
    with closing(database()) as connection, connection:
        values = dict.fromkeys(keys, "")
        values.update(connection.execute(
            "SELECT key,value FROM settings WHERE key IN (?,?,?,?,?)", keys
        ))
        saved = values["sai"]
        if saved and Path(saved).is_file():
            return values
        values["sai"] = installed_sai()
        if values["sai"]:
            # An explicitly saved path takes precedence over concurrent discovery.
            connection.execute(
                "INSERT INTO settings(key,value) VALUES('sai',?) "
                "ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE settings.value=?",
                (values["sai"], saved),
            )
            values["sai"] = connection.execute("SELECT value FROM settings WHERE key='sai'").fetchone()[0]
    return values


def save_settings(database, payload):
    changes = {}
    if "sai" in payload:
        path = Path(payload["sai"].strip().strip('"'))
        if not path.is_file() or not path.name.lower().startswith("sai2") or path.suffix.lower() != ".exe":
            raise ValueError("请选择已安装的 SAI 2 的 sai2.exe。")
        changes["sai"] = str(path)
    if isinstance(payload.get("preferences"), dict):
        changes["preferences"] = json.dumps(payload["preferences"])
    if payload.get("lastMode") in ("ink", "highlight", "read", "erase", "hand", "rectangle", "ellipse", "arrow"):
        changes["lastMode"] = payload["lastMode"]
    if "brushes" in payload:
        changes["brushes"] = json.dumps(payload["brushes"])
    if payload.get("theme") in ("iris", "sage", "rose"):
        changes["theme"] = payload["theme"]
    with closing(database()) as connection, connection:
        connection.executemany("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)", changes.items())
