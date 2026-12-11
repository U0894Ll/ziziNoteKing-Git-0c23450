"""Build the per-user MSI and its double-clickable EXE with Windows SDK components."""
from hashlib import sha256
from pathlib import Path, PurePosixPath
from runpy import run_path
import argparse
import subprocess
import os
import uuid
from time import strftime
import msilib as m
from msilib import schema, sequence


here=Path(__file__).resolve().parent
root=here.parent
parser = argparse.ArgumentParser(description='Package a Windows x64 reader with a prepared embeddable Python runtime.')
parser.add_argument('--runtime', type=Path, required=True, help='Embeddable Python with PyMuPDF, Pillow and dependency notices')
runtime = parser.parse_args().runtime.resolve()
if not (runtime/'pythonw.exe').is_file() or not (runtime/'pymupdf').is_dir():
    parser.error('Expected a Windows embeddable runtime containing pythonw.exe, PyMuPDF and Pillow')
work=root/'.build'/'installer'
work.mkdir(exist_ok=True,parents=True)
release=run_path(str(root/'Pageink/app_version.py'))
version=release['VERSION']
msi=work/'Pageink.msi'
upgrade='{A040CFBE-6AEF-4950-B85C-D224A3ADAF10}'
build_id=strftime('%Y%m%d%H%M%S')
# Every build gets its own product code. With the same product code and the same
# ProductVersion, Windows Installer refuses the install (error 1638). The upgrade
# code stays fixed, so the new package still finds and removes the old product.
product='{'+str(uuid.uuid5(uuid.UUID(upgrade), f"product:{version}:{release['PACKAGE_REVISION']}:{build_id}")).upper()+'}'
print('product code',product,'build',build_id)
db=m.init_database(str(msi),schema,'Pageink Reader',product,version,'Pageink')

# Windows Installer defaults to a neutral string pool. Declare Simplified Chinese
# before writing display names so non-Chinese Windows installations retain them.
db.Close()
from ctypes import WinDLL, byref, c_wchar_p
from ctypes.wintypes import DWORD
api = WinDLL("msi")
handle = DWORD()
def checked(result):
    if result:
        raise OSError(result, "Windows Installer could not configure the package language")
codepage_file = work / "codepage.idt"
codepage_file.write_bytes(b"\r\n\r\n936\t_ForceCodepage\r\n")
checked(api.MsiOpenDatabaseW(str(msi), c_wchar_p(1), byref(handle)))
try:
    checked(api.MsiDatabaseImportW(handle, str(work), codepage_file.name))
    checked(api.MsiDatabaseCommit(handle))
finally:
    api.MsiCloseHandle(handle)
db = m.OpenDatabase(str(msi), m.MSIDBOPEN_TRANSACT)
product_name = "滋滋笔记大王"
summary = db.GetSummaryInformation(4)
summary.SetProperty(m.PID_CODEPAGE, 936)
summary.SetProperty(m.PID_SUBJECT, product_name)
summary.SetProperty(m.PID_AUTHOR, product_name)
summary.SetProperty(m.PID_TEMPLATE, "x64;2052")
summary.Persist()
del summary
for key, value in [("ProductName", product_name), ("ProductLanguage", "2052"), ("Manufacturer", product_name)]:
    view = db.OpenView("UPDATE `Property` SET `Value` = ? WHERE `Property` = ?")
    record = m.CreateRecord(2)
    record.SetString(1, value)
    record.SetString(2, key)
    view.Execute(record)
    view.Close()
del view, record

m.add_tables(db,sequence)
def add(table,rows): m.add_data(db,table,rows)
add('Property',[('UpgradeCode',upgrade),('ARPNOMODIFY','1'),
                ('SecureCustomProperties','OLDPAGEINK;NEWPAGEINK;INSTALLROOT'),('ARPPRODUCTICON','ReaderIcon')])
add('Icon',[('ReaderIcon',m.Binary(str(root/'Pageink/reader.ico')))])
add('Upgrade',[(upgrade,None,version,None,513,None,'OLDPAGEINK'),(upgrade,version,None,None,2,None,'NEWPAGEINK')])
add('LaunchCondition',[('NOT NEWPAGEINK','已安装较新版本的滋滋笔记大王。')])
def sequence_action(name,position):
 view=db.OpenView("SELECT `Action` FROM `InstallExecuteSequence` WHERE `Action`=?")
 rec=m.CreateRecord(1);rec.SetString(1,name);view.Execute(rec)
 if not view.Fetch(): add('InstallExecuteSequence',[(name,None,position)])
add('CustomAction',[('SaveInstallLocation',51,'ARPINSTALLLOCATION','[INSTALLROOT]')])
sequence_action('SaveInstallLocation',1050)
sequence_action('FindRelatedProducts',25)
sequence_action('RemoveExistingProducts',1520)
cab=m.CAB('pageink.cab')
def directory(parent,physical,key,target):
 return m.Directory(db,cab,parent,physical,key,target)
base=directory(None,str(root),'TARGETDIR','SourceDir')
local=directory(base,'','LocalAppDataFolder','.')
programs=directory(local,'','UserProgramDir','Programs')
app=directory(programs,'','INSTALLROOT','Pageink')
menu=directory(base,'','ProgramMenuFolder','.')
feature=m.Feature(db,'Reader',product_name,product_name,1)
dirs={PurePosixPath('.'):app}
def identifier(prefix,path):
 return prefix+sha256(str(path).encode()).hexdigest()[:28]
def guid(key): return '{'+str(uuid.uuid5(uuid.UUID(upgrade),str(key))).upper()+'}'
def getdir(path):
 if path not in dirs:
  parent=getdir(path.parent); short=parent.make_short(path.name)
  dirs[path]=directory(parent,'',identifier('D',path),short+'|'+path.name)
 return dirs[path]
appdir=root/'Pageink'
compiler=Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
launcher=work/'Pageink.exe'
assembly_version=work/'AssemblyVersion.cs'
assembly_version.write_text(f'[assembly: System.Reflection.AssemblyVersion("{version}.0")]\n', encoding='utf-8')
subprocess.run([str(compiler),'/nologo','/target:winexe','/platform:x64','/codepage:65001',
                '/reference:System.Windows.Forms.dll','/win32icon:'+str(appdir/'reader.ico'),
                '/out:'+str(launcher),str(assembly_version),str(appdir/'launcher.cs')],check=True)
payload={PurePosixPath('Pageink.exe'):launcher}
for name in ['start.pyw','sample.pdf','reader.ico','ocr_engine.exe','sites/PageinkReader.exe','sites/PageinkSites.exe',
             'sites/Microsoft.Web.WebView2.Core.dll','sites/Microsoft.Web.WebView2.WinForms.dll','sites/WebView2Loader.dll']:
    payload[PurePosixPath(name)]=appdir/name
for path in [*appdir.glob('*.py'),*sorted((appdir/'web').glob('*'))]:
    payload[PurePosixPath(path.relative_to(appdir))]=path
for path in runtime.rglob('*'):
    if path.is_file() and '__pycache__' not in path.parts and path.suffix not in {'.pyc','.onnx'}:
        payload[PurePosixPath('runtime')/path.relative_to(runtime).as_posix()]=path
for name in ['LICENSE','THIRD_PARTY_NOTICES.md','licenses/WebView2.txt','packaging/SOURCES.txt']:
    payload[PurePosixPath(name)]=root/name
for dest,physical in sorted(payload.items()):
    d=getdir(dest.parent)
    component=identifier('C',dest)
    d.start_component(component,feature,0,keyfile=dest.name,uuid=guid(dest))
    filekey=d.add_file(dest.name,src=str(physical.resolve()))
    if dest==PurePosixPath('Pageink.exe'):
        add('Shortcut',[('StartPageink','ProgramMenuFolder','ZIZINOTE|'+product_name,component,'[#'+filekey+']',None,product_name,None,'ReaderIcon',0,1,'INSTALLROOT')])
        # List the reader under "Open with" for its book formats (per-user, HKCU). '*' creates the key
        # on install and removes it on uninstall; the launcher passes the chosen file to the reader.
        app_key='Software\\Classes\\Applications\\Pageink.exe'
        add('Registry',[('OpenWithName',1,app_key,'FriendlyAppName',product_name,component),
                        ('OpenWithCommand',1,app_key+'\\shell\\open\\command',None,'"[#'+filekey+']" "%1"',component)]
                       +[('OpenWith'+ext[1:].upper(),1,'Software\\Classes\\'+ext+'\\OpenWithList\\Pageink.exe','*',None,component)
                         for ext in ('.pdf','.epub','.mobi')])
cab.commit(db);db.Commit();db.Close()
out=root/'installers'/f'ZiziNotes-Setup-{version}-x64.exe'
out.parent.mkdir(exist_ok=True)
compiler=Path(os.environ['WINDIR'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
subprocess.run([str(compiler),'/nologo','/target:winexe','/platform:x64','/codepage:65001','/optimize+',
 '/reference:System.Windows.Forms.dll','/win32icon:'+str(root/'Pageink/reader.ico'),
 '/reference:System.Drawing.dll','/resource:'+str(msi)+',Pageink.msi','/out:'+str(out),str(assembly_version),str(here/'Setup.cs')],check=True)
print(out,out.stat().st_size)
