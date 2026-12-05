using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

[assembly: AssemblyProduct("滋滋笔记大王")]
[assembly: AssemblyTitle("滋滋笔记大王安装程序")]

internal static class Setup {
    const string UpgradeCode = "{A040CFBE-6AEF-4950-B85C-D224A3ADAF10}";
    [DllImport("msi.dll", CharSet=CharSet.Unicode)]
    static extern uint MsiEnumRelatedProducts(string upgradeCode, uint reserved, uint index, StringBuilder productCode);
    [DllImport("msi.dll", CharSet=CharSet.Unicode)]
    static extern uint MsiGetProductInfo(string product, string property, StringBuilder buffer, ref uint length);

    static string InstalledFolder(string productCode) {
        var value = new StringBuilder(32768);
        uint size = (uint)value.Capacity;
        if (MsiGetProductInfo(productCode, "InstallLocation", value, ref size) == 0 &&
            Directory.Exists(value.ToString())) return Path.GetFullPath(value.ToString()).TrimEnd('\\');
        return null;
    }

    static string ExistingInstallation() {
        var product = new StringBuilder(39);
        for (uint i = 0; MsiEnumRelatedProducts(UpgradeCode, 0, i, product) == 0; i++) {
            string folder = InstalledFolder(product.ToString());
            if (folder != null) return folder;
        }
        return null;
    }

    internal static string Destination(string input) {
        string raw = Environment.ExpandEnvironmentVariables(input.Trim()).Replace('/', '\\');
        if (raw.Length < 3 || !Char.IsLetter(raw[0]) || raw[1] != ':' || raw[2] != '\\' ||
            raw.Substring(2).IndexOfAny(new char[]{'"','<','>','|','*','?',':','\r','\n','\t'}) >= 0)
            throw new ArgumentException(@"请输入完整的本机路径，例如 D:\阅读工具\滋滋笔记大王。");
        string path = Path.GetFullPath(raw).TrimEnd('\\');
        if (path.Length < 3 || File.Exists(path)) throw new ArgumentException("请选择用于安装程序的文件夹。");
        return path;
    }

    static string Choose(string initial, string installed) {
        using (var form = new Form()) {
            form.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            form.Text = "安装滋滋笔记大王";
            form.Font = SystemFonts.MessageBoxFont;
            form.StartPosition = FormStartPosition.CenterScreen;
            form.FormBorderStyle = FormBorderStyle.FixedDialog;
            form.MaximizeBox = form.MinimizeBox = false;
            form.AutoScaleMode = AutoScaleMode.Dpi;
            form.ClientSize = new Size(520,156);
            var label = new Label {Text="安装位置", AutoSize=true, Left=16, Top=18};
            var box = new TextBox {Text=initial, Left=16, Top=46, Width=399};
            var browse = new Button {Text="浏览…", Left=423, Top=44, Width=80};
            var install = new Button {Text="安装", Left=330, Top=111, Width=82};
            var cancel = new Button {Text="取消", Left=422, Top=111, Width=82, DialogResult=DialogResult.Cancel};
            form.Controls.AddRange(new Control[]{label,box,browse,install,cancel});
            form.AcceptButton=install; form.CancelButton=cancel;
            browse.Click += delegate {
                using (var picker = new FolderBrowserDialog()) {
                    picker.Description = "选择滋滋笔记大王程序的安装位置";
                    if (Directory.Exists(box.Text)) picker.SelectedPath = box.Text;
                    if (picker.ShowDialog(form)==DialogResult.OK) box.Text = picker.SelectedPath;
                }
            };
            install.Click += delegate {
                try {
                    box.Text = Destination(box.Text);
                    if (installed != null && !String.Equals(installed, box.Text,StringComparison.OrdinalIgnoreCase))
                        throw new ArgumentException("此版本已安装。更换位置前，请先在 Windows 的「已安装的应用」中卸载滋滋笔记大王。");
                    form.DialogResult=DialogResult.OK;
                } catch (Exception ex) {
                    MessageBox.Show(form,ex.Message,"检查安装位置"); box.Focus();
                }
            };
            return form.ShowDialog()==DialogResult.OK ? box.Text : null;
        }
    }

    [STAThread]
    static int Main(string[] args) {
        bool quiet = Array.Exists(args, a => String.Equals(a,"/quiet",StringComparison.OrdinalIgnoreCase));
        string tmp = null;
        try {
            if (!Environment.Is64BitOperatingSystem) throw new PlatformNotSupportedException("需要 64 位 Windows。");
            string installed=ExistingInstallation();
            string location=installed ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","Pageink");
            foreach (string arg in args) {
                if (arg.StartsWith("/dir=",StringComparison.OrdinalIgnoreCase)) location=Destination(arg.Substring(5));
                else if (!String.Equals(arg,"/quiet",StringComparison.OrdinalIgnoreCase)) return 87;
            }
            if (!quiet) {
                Application.EnableVisualStyles();
                location=Choose(location,installed);
                if (location==null) return 1602;
            }
            location=Destination(location);
            if (installed!=null && !String.Equals(installed,location,StringComparison.OrdinalIgnoreCase)) return 1638;
            tmp=Path.Combine(Path.GetTempPath(),"Pageink-"+Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(tmp);
            string package=Path.Combine(tmp,"Pageink.msi");
            using (Stream input=Assembly.GetExecutingAssembly().GetManifestResourceStream("Pageink.msi"))
            using (FileStream output=File.Create(package)) input.CopyTo(output);
            string flags=quiet?"/qn":"/passive";
            var info=new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"msiexec.exe"),
                "/i \""+package+"\" INSTALLROOT=\""+location+"\" "+flags+" /norestart");
            info.UseShellExecute=false;
            using (var engine=Process.Start(info)) {
                engine.WaitForExit();
                int code=engine.ExitCode;
                string message = code==0 || code==3010 ? "安装完成。\n"+location
                    : code==1638 ? "已安装相同或更新版本的滋滋笔记大王。\n请先在 Windows 的「已安装的应用」中卸载，再运行本安装程序。"
                    : "安装未完成。Windows Installer 错误代码 "+code+"。";
                if (!quiet && code!=1602) MessageBox.Show(message,"滋滋笔记大王");
                return code;
            }
        } catch (Exception ex) {
            if (!quiet) MessageBox.Show(ex.Message,"滋滋笔记大王安装失败");
            return 1;
        } finally {
            if (tmp!=null) {
                try { File.Delete(Path.Combine(tmp,"Pageink.msi")); Directory.Delete(tmp); }
                catch (IOException) {} catch (UnauthorizedAccessException) {}
            }
        }
    }
}
