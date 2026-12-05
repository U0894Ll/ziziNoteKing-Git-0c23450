using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using Microsoft.Ink.TextInput;
using Windows.UI.ViewManagement;
using Windows.UI.ViewManagement.Core;

// Called on the reader's STA, after WebView2 has focused the note textarea.
internal sealed class NoteHandwriting : IDisposable {
    IDisposable writingPad;
    Action hide;

    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr GetFocus();
    [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent, IntPtr child);

    [ComImport, Guid("75CF2C57-9195-4931-8332-F0B409E916AF"),
     InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
    interface IInputPaneInterop {
        [return: MarshalAs(UnmanagedType.IInspectable)]
        object GetForWindow(IntPtr window, ref Guid iid);
    }

    public bool Show(IntPtr owner) {
        if (GetForegroundWindow() != owner) return false;
        // CoreInputView is available to some window hosts, while Win32 hosts can
        // require either an attached writing pad or the HWND-based InputPane.
        try {
            var view = CoreInputView.GetForCurrentView();
            if (view != null && view.TryShow(CoreInputViewKind.Handwriting)) {
                hide = delegate { view.TryHide(); };
                return true;
            }
        } catch (Exception) { }
        try {
            var focus = GetFocus();
            if (focus != IntPtr.Zero && IsChild(owner, focus) && ShowWritingPad(focus)) return true;
        } catch (Exception) { }
        try {
            var interop = (IInputPaneInterop)WindowsRuntimeMarshal.GetActivationFactory(typeof(InputPane));
            var iid = new Guid("640ADA70-06F3-4C87-A678-9829C9127C28");
            var pane = (InputPane)interop.GetForWindow(owner, ref iid);
            if (pane.TryShow()) {
                hide = delegate { pane.TryHide(); };
                return true;
            }
        } catch (Exception) { }
        return false;
    }

    bool ShowWritingPad(IntPtr focus) {
        var pad = writingPad as TextInputPanel;
        if (pad == null) { pad = new TextInputPanel(); writingPad = pad; }
        pad.DefaultInputArea = PanelInputArea.WritingPad;
        pad.DefaultInPlaceState = InPlaceState.Expanded;
        pad.InPlaceVisibleOnFocus = false;
        if (pad.AttachedEditWindow != focus) pad.AttachedEditWindow = focus;
        pad.SetInPlaceVisibility(true);
        return pad.CurrentInPlaceState == InPlaceState.Expanded;
    }

    public void Dispose() {
        try { if (hide != null) hide(); } catch (Exception) { }
        try { if (writingPad != null) writingPad.Dispose(); } catch (Exception) { }
        hide = null;
        writingPad = null;
    }
}
