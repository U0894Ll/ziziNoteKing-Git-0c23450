using System.Reflection;
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyProduct("滋滋笔记大王")]
[assembly: AssemblyTitle("滋滋笔记大王")]
internal sealed class SiteWindow : Form {
    readonly WebView2[] views = new WebView2[2];
    readonly Task[] loading = new Task[2];
    readonly string[] homes;
    readonly string[] requested;
    readonly string[] messages = {"",""};
    readonly string[] names = {"GitHub","自定义网站"};
    readonly Button[] tabs = new Button[2];
    readonly Panel host = new Panel();
    readonly Label status = new Label(), address = new Label();
    readonly Button back, forward;
    readonly Color surface, tone, ink;
    Task<CoreWebView2Environment> environment;
    readonly string profile;
    int active;

    SiteWindow(string customSite, string data, bool dark, Color accent) {
        homes = String.IsNullOrEmpty(customSite) ? new string[]{"https://github.com/"} : new string[]{"https://github.com/",customSite};
        requested = (string[])homes.Clone();
        profile=Path.Combine(data,"WebsiteProfile");
        surface=dark?Color.FromArgb(32,33,36):Color.FromArgb(248,248,251);
        ink=dark?Color.WhiteSmoke:Color.FromArgb(31,31,35);
        tone=Color.FromArgb((surface.R*3+accent.R*2)/5,(surface.G*3+accent.G*2)/5,(surface.B*3+accent.B*2)/5);
        Text="网站 · 滋滋笔记大王";BackColor=surface;ForeColor=ink;
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font=new Font("Microsoft YaHei UI",10);MinimumSize=new Size(540,380);Size=new Size(1050,760);
        StartPosition=FormStartPosition.CenterScreen;
        var layout=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=1,RowCount=4,Margin=Padding.Empty,Padding=Padding.Empty};
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute,50));layout.RowStyles.Add(new RowStyle(SizeType.Absolute,42));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent,100));layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        var top=new FlowLayoutPanel{Dock=DockStyle.Fill,WrapContents=false,Padding=new Padding(9,5,5,2)};
        for(int i=0;i<homes.Length;i++){int n=i;tabs[i]=MakeButton(names[i],delegate { SelectSite(n); });top.Controls.Add(tabs[i]);}
        var nav=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=5,Padding=new Padding(8,0,8,2),RowCount=1};
        foreach(int w in new int[]{56,56,60})nav.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,w));
        nav.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));nav.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,112));
        back=MakeButton("后退",delegate{var v=views[active];if(v!=null&&v.CanGoBack)v.GoBack();});
        forward=MakeButton("前进",delegate{var v=views[active];if(v!=null&&v.CanGoForward)v.GoForward();});
        var refresh=MakeButton("刷新",delegate{var v=views[active];if(v==null||v.CoreWebView2==null){SelectSite(active);return;}
            if(messages[active].Length!=0||v.Source==null||!WebUrl(v.Source.AbsoluteUri))v.CoreWebView2.Navigate(requested[active]);else v.Reload();});
        address.AutoEllipsis=true;address.TextAlign=ContentAlignment.MiddleLeft;address.Dock=DockStyle.Fill;
        var external=MakeButton("浏览器中打开",delegate{OpenExternal(CurrentUrl());});
        nav.Controls.Add(back,0,0);nav.Controls.Add(forward,1,0);nav.Controls.Add(refresh,2,0);nav.Controls.Add(address,3,0);nav.Controls.Add(external,4,0);
        host.Dock=DockStyle.Fill;host.Margin=Padding.Empty;
        status.AutoSize=true;status.Padding=new Padding(12,5,12,5);status.ForeColor=ink;status.Visible=false;
        layout.Controls.Add(top,0,0);layout.Controls.Add(nav,0,1);layout.Controls.Add(host,0,2);layout.Controls.Add(status,0,3);
        Controls.Add(layout);Shown+=delegate{SelectSite(0);};
    }
    Button MakeButton(string name,Action click){
        var b=new Button{Text=name,FlatStyle=FlatStyle.Flat,AutoSize=true,AutoSizeMode=AutoSizeMode.GrowAndShrink,
            MinimumSize=new Size(0,30),Padding=new Padding(4,0,4,0),Margin=new Padding(2),BackColor=surface,ForeColor=ink,UseVisualStyleBackColor=false};
        b.FlatAppearance.BorderSize=0;b.Click+=delegate{click();};return b;
    }
    static bool WebUrl(string value){Uri uri;return Uri.TryCreate(value,UriKind.Absolute,out uri)&&uri.Scheme=="https"&&string.IsNullOrEmpty(uri.UserInfo);}
    string CurrentUrl(){
        var v=views[active];var url=v==null||v.Source==null?"":v.Source.AbsoluteUri;
        return WebUrl(url)?url:requested[active];
    }
    void OpenExternal(string url){
        if(!WebUrl(url))return;
        try{Process.Start(new ProcessStartInfo(url){UseShellExecute=true});}
        catch(Exception){messages[active]="无法打开系统浏览器。";UpdateBar();}
    }
    void UpdateBar(){
        if(IsDisposed||Disposing)return;
        var v=views[active];var core=v==null?null:v.CoreWebView2;
        back.Enabled=core!=null&&core.CanGoBack;forward.Enabled=core!=null&&core.CanGoForward;
        address.Text=CurrentUrl();status.Text=messages[active];status.Visible=status.Text.Length!=0;
        Text=names[active]+" · 滋滋笔记大王网站";
        for(int i=0;i<homes.Length;i++)tabs[i].BackColor=i==active?tone:surface;
    }
    async void SelectSite(int index){
        active=index;for(int i=0;i<homes.Length;i++)if(views[i]!=null)views[i].Visible=i==index;
        UpdateBar();
        if(loading[index]!=null)return;
        if(views[index]!=null&&views[index].CoreWebView2!=null)return;
        var task=InitializeSite(index);loading[index]=task;
        try{await task;}finally{loading[index]=null;}
    }
    async Task InitializeSite(int index){
        try{
            messages[index]="正在打开 "+names[index]+"…";UpdateBar();
            if(environment==null||environment.IsFaulted)environment=CoreWebView2Environment.CreateAsync(null,profile,null);
            var env=await environment;if(IsDisposed||Disposing)return;
            var view=new WebView2{Dock=DockStyle.Fill,Visible=active==index,DefaultBackgroundColor=surface};
            views[index]=view;host.Controls.Add(view);await view.EnsureCoreWebView2Async(env);
            if(IsDisposed||Disposing)return;
            var core=view.CoreWebView2;core.Settings.AreHostObjectsAllowed=false;core.Settings.IsWebMessageEnabled=false;
            core.NavigationStarting+=(s,e)=>{
                if(e.Uri=="about:blank")return;
                if(!WebUrl(e.Uri)){e.Cancel=true;return;}
                requested[index]=e.Uri;messages[index]="";UpdateBar();
            };
            core.NewWindowRequested+=(s,e)=>{e.Handled=true;if(e.IsUserInitiated&&WebUrl(e.Uri))core.Navigate(e.Uri);};
            core.SourceChanged+=delegate{UpdateBar();};core.HistoryChanged+=delegate{UpdateBar();};
            core.NavigationCompleted+=(s,e)=>{
                if(e.IsSuccess)messages[index]="";
                else if(e.WebErrorStatus!=CoreWebView2WebErrorStatus.OperationCanceled)messages[index]="网页未加载（"+e.WebErrorStatus+"）。可以刷新，或在系统浏览器中打开。";
                UpdateBar();
            };
            core.Navigate(homes[index]);view.Visible=active==index;
        }catch(Exception ex){
            if(IsDisposed||Disposing)return;
            if(views[index]!=null){views[index].Dispose();views[index]=null;}
            messages[index]=ex is WebView2RuntimeNotFoundException?"本机缺少 Microsoft Edge WebView2 运行时，可选择「浏览器中打开」。":"网站窗口暂时无法载入，可选择「刷新」或「浏览器中打开」。";
            UpdateBar();
        }
    }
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
    [STAThread] static void Main(string[] args){
        if(args.Length==0){OpenFromTaskbar();return;}
        if(args.Length!=4||(args[0].Length>0&&!WebUrl(args[0])))return;
        Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
        Color accent;try{accent=ColorTranslator.FromHtml(args[3]);}catch{accent=Color.MediumPurple;}
        Application.Run(new SiteWindow(args[0],args[1],args[2]=="dark",accent));
    }
}
