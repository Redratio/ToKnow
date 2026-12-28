using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

class ToKnow {
  static string here=AppDomain.CurrentDomain.BaseDirectory;
  static string profile=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
  static string install=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","ToKnow");
  static string menu=Environment.GetFolderPath(Environment.SpecialFolder.Programs);
  static string startup=Environment.GetFolderPath(Environment.SpecialFolder.Startup);
  static bool probe=false;
  const string setupLock=@"Local\ToKnow.Setup";
  const string deskEvent=@"Local\ToKnow.Desk";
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
      if(child.ExitCode!=0){
        string reason=errors.Result.Trim();
        if(reason=="VAULT_KEY_OR_WORKSPACE_MISMATCH"||reason=="INVALID_TRANSFER"||reason=="NOT_A_TRANSFER")
          throw new Exception("无法核对换机包。请选择同一次导出的数据包和密钥。");
        if(reason=="NO_WORKSPACE")throw new Exception("本机尚未建立工作区。请先打开 ToKnow。");
        if(reason=="UNSUPPORTED_DATABASE")throw new Exception("工作区版本不兼容，请使用更新的安装包。");
        if(reason=="WORKSPACE_CHANGED")throw new Exception("升级期间工作区发生变化，请关闭旧程序后重试。");
        if(reason=="ENOSPC")throw new Exception("存储空间不足，请腾出空间后重试。");
        throw new Exception("操作未完成。请检查可用空间、工作区版本和文件权限。\n"+reason);
      }
      return output.Result.Trim().Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries);
    }
  }
  static void Link(string folder,string name,string args,bool refreshOnly){
    string file=Path.Combine(folder,name+".lnk");
    if(refreshOnly&&!File.Exists(file))return;
    dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
    dynamic link=shell.CreateShortcut(file);
    if(File.Exists(file)&&link.Description!=marker)throw new Exception("同名快捷方式已存在，未覆盖。");
    link.Description=marker;link.TargetPath=Path.Combine(install,"Launch.exe");
    link.WorkingDirectory=install;link.Arguments=args;link.Save();
  }
  static bool Acquire(Mutex mutex,int timeout){
    try{return mutex.WaitOne(timeout);}catch(AbandonedMutexException){return true;}
  }
#if STUB
  [STAThread] static int Main(string[] args){
    try{
      using(var mutex=new Mutex(false,setupLock)){
        if(!Acquire(mutex,120000))throw new Exception();
        try{
          var build=File.ReadAllLines(Path.Combine(here,"current.txt"))[1];
          if(!Regex.IsMatch(build,"^build-[a-f0-9]{32}$"))throw new Exception();
          var dir=Path.Combine(here,build);
          var arg=args.Length>0&&(args[0]=="--manage"||args[0]=="--login")?args[0]:"";
          Process.Start(new ProcessStartInfo(Path.Combine(dir,"ToKnow.exe"),arg){WorkingDirectory=dir,UseShellExecute=false});
        }finally{mutex.ReleaseMutex();}
      }
      return 0;
    }catch{
      if(args.Length==0||args[0]!="--login")Tell("无法打开当前版本。请重新运行 ToKnow 安装包，个人库仍在用户目录。");
      return 1;
    }
  }
#elif SETUP
  static void EnsureLinkAvailable(string dir,string name){
    string path=Path.Combine(dir,name+".lnk");
    if(!File.Exists(path))return;
    dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
    if(shell.CreateShortcut(path).Description!=marker)throw new Exception("已有同名的其他快捷方式，已停止更新。");
  }
  static bool Identical(string staged,string active){
    if(!Directory.Exists(active))return false;
    try{
      using(var hash=SHA256.Create()){
        foreach(var file in Directory.EnumerateFiles(staged,"*",SearchOption.AllDirectories)){
          var other=Path.Combine(active,file.Substring(staged.Length+1));
          if(!File.Exists(other)||new FileInfo(file).Length!=new FileInfo(other).Length)return false;
          using(var a=File.OpenRead(file))
          using(var b=File.OpenRead(other))
            if(!System.Collections.StructuralComparisons.StructuralEqualityComparer.Equals(hash.ComputeHash(a),hash.ComputeHash(b)))return false;
        }
      }
      return true;
    }catch(IOException){return false;}
  }
  static void Install(){
    if(!probe){
      EventWaitHandle live;
      if(EventWaitHandle.TryOpenExisting(deskEvent,out live)){
        live.Dispose();
        throw new Exception("请先关闭 ToKnow 页面，等 15 秒后重试。");
      }
    }
    EnsureLinkAvailable(menu,"ToKnow");
    EnsureLinkAvailable(menu,"ToKnow 换机与提醒");
    EnsureLinkAvailable(startup,"ToKnow 登录提醒");
    Directory.CreateDirectory(install);
    string current=Path.Combine(install,"current.txt");
    string folder=Path.Combine(install,"build-"+Guid.NewGuid().ToString("N"));
    Directory.CreateDirectory(folder);
    here=folder;
    bool published=false;
    try{
      var assembly=Assembly.GetExecutingAssembly();
      string digest;
      using(var stream=assembly.GetManifestResourceStream("payload"))
      using(var sha=SHA256.Create()){
        digest=BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant();
        using(var reader=new StreamReader(assembly.GetManifestResourceStream("checksum")))
          if(reader.ReadToEnd().Trim()!=digest)throw new Exception("安装包不完整，请重新获取。");
        stream.Position=0;
        using(var archive=new ZipArchive(stream,ZipArchiveMode.Read))archive.ExtractToDirectory(folder);
      }
      var version=new Version(File.ReadAllText(Path.Combine(folder,"version.txt")));
      string reuse=null;
      if(File.Exists(current)){
        var old=File.ReadAllLines(current);
        if(new Version(old[0])>version)throw new Exception("已安装更新的版本，取消降级。");
        if(old.Length>=3&&old[2]==digest&&Regex.IsMatch(old[1],"^build-[a-f0-9]{32}$")){
          var existing=Path.Combine(install,old[1]);
          if(Identical(folder,existing))reuse=existing;
        }
      }
      string launch=Path.Combine(install,"Launch.exe");
      if(File.Exists(launch)&&!File.Exists(current))throw new Exception("安装位置已有其他文件，请先核对。");
      string stub=folder+".exe";
      File.Copy(Path.Combine(folder,"Launch.exe"),stub);
      if(File.Exists(launch))File.Replace(stub,launch,null);else File.Move(stub,launch);
      Link(menu,"ToKnow","",false);
      Link(menu,"ToKnow 换机与提醒","--manage",false);
      Link(startup,"ToKnow 登录提醒","--login",true);
      string next=folder+".txt";
      File.WriteAllLines(next,new[]{version.ToString(),Path.GetFileName(reuse??folder),digest});
      string[] result;
      try{
        result=Run("install");
        if(File.Exists(current))File.Replace(next,current,null);
        else File.Move(next,current);
        published=reuse==null;
      }finally{if(File.Exists(next))File.Delete(next);}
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
      using(var mutex=new Mutex(false,probe?setupLock+".Test":setupLock)){
        if(!Acquire(mutex,0))throw new Exception("另一个安装程序正在运行。");
        try{Install();}finally{mutex.ReleaseMutex();}
      }
      return 0;
    }catch(Exception e){if(!probe)Tell(e.Message);else File.WriteAllText(Path.Combine(menu,"error.txt"),e.Message);return 1;}
  }
#else
  // An installed desk has no console. A second launch tells the same
  // process to reopen the browser, without persisting its bearer URL.
  static void OpenDesk(){
    bool first;
    using(var signal=new EventWaitHandle(false,EventResetMode.AutoReset,deskEvent,out first)){
      if(!first){signal.Set();return;}
      var p=Node("src\\desk\\start.mjs --managed",true);
      p.RedirectStandardInput=true;
      using(var child=Process.Start(p)){
        var notify=ThreadPool.RegisterWaitForSingleObject(signal,delegate{
          try{child.StandardInput.WriteLine("open");child.StandardInput.Flush();}
          catch(IOException){}catch(InvalidOperationException){}
        },null,Timeout.Infinite,false);
        try{
          child.WaitForExit();
          if(child.ExitCode!=0)Tell("工作区未能正常打开，请检查浏览器、数据目录和安装版本。");
        }finally{notify.Unregister(null);}
      }
    }
  }
  static string LoginPath(){return Path.Combine(startup,"ToKnow 登录提醒.lnk");}
  static void ToggleLogin(Button button){
    if(File.Exists(LoginPath())){
      dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
      dynamic link=shell.CreateShortcut(LoginPath());
      if(link.Description!=marker||link.Arguments!="--login"||
        !String.Equals(link.TargetPath,Path.Combine(install,"Launch.exe"),StringComparison.OrdinalIgnoreCase))
        throw new Exception("此快捷方式不属于当前安装，未修改。");
      File.Delete(LoginPath());
      button.Text="启用本机登录提醒";
      Tell("下次登录将不再自动启动提醒。已运行的提醒会持续到本次注销。");
      return;
    }
    if(File.Exists(Path.Combine(startup,"ToKnow Reminders.lnk"))){Tell("已有开发版登录提醒，请先核对旧入口，未重复设置。");return;}
    Link(startup,"ToKnow 登录提醒","--login",false);
    button.Text="关闭本机登录提醒";
    Process.Start(Node("src\\login.mjs",true));
    Tell("已设置当前用户登录时恢复提醒。换机后请在旧电脑关闭登录提醒，以免重复。");
  }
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
    Process.Start(Node("src\\desk\\start.mjs --managed --review "+Quote(result[1]),true));
  }
  static void Manage(){
    bool launch=false;
    using(var f=new Form{Text="ToKnow · 换机与提醒",Width=440,Height=286,StartPosition=FormStartPosition.CenterScreen}){
      f.AutoScaleMode=AutoScaleMode.Dpi;
      f.Controls.Add(new Label{Left=24,Top=14,Width=385,Height=42,Text="换机前等草稿保存完毕。请分开保管数据包和密钥。\n迁移不会复制登录凭据或电脑上的外部原件。"});
      string[] labels={"旧电脑 · 导出加密换机包","新电脑 · 导入并核对","启用本机登录提醒","打开 ToKnow"};
      if(File.Exists(LoginPath()))labels[2]="关闭本机登录提醒";
      for(int i=0;i<labels.Length;i++){
        int index=i;
        var b=new Button{Text=labels[i],Left=24,Top=58+42*i,Width=372,Height=36};
        b.Click+=delegate{
          try{
            f.UseWaitCursor=true;
            if(index<2)Move(index==0);
            else if(index==2)ToggleLogin(b);
            else{launch=true;f.Close();}
          }catch(Exception e){Tell(e.Message);}finally{if(!f.IsDisposed)f.UseWaitCursor=false;}
        };
        f.Controls.Add(b);
      }
      Application.Run(f);
    }
    if(launch)OpenDesk();
  }
  [STAThread] static int Main(string[] args){
    Application.EnableVisualStyles();
    try{
      if(args.Length>0&&args[0]=="--login")Process.Start(Node("src\\login.mjs",true));
      else if(args.Length>0||!File.Exists(Path.Combine(profile,".toknow","v2","learning","toknow-probe.sqlite")))Manage();
      else OpenDesk();
      return 0;
    }catch(Exception e){if(args.Length==0||args[0]!="--login")Tell(e.Message);return 1;}
  }
#endif
}
