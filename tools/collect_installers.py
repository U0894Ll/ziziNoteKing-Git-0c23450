"""Put this version's Windows exe and Linux deb into one folder: installers/滋滋笔记大王-<VERSION>/.

The deb comes from tools/build_deb.py on this computer. The exe can only be built on Windows, so it is
downloaded from the GitHub Release that .github/workflows/build.yml publishes after a push to main.
"""
import shutil
import sys
import urllib.error
import urllib.request
from pathlib import Path
from runpy import run_path

root = Path(__file__).resolve().parents[1]
release = run_path(str(root / "Pageink" / "app_version.py"))
version = release["VERSION"]
folder = root / "installers" / f"滋滋笔记大王-{version}"
folder.mkdir(parents=True, exist_ok=True)

deb = root / "installers" / f"pageink_{version}-{release['PACKAGE_REVISION']}_all.deb"
if not deb.is_file():
    sys.exit(f"还没有 {deb.name}，请先运行 python3 tools/build_deb.py")
shutil.copy2(deb, folder / deb.name)
print("deb:", folder / deb.name)

name = f"ziziNoteKing-Setup-{version}-x64.exe"
url = f"{release['PROJECT_URL']}/releases/download/{version}/{name}"
target = folder / name
partial = target.with_suffix(".part")
try:
    with urllib.request.urlopen(url, timeout=60) as response, partial.open("wb") as out:
        shutil.copyfileobj(response, out)
except urllib.error.HTTPError as error:
    partial.unlink(missing_ok=True)
    if error.code == 404:
        sys.exit(f"GitHub 上还没有 {version} 的 exe：请先推送，等 Actions 里的「打包安装包」完成后再运行。")
    raise
partial.replace(target)
print("exe:", target, target.stat().st_size, "bytes")
