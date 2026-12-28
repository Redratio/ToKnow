using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

class ToKnow {
  static string here=AppDomain.CurrentDomain.BaseDirectory;
  static string profile=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
  static string install=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","ToKnow");
  static string menu=Environment.GetFolderPath(Environment.SpecialFolder.Programs);
  static string startup=Environment.GetFolderPath(Environment.SpecialFolder.Startup);
  static bool probe;
  const string marker="ToKnow Windows launcher";
  static void Tell(string text){MessageBox.Show(text,"ToKnow",MessageBoxButtons.OK,MessageBoxIcon.Information);}
  static bool Yes(string text){return MessageBox.Show(text,"ToKnow",MessageBoxButtons.YesNo,MessageBoxIcon.Question)==DialogResult.Yes;}
  static string Quote(string arg){return "\""+arg+"\"";}
  static ProcessStartInfo Node(string args,bool hidden){
    var p=new ProcessStartInfo(Path.Combine(here,"node.exe"),args);
    p.WorkingDirectory=here;p.UseShellExecute=false;p.CreateNoWindow=hidden;
    p.EnvironmentVariables.Remove("NODE_OPTIONS");
    p.EnvironmentVariables.Remove("NODE_PATH");
    if(probe)p.EnvironmentVariables["USERPROFILE"]=profile;
    return p;
  }
  static string[] Run(string args){
    var p=Node("src\\maintenance\\release.mjs "+args,true);
    p.RedirectStandardOutput=p.RedirectStandardError=true;
    p.StandardOutputEncoding=Encoding.UTF8;
    using(var child=Process.Start(p)){
      var output=child.StandardOutput.ReadToEndAsync();
      var errors=child.StandardError.ReadToEndAsync();
      child.WaitForExit();
      if(child.ExitCode!=0)throw new Exception("操作未完成。请检查剩余空间、工作区版本和文件权限。\n"+errors.Result.Trim());
      return output.Result.Trim().Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries);
    }
  }
  static void Link(string folder,string name,string args,bool refreshOnly){
    string file=Path.Combine(folder,name+".lnk");
    if(refreshOnly&&!File.Exists(file))return;
    dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
    dynamic link=shell.CreateShortcut(file);
    if(File.Exists(file)&&link.Description!=marker)throw new Exception("同名快捷方式已存在，未覆盖。");
    link.Description=marker;link.TargetPath=Path.Combine(here,"ToKnow.exe");
    link.WorkingDirectory=here;link.Arguments=args;link.Save();
  }
#if SETUP
  static void Install(){
    Directory.CreateDirectory(install);
    string current=Path.Combine(install,"current.txt");
    string folder=Path.Combine(install,"build-"+Guid.NewGuid().ToString("N"));
    Directory.CreateDirectory(folder);
    here=folder;
    bool published=false;
    try{
      using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("payload"))
      using(var archive=new ZipArchive(stream,ZipArchiveMode.Read)){
        archive.ExtractToDirectory(folder);
      }
      var version=new Version(File.ReadAllText(Path.Combine(folder,"version.txt")));
      if(File.Exists(current)){
        var old=File.ReadAllLines(current);
        if(new Version(old[0])>version)throw new Exception("已安装更新的版本，取消降级。");
      }
      string[] result=Run("install");
      string next=folder+".txt";
      File.WriteAllLines(next,new[]{version.ToString(),Path.GetFileName(folder)});
      if(File.Exists(current))File.Replace(next,current,null);
      else File.Move(next,current);
      published=true;
      Link(menu,"ToKnow","",false);
      Link(menu,"ToKnow 换机与提醒","--manage",false);
      Link(startup,"ToKnow 登录提醒","--login",true);
      if(!probe)Tell("ToKnow "+version+" 已安装。请从开始菜单打开。\n换电脑时先打开「ToKnow 换机与提醒」导入数据。"+
        (result.Length>1?"\n旧版数据库副本保存在 "+result[1]:""));
    }finally{
      if(!published&&Directory.Exists(folder))Directory.Delete(folder,true);
    }
  }
  [STAThread] static int Main(string[] args){
    Application.EnableVisualStyles();
    try{
      probe=args.Length==2&&args[0]=="--probe";
      if(probe){
        // QA creates an isolated directory with an explicit sentinel. Never
        // use actual profile, Start Menu or login locations in this mode.
        string qa=Path.GetFullPath(args[1]);
        if(!File.Exists(Path.Combine(qa,".toknow-install-test")))return 2;
        profile=Path.Combine(qa,"profile");
        install=Path.Combine(qa,"install");
        menu=Path.Combine(qa,"menu");startup=Path.Combine(qa,"startup");
        foreach(var dir in new[]{profile,menu,startup})Directory.CreateDirectory(dir);
      }else if(!Yes("为当前用户安装或更新 ToKnow？\n请先关闭旧版工作区。个人数据单独保存在用户目录。"))return 0;
      using(var mutex=new Mutex(false,"Local\\ToKnowSetup")){
        if(!mutex.WaitOne(0))throw new Exception("另一个安装程序正在运行。");
        try{Install();}finally{mutex.ReleaseMutex();}
      }
      return 0;
    }catch(Exception e){if(!probe)Tell(e.Message);else File.WriteAllText(Path.Combine(menu,"error.txt"),e.Message);return 1;}
  }
#else
  static string Choose(bool save,bool key){
    using(FileDialog dlg=save?(FileDialog)new SaveFileDialog():new OpenFileDialog()){
      dlg.Title=(save?"保存":"选择")+(key?"独立密钥（请与数据包分开保管）":"ToKnow 换机包");
      dlg.Filter=key?"ToKnow 密钥|*.toknow-key":"ToKnow 换机包|*.toknow-vault";
      dlg.RestoreDirectory=true;
      if(save)dlg.FileName="ToKnow-"+DateTime.Now.ToString("yyyyMMdd-HHmmss");
      return dlg.ShowDialog()==DialogResult.OK?dlg.FileName:null;
    }
  }
  static void Move(bool save){
    string vault=Choose(save,false);
    if(vault==null)return;
    string key=Choose(save,true);
    if(key==null)return;
    if(save&&(File.Exists(vault)||File.Exists(key)||String.Equals(Path.GetDirectoryName(key),Path.GetDirectoryName(vault),StringComparison.OrdinalIgnoreCase))){
      Tell("请选择不同目录和未使用的文件名，现有文件不会被替换。");return;
    }
    if(!save&&!Yes("仅导入可信的本人备份。新工作区会保留学习记录、档案和待办。若已有数据，将单独恢复供核对。"))return;
    var result=Run((save?"export ":"import ")+Quote(vault)+" "+Quote(key));
    if(save){Tell("换机包已保存。请分别传送密钥和数据包，密钥丢失无法解密。原版 PDF 请另行保留。");return;}
    Tell((result[0]=="installed"?"已接续个人数据。关闭核对窗口后从开始菜单打开 ToKnow。":"已有工作区未变。已另存副本，仅供核对。")+
      "\n"+result[1]+"\n请核对 Codex 账号。闲时图片分类和额外语义检索已暂停，可在历史对话中重新启用。");
    Process.Start(Node("src\\desk\\start.mjs --review "+Quote(result[1]),false));
  }
  static void Manage(){
    using(var f=new Form{Text="ToKnow · 换机与提醒",Width=440,Height=286,StartPosition=FormStartPosition.CenterScreen}){
      f.AutoScaleMode=AutoScaleMode.Dpi;
      f.Controls.Add(new Label{Left=24,Top=14,Width=385,Height=42,Text="换机前等草稿保存完毕。请分开保管数据包和密钥。\n迁移不会复制登录凭据或电脑上的外部原件。"});
      string[] labels={"旧电脑 · 导出加密换机包","新电脑 · 导入并核对","启用本机登录提醒","打开 ToKnow"};
      for(int i=0;i<labels.Length;i++){
        int index=i;
        var b=new Button{Text=labels[i],Left=24,Top=58+42*i,Width=372,Height=36};
        b.Click+=delegate{
          try{
            f.UseWaitCursor=true;
            if(index<2)Move(index==0);
            else if(index==2){
              if(File.Exists(Path.Combine(startup,"ToKnow Reminders.lnk"))){Tell("已有开发版登录提醒，请先核对旧入口，未重复设置。");return;}
              Link(startup,"ToKnow 登录提醒","--login",false);
              Process.Start(Node("src\\login.mjs",true));
              Tell("已设置当前用户登录时恢复提醒。换机后请在旧电脑关闭登录提醒，以免重复。");
            }else{Process.Start(Node("src\\desk\\start.mjs",false));f.Close();}
          }catch(Exception e){Tell(e.Message);}finally{f.UseWaitCursor=false;}
        };
        f.Controls.Add(b);
      }
      Application.Run(f);
    }
  }
  [STAThread] static int Main(string[] args){
    Application.EnableVisualStyles();
    try{
      if(args.Length>0&&args[0]=="--login")Process.Start(Node("src\\login.mjs",true));
      else if(args.Length>0||!File.Exists(Path.Combine(profile,".toknow","v2","learning","toknow-probe.sqlite")))Manage();
      else Process.Start(Node("src\\desk\\start.mjs",false));
      return 0;
    }catch(Exception e){if(args.Length==0||args[0]!="--login")Tell(e.Message);return 1;}
  }
#endif
}
