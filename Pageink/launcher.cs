using System.Reflection;
using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;
[assembly: AssemblyProduct("滋滋笔记大王")]
[assembly: AssemblyTitle("滋滋笔记大王")]
class Launcher {
    [STAThread] static void Main() {
        var folder = AppDomain.CurrentDomain.BaseDirectory;
        try {
            Process.Start(new ProcessStartInfo {
                FileName = Path.Combine(folder, "runtime", "pythonw.exe"),
                Arguments = "\"" + Path.Combine(folder, "start.pyw") + "\"",
                WorkingDirectory = folder, UseShellExecute = false
            });
        } catch (Exception ex) {
            MessageBox.Show("请先完整解压文件夹，再启动滋滋笔记大王。\n" + ex.Message, "滋滋笔记大王");
        }
    }
}

