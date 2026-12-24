using System.Reflection;
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyProduct("滋滋笔记大王")]
[assembly: AssemblyTitle("滋滋笔记大王")]
internal sealed class ReaderWindow : Form {
    readonly Uri start;
    readonly string profile;
    readonly WebView2 view = new WebView2();
    readonly NoteHandwriting handwriting = new NoteHandwriting();
    bool fullscreen;
    Rectangle restore;
    FormWindowState previousState;
    int result;

    public ReaderWindow(Uri url, string directory) {
        start = url;
        profile = directory;
        Text = "滋滋笔记大王";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1140, 800);
        MinimumSize = new Size(370, 300);
        // The colour of the page's own background, light or dark; the page sends the exact one once it runs.
        var lightApps = Microsoft.Win32.Registry.GetValue(
            @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 1);
        BackColor = lightApps is int && (int)lightApps == 0 ? Color.FromArgb(30, 29, 26) : Color.FromArgb(250, 248, 243);
        view.DefaultBackgroundColor = BackColor; // no white flash before the page is drawn
        Padding = new Padding(4);
        view.Dock = DockStyle.Fill;
        Controls.Add(view);
        Resize += delegate {
            Padding = new Padding(!fullscreen && WindowState == FormWindowState.Normal ? 4 : 0);
            PublishState();
        };
        Shown += OpenReader;
        FormClosed += delegate { handwriting.Dispose(); };
    }

    bool Local(string value) {
        Uri uri;
        return Uri.TryCreate(value, UriKind.Absolute, out uri)
            && uri.GetLeftPart(UriPartial.Authority) == start.GetLeftPart(UriPartial.Authority);
    }

    async void OpenReader(object sender, EventArgs ignored) {
        try {
            var env = await CoreWebView2Environment.CreateAsync(null, profile, null);
            await view.EnsureCoreWebView2Async(env);
            if (IsDisposed) return;
            var web = view.CoreWebView2;
            web.ProcessFailed += delegate(object s, CoreWebView2ProcessFailedEventArgs e) {
                if (e.ProcessFailedKind != CoreWebView2ProcessFailedKind.BrowserProcessExited &&
                    e.ProcessFailedKind != CoreWebView2ProcessFailedKind.RenderProcessExited) return;
                if (result == 0 && !IsDisposed && !Disposing) {
                    result = 3;
                    BeginInvoke(new Action(Close));
                }
            };
            web.Settings.IsZoomControlEnabled = false;
            web.Settings.IsPinchZoomEnabled = false;
            web.Settings.IsStatusBarEnabled = false;
            web.Settings.IsSwipeNavigationEnabled = false;
            web.Settings.AreBrowserAcceleratorKeysEnabled = false;
            web.Settings.AreHostObjectsAllowed = false;
            web.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs e) {
                if (!Local(e.Uri)) e.Cancel = true;
            };
            web.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; };
            web.DocumentTitleChanged += delegate { Text = web.DocumentTitle; };
            web.WebMessageReceived += delegate(object s, CoreWebView2WebMessageReceivedEventArgs e) {
                if (!Local(e.Source)) return;
                string command;
                try { command = e.TryGetWebMessageAsString(); } catch (ArgumentException) { return; }
                if (System.Text.RegularExpressions.Regex.IsMatch(command, "^surface:#[0-9a-f]{6}$")) {
                    BackColor = view.DefaultBackgroundColor = ColorTranslator.FromHtml(command.Substring(8));
                    return;
                }
                switch (command) {
                    case "window-ready": PublishState(); break;
                    case "note-handwriting":
                        if (!handwriting.Show(Handle)) web.PostWebMessageAsString("note-handwriting-fallback");
                        break;
                    case "note-input-closed": handwriting.Dispose(); break;
                    case "minimize": WindowState = FormWindowState.Minimized; break;
                    case "maximize": ToggleMaximize(); break;
                    case "fullscreen": SetFullscreen(!fullscreen); break;
                    case "leave-fullscreen": SetFullscreen(false); break;
                    case "close": Close(); break;
                    case "drag":
                        if (!fullscreen && Control.MouseButtons == MouseButtons.Left) {
                            ReleaseCapture(); SendMessage(Handle, 0xA1, (IntPtr)2, IntPtr.Zero);
                        }
                        break;
                }
            };
            web.Navigate(start.AbsoluteUri);
        } catch (Exception) {
            result = 2;
            Close();
        }
    }

    void PublishState() {
        if (view.CoreWebView2 == null || view.Source == null || !Local(view.Source.AbsoluteUri)) return;
        view.CoreWebView2.PostWebMessageAsString(fullscreen ? "fullscreen" :
            WindowState == FormWindowState.Maximized ? "maximized" : "normal");
    }

    void ToggleMaximize() {
        if (fullscreen) { SetFullscreen(false); return; }
        WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
    }

    void SetFullscreen(bool value) {
        if (fullscreen == value) return;
        var monitor = Screen.FromHandle(Handle);
        if (value) {
            previousState = WindowState;
            restore = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            fullscreen = true;
            WindowState = FormWindowState.Normal;
            Bounds = monitor.Bounds;
            Padding = Padding.Empty;
        } else {
            fullscreen = false;
            Bounds = restore;
            WindowState = previousState;
            Padding = new Padding(WindowState == FormWindowState.Normal ? 4 : 0);
        }
        PublishState();
    }

    protected override CreateParams CreateParams {
        get {
            var style = base.CreateParams;
            style.Style |= 0x00040000 | 0x00020000 | 0x00010000 | 0x00080000;
            return style;
        }
    }

    protected override void WndProc(ref Message message) {
        if (message.Msg == 0x83) { message.Result = IntPtr.Zero; return; } // Paint the caption in the app toolbar.
        if (message.Msg == 0x84 && !fullscreen && WindowState == FormWindowState.Normal) {
            Point p = PointToClient(Cursor.Position);
            bool left=p.X<4, right=p.X>=ClientSize.Width-4, top=p.Y<4, bottom=p.Y>=ClientSize.Height-4;
            int edge = top ? (left ? 13 : right ? 14 : 12) : bottom ? (left ? 16 : right ? 17 : 15) :
                left ? 10 : right ? 11 : 0;
            if (edge != 0) { message.Result = (IntPtr)edge; return; }
        }
        if (message.Msg == 0x24 && IsHandleCreated) { // Use this monitor's work area when maximized.
            base.WndProc(ref message);
            var info = (MinMaxInfo)Marshal.PtrToStructure(message.LParam, typeof(MinMaxInfo));
            var monitor = Screen.FromHandle(Handle);
            info.MaxPosition = new Point(monitor.WorkingArea.X-monitor.Bounds.X, monitor.WorkingArea.Y-monitor.Bounds.Y);
            info.MaxSize = monitor.WorkingArea.Size;
            Marshal.StructureToPtr(info,message.LParam,false);
            return;
        }
        base.WndProc(ref message);
    }
    [StructLayout(LayoutKind.Sequential)]
    struct MinMaxInfo { public Point Reserved; public Size MaxSize; public Point MaxPosition, MinTrack, MaxTrack; }
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, int msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    // A window pinned to the taskbar starts this program again with no arguments. Start the
    // whole reader through its launcher (Pageink.exe, one folder up) instead of doing nothing.
    static int OpenFromTaskbar() {
        var launcher = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "Pageink.exe"));
        if (!File.Exists(launcher)) return 2;
        try {
            Process.Start(new ProcessStartInfo(launcher) {
                UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(launcher)
            });
            return 0;
        } catch (Exception) {
            return 2;
        }
    }
    [STAThread] public static int Main(string[] args) {
        if (args.Length == 0) return OpenFromTaskbar();
        Uri url;
        if (args.Length != 2 || !Uri.TryCreate(args[0],UriKind.Absolute,out url) ||
            url.Scheme != "http" || url.Host != "127.0.0.1") return 2;
        try { SetProcessDpiAwarenessContext((IntPtr)(-4)); } catch (EntryPointNotFoundException) {}
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var window = new ReaderWindow(url,Path.GetFullPath(args[1]))) {
            Application.Run(window);
            return window.result;
        }
    }
}
