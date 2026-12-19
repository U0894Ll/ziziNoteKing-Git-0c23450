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

    // The program gets a folder of its own inside the folder the user picks.
    const string FolderName = "ziziNoteKing";

    static string FullPath(string input) {
        string raw = Environment.ExpandEnvironmentVariables(input.Trim()).Replace('/', '\\');
        if (raw.Length < 3 || !Char.IsLetter(raw[0]) || raw[1] != ':' || raw[2] != '\\' ||
            raw.Substring(2).IndexOfAny(new char[]{'"','<','>','|','*','?',':','\r','\n','\t'}) >= 0)
            throw new ArgumentException(@"请输入完整的本机路径，例如 D:\Software。");
        return Path.GetFullPath(raw);
    }

    internal static string Destination(string input) {
        string path = FullPath(input).TrimEnd('\\');
        if (path.Length < 3 || File.Exists(path)) throw new ArgumentException("请选择用于安装程序的文件夹。");
        return path;
    }

    // Where the program goes for the folder the user chose: a new ziziNoteKing folder inside it,
    // unless it already is one, or it is where the reader is installed now (then update it there).
    internal static string Target(string chosen, string installed) {
        string path = FullPath(chosen);
        string folder = path.TrimEnd('\\');
        if (installed != null && String.Equals(folder, installed, StringComparison.OrdinalIgnoreCase)) return installed;
        if (!String.Equals(Path.GetFileName(folder), FolderName, StringComparison.OrdinalIgnoreCase))
            path = Path.Combine(path, FolderName);
        return Destination(path);
    }

    // The dialog itself; its Tag holds the chosen location once 安装 is clicked.
    internal static Form Chooser(string initial, string installed) {
        var form = new Form();
        form.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        form.Text = "安装滋滋笔记大王";
        form.Font = SystemFonts.MessageBoxFont;
        form.StartPosition = FormStartPosition.CenterScreen;
        form.FormBorderStyle = FormBorderStyle.FixedDialog;
        form.MaximizeBox = form.MinimizeBox = false;
        form.AutoScaleMode = AutoScaleMode.Dpi;
        form.ClientSize = new Size(520,226);
        var label = new Label {Text="选择安装位置（会在里面新建 "+FolderName+" 文件夹）", AutoSize=true, Left=16, Top=16};
        var box = new TextBox {Text=initial, Left=16, Top=42, Width=399};
        var browse = new Button {Text="浏览…", Left=423, Top=40, Width=80};
        var heading = new Label {Text="程序会装在：", AutoSize=true, Left=16, Top=82};
        var where = new Label {Left=16, Top=104, Width=488, Height=40, Font=new Font(form.Font, FontStyle.Bold)};
        var note = new Label {Left=16, Top=146, Width=488, Height=36, ForeColor=SystemColors.GrayText};
        var install = new Button {Text="安装", Left=330, Top=186, Width=82};
        var cancel = new Button {Text="取消", Left=422, Top=186, Width=82, DialogResult=DialogResult.Cancel};
        form.Controls.AddRange(new Control[]{label,box,browse,heading,where,note,install,cancel});
        form.AcceptButton=install; form.CancelButton=cancel;
        EventHandler update = delegate {
            try {
                string target = Target(box.Text, installed);
                where.Text = target;
                note.ForeColor = SystemColors.GrayText;
                note.Text = installed == null ? "所选位置里会新建 "+FolderName+" 文件夹，程序都放在里面。"
                    : String.Equals(target, installed, StringComparison.OrdinalIgnoreCase) ? "已经装在这里，这次会直接更新。"
                    : "旧位置（"+installed+"）的程序会先被移除，书架和笔记不受影响。任务栏上固定的图标要重新固定一次。";
                install.Enabled = true;
            } catch (ArgumentException ex) {
                where.Text = "—";
                note.ForeColor = Color.Firebrick;
                note.Text = ex.Message;
                install.Enabled = false;
            }
        };
        box.TextChanged += update;
        update(null, EventArgs.Empty);
        browse.Click += delegate {
            using (var picker = new FolderBrowserDialog()) {
                picker.Description = "选择安装位置，程序会装在里面新建的 "+FolderName+" 文件夹中";
                string current = box.Text.Trim();
                if (Directory.Exists(current)) picker.SelectedPath = current;
                if (picker.ShowDialog(form)==DialogResult.OK) box.Text = picker.SelectedPath;
            }
        };
        install.Click += delegate {
            try {
                form.Tag = Target(box.Text, installed);
                form.DialogResult=DialogResult.OK;
            } catch (ArgumentException ex) {
                MessageBox.Show(form,ex.Message,"检查安装位置"); box.Focus();
            }
        };
        return form;
    }

    static string Choose(string initial, string installed) {
        using (var form = Chooser(initial, installed))
            return form.ShowDialog()==DialogResult.OK ? (string)form.Tag : null;
    }

    [STAThread]
    static int Main(string[] args) {
        bool quiet = Array.Exists(args, a => String.Equals(a,"/quiet",StringComparison.OrdinalIgnoreCase));
        string tmp = null;
        try {
            if (!Environment.Is64BitOperatingSystem) throw new PlatformNotSupportedException("需要 64 位 Windows。");
            string installed=ExistingInstallation();
            string programs=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs");
            string location=installed ?? Path.Combine(programs,FolderName);
            string chosen=null;
            foreach (string arg in args) {
                if (arg.StartsWith("/dir=",StringComparison.OrdinalIgnoreCase)) location=chosen=Destination(arg.Substring(5));
                else if (!String.Equals(arg,"/quiet",StringComparison.OrdinalIgnoreCase)) return 87;
            }
            if (!quiet) {
                Application.EnableVisualStyles();
                location=Choose(chosen ?? installed ?? programs,installed);
                if (location==null) return 1602;
            }
            // A new location for an installed reader is fine: the installer removes the old copy first.
            location=Destination(location);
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
