using System.Reflection;
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;
[assembly: AssemblyProduct("滋滋笔记大王")]
[assembly: AssemblyTitle("滋滋笔记大王")]
class Launcher {
    [DllImport("user32.dll")]
    static extern bool AllowSetForegroundWindow(int processId);

    // Quote one argument so CommandLineToArgvW in pythonw reads it back unchanged.
    static string Quote(string value) {
        var text = new StringBuilder("\"");
        int slashes = 0;
        foreach (char c in value) {
            if (c == '\\') { slashes++; continue; }
            text.Append('\\', c == '"' ? slashes * 2 + 1 : slashes);
            text.Append(c);
            slashes = 0;
        }
        text.Append('\\', slashes * 2).Append('"');
        return text.ToString();
    }

    [STAThread] static void Main(string[] args) {
        var folder = AppDomain.CurrentDomain.BaseDirectory;
        // Books chosen with "Open with" arrive as arguments; pass them on to the reader.
        var arguments = new StringBuilder(Quote(Path.Combine(folder, "start.pyw")));
        foreach (var arg in args) arguments.Append(' ').Append(Quote(arg));
        // Explorer started this process, so it may raise windows: let an open reader window come forward.
        AllowSetForegroundWindow(-1);
        try {
            Process.Start(new ProcessStartInfo {
                FileName = Path.Combine(folder, "runtime", "pythonw.exe"),
                Arguments = arguments.ToString(),
                WorkingDirectory = folder, UseShellExecute = false
            });
        } catch (Exception ex) {
            MessageBox.Show("请先完整解压文件夹，再启动滋滋笔记大王。\n" + ex.Message, "滋滋笔记大王");
        }
    }
}
