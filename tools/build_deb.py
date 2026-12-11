"""Build a standard ar + tar Debian binary package on Linux or Windows."""
import gzip
import io
import tarfile
from pathlib import Path
from runpy import run_path
import hashlib

root=Path(__file__).resolve().parents[1]
app=root/'Pageink'
release=run_path(str(app/'app_version.py'))
version=release['VERSION']
deb_version=f"{version}-{release['PACKAGE_REVISION']}"
out=root/'installers'/f'pageink_{deb_version}_all.deb'
out.parent.mkdir(exist_ok=True)
files={}
def add(path,data,mode=0o644):
    files[path]=(data.encode('utf-8') if isinstance(data,str) else data,mode)
for path in [*app.glob('*.py'),*sorted((app/'web').glob('*')),app/'sample.pdf']:
    add('usr/lib/pageink/'+path.relative_to(app).as_posix(),path.read_bytes())
add('usr/bin/pageink','#!/bin/sh\nexec /usr/bin/python3 -B /usr/lib/pageink/reader.py "$@"\n',0o755)
add('usr/share/applications/pageink.desktop','''[Desktop Entry]
Type=Application
Name=滋滋笔记大王
Name[zh_CN]=滋滋笔记大王
Comment=Read and annotate PDF, EPUB and MOBI books
Comment[zh_CN]=阅读书籍并添加高亮、手写与文字笔记
Exec=pageink %F
Icon=pageink
MimeType=application/pdf;application/epub+zip;application/x-mobipocket-ebook;
Terminal=false
Categories=Office;Viewer;
Keywords=PDF;EPUB;MOBI;Reader;OCR;
''')
add('usr/share/icons/hicolor/512x512/apps/pageink.png',(app/'web/icon.png').read_bytes())
add('usr/share/doc/pageink/README.zh_CN',f'''滋滋笔记大王 {version}
从应用菜单打开「滋滋笔记大王」，也可在终端运行 pageink。
默认数据保存在 ~/.local/share/pageink；如配置了 XDG_DATA_HOME，则保存在该目录下的 pageink。
单按 Alt 向后翻一页，快速连按会累计页数。按住空格并拖动可平移书页。
工具栏的「绘图」会通过系统默认 PSD 应用打开本页。首次使用时给 PSD 关联一个支持图层的编辑器。
手写层 Handwriting 已位于 Book page 上方。保存带合成预览的 PSD 或将整页 PNG 放回即可看到笔迹。
OCR 通过本机 Tesseract 识别简体中文和英文。无网络时仍可阅读已导入的书籍并使用已安装的识别语言。
安装时由系统软件源提供 Python、PyMuPDF、Pillow、OCR 等依赖。
''')
add('usr/share/doc/pageink/copyright','滋滋笔记大王. This package uses the distribution versions of PyMuPDF, Pillow and Tesseract. See their corresponding /usr/share/doc entries for licenses.\n')
add('usr/share/doc/pageink/LICENSE',(root/'LICENSE').read_bytes())
add('usr/share/doc/pageink/THIRD_PARTY_NOTICES.md',(root/'THIRD_PARTY_NOTICES.md').read_bytes())
size=(sum(len(b) for b,_ in files.values())+1023)//1024
control=f"""Package: pageink
Version: {deb_version}
Architecture: all
Maintainer: Pageink Project <pageink@localhost>
Section: text
Priority: optional
Installed-Size: {size}
Depends: python3 (>= 3.9), python3-fitz (>= 1.21) | python3-pymupdf (>= 1.21), python3-pil (>= 9.1), xdg-utils, tesseract-ocr, tesseract-ocr-eng, tesseract-ocr-chi-sim
Recommends: zenity, chromium | chromium-browser | firefox | firefox-esr, libcanberra-gtk3-bin
Description: 滋滋笔记大王 - local reading and annotation app for PDF, EPUB and MOBI
 A desktop bookshelf with highlights, handwriting, keyboard notes and offline OCR.
"""
def archive(mapping):
    buf=io.BytesIO()
    with tarfile.open(fileobj=buf,mode='w',format=tarfile.GNU_FORMAT) as tar:
        directories=sorted({p.as_posix() for n in mapping for p in Path(n).parents if p.as_posix()!='.'})
        for name in directories:
            item=tarfile.TarInfo('./'+name);item.type=tarfile.DIRTYPE;item.mode=0o755;tar.addfile(item)
        for name,(data,mode) in sorted(mapping.items()):
            item=tarfile.TarInfo('./'+name);item.mode=mode;item.size=len(data);tar.addfile(item,io.BytesIO(data))
    return gzip.compress(buf.getvalue(),compresslevel=9,mtime=0)
checks=''.join(hashlib.md5(data).hexdigest()+'  '+name+'\n' for name,(data,_) in sorted(files.items()))
with out.open('wb') as ar:
    ar.write(b'!<arch>\n')
    members={'debian-binary':b'2.0\n','control.tar.gz':archive({'control':(control.encode(),0o644),'md5sums':(checks.encode(),0o644)}),'data.tar.gz':archive(files)}
    for name,data in members.items():
        ar.write(f'{name+"/":<16}{0:<12}{0:<6}{0:<6}{"100644":<8}{len(data):<10}`\n'.encode())
        ar.write(data)
        if len(data)%2:ar.write(b'\n')
print(out,out.stat().st_size)
