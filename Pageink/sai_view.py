"""Fit the imported PSD after its SAI 2 document window becomes ready."""
import ctypes
from ctypes import wintypes as w
import os
import re
from pathlib import Path
import time


class Keyboard(ctypes.Structure):
    _fields_ = [('vk',w.WORD),('scan',w.WORD),('flags',w.DWORD),('time',w.DWORD),('extra',ctypes.c_size_t)]


class Mouse(ctypes.Structure):
    _fields_ = [('x',w.LONG),('y',w.LONG),('data',w.DWORD),('flags',w.DWORD),('time',w.DWORD),('extra',ctypes.c_size_t)]


class InputData(ctypes.Union):
    _fields_ = [('key',Keyboard),('mouse',Mouse)]


class Input(ctypes.Structure):
    _fields_ = [('kind',w.DWORD),('data',InputData)]

class ThreadWindows(ctypes.Structure):
    _fields_ = [('size', w.DWORD), ('flags', w.DWORD)] + [
        (name,w.HWND) for name in ('active','focus','capture','menu','move','caret')
    ] + [('caretRect',w.RECT)]


def fit_menu_item(user, hwnd):
    user.GetMenu.argtypes=[w.HWND];user.GetMenu.restype=w.HMENU
    user.GetSubMenu.argtypes=[w.HMENU,ctypes.c_int];user.GetSubMenu.restype=w.HMENU
    user.GetMenuItemCount.argtypes=[w.HMENU]
    user.GetMenuItemID.argtypes=[w.HMENU,ctypes.c_int];user.GetMenuItemID.restype=w.UINT
    user.GetMenuStringW.argtypes=[w.HMENU,w.UINT,w.LPWSTR,ctypes.c_int,w.UINT]
    menus=[user.GetMenu(hwnd)]
    label=ctypes.create_unicode_buffer(256)
    while menus:
        menu=menus.pop()
        if not menu:continue
        for i in range(user.GetMenuItemCount(menu)):
            sub=user.GetSubMenu(menu,i)
            if sub:
                menus.append(sub)
                continue
            if not user.GetMenuStringW(menu,i,label,len(label),0x400):continue
            text=label.value.replace('&','').lower()
            if any(s in text for s in ('按窗口大小缩放视图','fit view to window','fit canvas to window')) or text.endswith('\tctrl+0'):
                return user.GetMenuItemID(menu,i)
    return None


def fit_document(exe, document, process, timeout=12):
    user = ctypes.WinDLL('user32',use_last_error=True)
    kernel = ctypes.WinDLL('kernel32',use_last_error=True)
    user.GetForegroundWindow.restype = w.HWND
    user.GetWindowThreadProcessId.argtypes = [w.HWND,ctypes.POINTER(w.DWORD)]
    user.GetWindowTextW.argtypes = [w.HWND,w.LPWSTR,ctypes.c_int]
    user.GetClassNameW.argtypes = [w.HWND,w.LPWSTR,ctypes.c_int]
    user.GetGUIThreadInfo.argtypes = [w.DWORD,ctypes.POINTER(ThreadWindows)]
    user.GetParent.argtypes = [w.HWND];user.GetParent.restype=w.HWND
    user.IsWindowEnabled.argtypes = [w.HWND]
    kernel.OpenProcess.argtypes = [w.DWORD,w.BOOL,w.DWORD]
    kernel.OpenProcess.restype = w.HANDLE
    kernel.QueryFullProcessImageNameW.argtypes = [w.HANDLE,w.DWORD,w.LPWSTR,ctypes.POINTER(w.DWORD)]
    kernel.CloseHandle.argtypes = [w.HANDLE]
    user.GetAsyncKeyState.argtypes = [ctypes.c_int]
    user.GetAsyncKeyState.restype = ctypes.c_short
    user.SendInput.argtypes = [w.UINT,ctypes.POINTER(Input),ctypes.c_int]
    user.PostMessageW.argtypes = [w.HWND,w.UINT,w.WPARAM,w.LPARAM]
    wanted = os.path.normcase(os.path.realpath(exe))
    document = Path(document)
    doc_title = re.compile(r'(?<![0-9a-f])'+re.escape(document.stem.casefold())+r'(?![\w-])')
    def is_sai(pid):
        handle=kernel.OpenProcess(0x1000,False,pid)
        if not handle:return False
        try:
            size=w.DWORD(32768);path=ctypes.create_unicode_buffer(size.value)
            return bool(kernel.QueryFullProcessImageNameW(handle,0,path,ctypes.byref(size))) and os.path.normcase(os.path.realpath(path.value))==wanted
        finally:
            kernel.CloseHandle(handle)
    def caption(hwnd):
        result=ctypes.create_unicode_buffer(1024)
        user.GetWindowTextW(hwnd,result,len(result))
        return result.value.casefold()
    def ready(hwnd):
        pid=w.DWORD()
        tid=user.GetWindowThreadProcessId(hwnd,ctypes.byref(pid))
        if not is_sai(pid.value) or not user.IsWindowEnabled(hwnd):return False
        cls=ctypes.create_unicode_buffer(256);user.GetClassNameW(hwnd,cls,len(cls))
        if cls.value=='#32770':return False
        title=caption(hwnd)
        # Match the entire generated page identifier: page "-1" must never match "-10".
        if doc_title.search(title):return True
        windows=ThreadWindows()
        windows.size=ctypes.sizeof(windows)
        if tid and user.GetGUIThreadInfo(tid,ctypes.byref(windows)) and windows.active==hwnd:
            child=windows.focus
            while child and child!=hwnd:
                if doc_title.search(caption(child)):return True
                child=user.GetParent(child)
        # A new process may omit the filename from its caption. Never guess the tab of an existing instance.
        return pid.value==process.pid and 'sai' in title and not re.search(r'\.(?:psd|sai2?|png|jpg|jpeg|tif|bmp)\b',title)
    deadline=time.monotonic()+timeout
    previous=None
    while time.monotonic()<deadline:
        hwnd=user.GetForegroundWindow()
        if hwnd and ready(hwnd):
            if previous!=hwnd:
                previous=hwnd;since=time.monotonic()
            elif time.monotonic()-since>=0.55 and not any(user.GetAsyncKeyState(k)&0x8000 for k in (0x10,0x11,0x12,0x5b,0x5c,0x30)):
                command=fit_menu_item(user,hwnd)
                if user.GetForegroundWindow()!=hwnd or not ready(hwnd):continue
                if command not in (None,0,0xffffffff) and user.PostMessageW(hwnd,0x111,command,0):
                    return True
                keys=(Input*4)()
                for event,(key,flags) in zip(keys,[(0x11,0),(0x30,0),(0x30,2),(0x11,2)]):
                    event.kind=1
                    event.data.key=Keyboard(key,0,flags,0,0)
                return user.SendInput(4,keys,ctypes.sizeof(Input))==4
        else:
            previous=None
        time.sleep(0.12)
    return False
