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
using System.Linq;

partial class ToKnow {
  // No implementation in release builds. The native layout test moves
  // windows off-screen before their handles are created.
  static partial void BeforeDisplay(Form form);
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
  static T Busy<T>(string label,Func<T> work){
    if(probe)return work();
    Exception failure=null;
    T result=default(T);
    using(var f=new Form{Text="ToKnow",Width=430,Height=136,ControlBox=false,FormBorderStyle=FormBorderStyle.FixedDialog,
      StartPosition=FormStartPosition.CenterScreen,AutoScaleMode=AutoScaleMode.Dpi}){
      f.Controls.Add(new Label{Left=20,Top=16,Width=382,Height=36,Text=label});
      f.Controls.Add(new ProgressBar{Left=20,Top=58,Width=378,Height=14,Style=ProgressBarStyle.Marquee});
      bool done=false;
      f.FormClosing+=delegate(object sender,FormClosingEventArgs e){e.Cancel=!done;};
      f.Shown+=delegate{
        var worker=new Thread(new ThreadStart(delegate{
          try{result=work();}catch(Exception e){failure=e;}
          finally{f.BeginInvoke(new Action(delegate{done=true;f.Close();}));}
        }));
        worker.SetApartmentState(ApartmentState.STA);
        worker.Start();
      };
      BeforeDisplay(f);
      f.ShowDialog();
    }
    if(failure!=null)throw failure;
    return result;
  }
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
        if(reason=="MERGE_STALE")throw new Exception("两边的记录有变化，请重新核对。未执行这次合并。");
        if(reason=="MERGE_PAUSED")throw new Exception("个人库正在停记，已暂停操作。");
        if(reason=="TIER_OFFLINE")throw new Exception("请接回保存原件的外接盘。也可以先导出轻量包。");
        if(reason=="TIER_DAMAGED")throw new Exception("外接盘原件缺失或损坏。请核对备份。");
        if(reason=="DAMAGED_VAULT")throw new Exception("换机包内容不完整。请保留旧电脑的数据，重新导出到新文件。");
        if(reason=="TRANSFER_CHANGED")throw new Exception("选择的换机包已变化，请重新选择并核对。");
        if(reason=="TRANSFER_COUNT_MISMATCH")throw new Exception("恢复结果与导出清单不符，已停止导入。请保留旧库。");
        if(reason=="DESTINATION_EXISTS")throw new Exception("目标文件已存在，请换用新文件名。");
        if(reason=="VAULT_KEY_OR_WORKSPACE_MISMATCH"||reason=="INVALID_TRANSFER"||reason=="NOT_A_TRANSFER")
          throw new Exception("无法核对换机包。请选择同一次导出的数据包和密钥。");
        if(reason=="NO_WORKSPACE")throw new Exception("本机尚未建立工作区。请先打开 ToKnow。");
        if(reason=="INCOMPLETE_WORKSPACE")throw new Exception("个人库目录中缺少数据库，已停止安装。请先核对旧数据或备份。");
        if(reason=="INVALID_REVIEW")throw new Exception("此副本已不可用，请重新导入换机包。");
        if(reason=="INACTIVE_BUILD")throw new Exception("请从开始菜单重新打开当前版本。");
        if(reason=="UNSUPPORTED_DATABASE")throw new Exception("工作区版本不兼容，请使用更新的安装包。");
        if(reason=="WORKSPACE_CHANGED")throw new Exception("升级期间工作区发生变化，请关闭旧程序后重试。");
        if(reason=="WORKSPACE_BUSY")throw new Exception("个人库正在写入。请等保存完成并关闭旧工作区后重试。");
        if(reason=="SWITCH_PENDING")throw new Exception("上次切换未完成，请从开始菜单重新打开 ToKnow 恢复。");
        if(reason=="MISSING_SCHEMA_OBJECT"||reason=="SCHEMA_MISMATCH")throw new Exception("数据库结构不完整。请先核对备份和数据库检查报告，安装已停止。");
        if(reason=="ENOSPC")throw new Exception("存储空间不足，请腾出空间后重试。");
        throw new Exception("操作未完成。请检查可用空间、工作区版本和文件权限。\n"+reason);
      }
      return output.Result.Trim().Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries);
    }
  }
  static bool OwnLink(dynamic link,string args){
    return link.Description==marker&&link.Arguments==args&&
      String.Equals(link.TargetPath,Path.Combine(install,"Launch.exe"),StringComparison.OrdinalIgnoreCase);
  }
  static void Link(string folder,string name,string args,bool refreshOnly){
    string file=Path.Combine(folder,name+".lnk");
    if(refreshOnly&&!File.Exists(file))return;
    dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
    dynamic link=shell.CreateShortcut(file);
    if(File.Exists(file)&&!OwnLink(link,args))throw new Exception("同名快捷方式已存在，未覆盖。");
    link.Description=marker;link.TargetPath=Path.Combine(install,"Launch.exe");
    link.WorkingDirectory=install;link.Arguments=args;link.Save();
  }
  static bool Acquire(Mutex mutex,int timeout){
    try{return mutex.WaitOne(timeout);}catch(AbandonedMutexException){return true;}
  }
#if STUB
  [STAThread] static int Main(string[] args){
    Application.EnableVisualStyles();
    if(args.Length==1&&args[0]=="--uninstall")return Uninstall();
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
  static void EnsureLinkAvailable(string dir,string name,string args){
    string path=Path.Combine(dir,name+".lnk");
    if(!File.Exists(path))return;
    dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
    if(!OwnLink(shell.CreateShortcut(path),args))throw new Exception("已有同名或自定义快捷方式，已停止更新。");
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
  static string Install(){
    if(!probe){
      EventWaitHandle live;
      if(EventWaitHandle.TryOpenExisting(deskEvent,out live)){
        live.Dispose();
        throw new Exception("请先关闭 ToKnow 页面，等 15 秒后重试。");
      }
    }
    EnsureLinkAvailable(menu,"ToKnow","");
    EnsureLinkAvailable(menu,"ToKnow 换机与提醒","--manage");
    EnsureLinkAvailable(startup,"ToKnow 登录提醒","--login");
    CheckRegistration();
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
      if(version.ToString()!=Application.ProductVersion)throw new Exception("安装包版本信息不一致，请重新获取。");
      string reuse=null;
      if(File.Exists(current)){
        var old=File.ReadAllLines(current);
        if(old.Length!=3||!Regex.IsMatch(old[1],"^build-[a-f0-9]{32}$")||!Regex.IsMatch(old[2],"^[a-f0-9]{64}$"))
          throw new Exception("安装记录损坏，请先核对现有版本。");
        if(new Version(old[0])>version)throw new Exception("已安装更新的版本，取消降级。");
        if(old[2]==digest){
          var existing=Path.Combine(install,old[1]);
          if(Identical(folder,existing))reuse=existing;
        }
      }
      string launch=Path.Combine(install,"Launch.exe");
      if(File.Exists(launch)&&!File.Exists(current))throw new Exception("安装位置已有其他文件，请先核对。");
      string stub=folder+".exe";
      string next=folder+".txt";
      string[] result;
      try{
        File.Copy(Path.Combine(folder,"Launch.exe"),stub);
        File.WriteAllLines(next,new[]{version.ToString(),Path.GetFileName(reuse??folder),digest});
        result=Run("install");
        // Publish a usable build before creating first-run entry points.
        // Interrupted shortcut creation is repaired by the next install.
        if(File.Exists(current))File.Replace(next,current,null);
        else File.Move(next,current);
        published=reuse==null;
        if(File.Exists(launch))File.Replace(stub,launch,null);else File.Move(stub,launch);
        Link(menu,"ToKnow","",false);
        Link(menu,"ToKnow 换机与提醒","--manage",false);
        Link(startup,"ToKnow 登录提醒","--login",true);
        Register(version.ToString());
      }finally{File.Delete(next);File.Delete(stub);}
      string note="";
      bool clean=true;
      if(Directory.Exists(Path.Combine(install,"Assistant"))){
        here=reuse??folder;
        try{
          if(Run("refresh")[0]=="custom"){clean=false;note="\nCodex 项目有自定义修改，未自动更新。请先核对项目配置。";}
          else note="\n请在 Codex 中重开助理项目，以加载新版工具。";
        }catch{clean=false;note="\nCodex 项目尚未更新，请从「换机与提醒」重试连接。";}
      }
      here=reuse??folder;
      if(clean){
        try{var tracked=Run("installed");if(tracked.Length>1)note+="\n"+tracked[1];}
        catch{note+="\n旧程序清理已延期。";}
      }
      return "ToKnow "+version+" 已安装。请从开始菜单打开。\n换电脑时先打开「ToKnow 换机与提醒」导入数据。"+note+
        (result.Length>1?"\n旧版数据库副本保存在 "+result[1]:"");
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
        string message;
        try{message=Busy("正在检查程序、备份旧版数据并准备工作区…",Install);}finally{mutex.ReleaseMutex();}
        if(!probe)Tell(message);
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
      if(!OwnLink(link,"--login"))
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
    bool light=false;
    if(save){
      var choice=MessageBox.Show("携带已保存的教材原件？\n是 · 完整迁移，可直接查看原页。\n否 · 轻量迁移，保留正文、已有页图、引用和进度。","ToKnow",MessageBoxButtons.YesNoCancel);
      if(choice==DialogResult.Cancel)return;
      light=choice==DialogResult.No;
    }
    string vault=Choose(save,false);
    if(vault==null)return;
    string key=Choose(save,true);
    if(key==null)return;
    if(save&&(File.Exists(vault)||File.Exists(key)||String.Equals(Path.GetDirectoryName(key),Path.GetDirectoryName(vault),StringComparison.OrdinalIgnoreCase))){
      Tell("请选择不同目录和未使用的文件名，现有文件不会被替换。");return;
    }
    string files=Quote(vault)+" "+Quote(key);
    if(!save){
      var preview=Busy("正在核对换机包和密钥…",()=>Run("preview "+files));
      if(!Regex.IsMatch(preview[1],"^[a-f0-9-]{36}$"))throw new Exception("无法核对换机包。");
      if(!Yes((preview[0]=="separate"?"本机已有个人库。另存只读副本供核对？":"在这台电脑上接续个人库？")+
        "\n\n"+String.Join("\n",preview.Skip(2))+"\n\n仅导入可信的本人备份。"))return;
      files+=" "+preview[1];
    }
    var result=Busy(save?"正在导出并核对加密换机包…":"正在验证换机包并恢复到独立目录…",
      ()=>Run((save?(light?"light ":"export "):"import ")+files));
    if(save){Tell((light?"轻量换机包已保存，请另带教材原件。":"完整换机包已保存，含库中已保存的教材原件。")+"请分别传送密钥和数据包。");return;}
    Tell((result[0]=="installed"?"已接续个人数据。核对后请从开始菜单打开 ToKnow。\n请核对 Codex 账号。闲时图片分类和额外语义检索已暂停。":
      "已有工作区未变。可在「换机与提醒」重新打开只读副本。")+
      "\n"+result[3]+"\n"+result[2]+(result.Length>4?"\n"+result[4]:"")+"\n"+result[1]);
    Process.Start(Node("src\\desk\\start.mjs --managed --review "+Quote(result[1]),true));
  }
  static void Reviews(ComboBox list,Button open){
    var root=new DirectoryInfo(Path.Combine(profile,".toknow","v2"));
    list.Items.Clear();
    if(root.Exists)foreach(var dir in root.EnumerateDirectories("review-*")
      .Where(x=>Regex.IsMatch(x.Name,@"^review-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$")&&
        (x.Attributes&FileAttributes.ReparsePoint)==0).OrderByDescending(x=>x.CreationTimeUtc)){
      list.Items.Add(new ReviewEntry{PathName=dir.FullName,Title=dir.CreationTime.ToString("yyyy-MM-dd HH:mm:ss")+"  "+dir.Name.Substring(7,6)});
    }
    open.Visible=list.Visible=list.Items.Count>0;
    if(list.Items.Count>0)list.SelectedIndex=0;
    list.FindForm().Controls["select"].Visible=list.Items.Count>0;
    list.FindForm().Controls["merge"].Visible=list.Items.Count>0;
    list.FindForm().Height=list.Items.Count>0?496:412;
  }
  class ReviewEntry {
    public string PathName,Title;
    public override string ToString(){return Title;}
  }
  static bool HasLibrary(){
    return File.Exists(Path.Combine(profile,".toknow","v2","learning","toknow-probe.sqlite"));
  }
  static void Welcome(){
    bool launch=false;
    using(var f=new Form{Text="欢迎使用 ToKnow",Width=440,Height=210,StartPosition=FormStartPosition.CenterScreen,
      AutoScaleMode=AutoScaleMode.Dpi,MaximizeBox=false,FormBorderStyle=FormBorderStyle.FixedDialog}){
      var text=new Label{Left=24,Top=16,Width=380,Height=42,Text="换电脑了？请先从旧电脑导出换机包和密钥。\n若已创建工作区，之后导入的资料将保存在独立副本中。"};
      var start=new Button{Left=24,Top=64,Width=372,Height=38,Text="创建新工作区"};
      var resume=new Button{Left=24,Top=110,Width=372,Height=38,Text="从旧电脑接续"};
      f.Controls.AddRange(new Control[]{text,start,resume});
      start.Click+=delegate{launch=true;f.Close();};
      resume.Click+=delegate{
        try{Move(false);}catch(Exception e){Tell(e.Message);}
        if(HasLibrary()){
          start.Text="打开 ToKnow";
          resume.Visible=false;
          text.Text="个人库已接续。核对完毕后，打开 ToKnow 继续。";
          f.Height=166;
        }
      };
      BeforeDisplay(f);
      Application.Run(f);
    }
    if(launch)OpenDesk();
  }
  static string DataRoot(){return Path.Combine(profile,".toknow","v2");}
  static void SwitchLibrary(ReviewEntry entry){
    var check=Busy("正在核对副本…",()=>Run("review "+Quote(entry.PathName)));
    if(!Yes("将这份副本设为主库？\n"+entry.Title+"\n"+check[2]+
      "\n原库保留为可切回的副本，两个库不会合并。原库的自动备份将暂停。请先关掉所有相关页面、助手和提醒进程。"))return;
    using(var m=new Mutex(false,setupLock)){
      if(!Acquire(m,0))throw new Exception("安装程序正在运行。");
      try{
        foreach(string path in new[]{entry.PathName,Path.Combine(DataRoot(),"learning")}){
          try{using(File.Open(Path.Combine(path,"toknow-probe.sqlite"),FileMode.Open,FileAccess.Read,FileShare.None)){}}
          catch(IOException){throw new Exception("个人库仍在使用，请关闭相关页面和助理项目，等 15 秒后重试。");}
        }
        Busy("正在验证两个库并切换…",()=>Run("switch "+Quote(entry.PathName)));
      }finally{m.ReleaseMutex();}
    }
    Tell("主库已切换。请重新打开 ToKnow 并核对备份和提醒。");
  }
  static void Backup(){
    var status=Run("backup-status");
    if(status[0]=="disabled"){
      if(!Yes("启用自动加密备份？\n首次会完整备份并做恢复演练。工作区打开时每 15 分钟检查一次，退出时再检查。请选择外接盘上的新文件，密钥保存在另一位置。"))return;
      var path=Choose(true,false);
      if(path==null)return;
      var key=Choose(true,true);
      if(key==null)return;
      status=Busy("正在备份并验证可恢复性…",()=>Run("backup-start "+Quote(path)+" "+Quote(key)));
    }else{
      var action=MessageBox.Show(status[1]+"\n"+(status[0]=="other_library"?"当前配置属于其他主库，已暂停。\n":"")+
        "是 · 现在检查并补备份\n否 · 停止自动备份，保留现有文件\n取消 · 关闭","ToKnow",MessageBoxButtons.YesNoCancel);
      if(action==DialogResult.Cancel)return;
      if(action==DialogResult.No){
        if(Yes("停止自动备份？数据包和密钥会保留。"))Run("backup-stop");
        return;
      }
      status=Busy("正在检查备份…",()=>Run("backup-run"));
    }
    Tell((status[0]=="current"?"已完成备份检查。":status[0]=="deferred"?"数据包或密钥未连接，已延期。":
      status[0]=="other_library"?"当前配置属于其他主库。":"备份检查失败，请核对存储空间和文件。")+"\n"+status[1]);
  }
  static void Tier(){
    if(!File.Exists(Path.Combine(DataRoot(),"learning",".tier.json"))){
      if(!HasLibrary()){Tell("请先打开个人库。");return;}
      if(!Yes("启用教材原件分层？\n仅处理 30 天未用且至少 1 MiB 的普通原件。外接盘保存加密文件，密钥留在本机。先做好完整备份，断盘时仍能读正文。"))return;
      using(var folder=new FolderBrowserDialog{Description="选择外接盘上的目录，程序将在里面新建独立文件夹"}){
        if(folder.ShowDialog()!=DialogResult.OK)return;
        Run("tier-start "+Quote(Path.Combine(folder.SelectedPath,".")));
      }
      Tell("已启用。工作区空闲检查时每批最多移动 8 份。换机前请接回外接盘并完整导出。");
      return;
    }
    var choice=MessageBox.Show("是 · 立即整理冷热资料\n否 · 全部移回本机并停止分层\n取消 · 关闭","ToKnow",MessageBoxButtons.YesNoCancel);
    if(choice==DialogResult.Cancel)return;
    if(choice==DialogResult.No&&!Yes("确认回迁所有原件？请保证本机空间足够。外接盘上的加密文件将保留。"))return;
    Tell(Busy("正在校验和整理教材原件…",()=>Run(choice==DialogResult.Yes?"tier-run":"tier-restore"))[1]);
  }
  static void MergeLibrary(ReviewEntry entry){
    string path=Quote(entry.PathName);
    var plan=Busy("正在比对双方的版本和权限…",()=>Run("merge-preview "+path));
    if(plan.Length==3&&plan[1]=="-"){Tell(plan[2]);return;}
    if(!Regex.IsMatch(plan[1],"^[a-f0-9]{64}$"))throw new Exception("无法核对合并预览。");
    using(var form=new Form{Text="核对并合并 · "+entry.Title,Width=620,Height=plan.Length>3?540:230,
      StartPosition=FormStartPosition.CenterScreen,FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false}){
      form.Controls.Add(new Label{Left=18,Top=14,Width=562,Height=80,Text=plan[2]+"\n无冲突的记录将合并到主库。有分歧的练习、受限内容、教材和未发送的草稿仍保留在各自库中。未选择的冲突整条暂缓。"});
      var panel=new Panel{Left=18,Top=96,Width=570,Height=form.Height-205,AutoScroll=true};
      form.Controls.Add(panel);
      var choices=new System.Collections.Generic.List<ComboBox>();
      for(int i=3;i<plan.Length;i++){
        int y=(i-3)*124;
        var text=Encoding.UTF8.GetString(Convert.FromBase64String(plan[i])).Replace("\n",Environment.NewLine);
        panel.Controls.Add(new TextBox{Left=0,Top=y,Width=534,Height=78,Multiline=true,ReadOnly=true,ScrollBars=ScrollBars.Vertical,Text=text});
        var select=new ComboBox{Left=0,Top=y+82,Width=220,DropDownStyle=ComboBoxStyle.DropDownList};
        select.Items.AddRange(new string[]{"保留本机","采用副本","暂缓决定"});
        select.SelectedIndex=2;
        panel.Controls.Add(select);choices.Add(select);
      }
      form.Controls.Add(new Button{Left=440,Top=form.Height-94,Width=140,Height=36,Text="确认合并",DialogResult=DialogResult.OK});
      form.Controls.Add(new Button{Left=310,Top=form.Height-94,Width=120,Height=36,Text="取消",DialogResult=DialogResult.Cancel});
      if(form.ShowDialog()!=DialogResult.OK)return;
      string answers=String.Concat(choices.Select(c=>c.SelectedIndex.ToString()));
      Tell(Busy("正在合并并核对完整性…",()=>Run("merge "+path+" "+plan[1]+" "+answers))[1]);
    }
  }
  static void Manage(){
    bool launch=false;
    using(var f=new Form{Text="ToKnow · 换机与提醒",Width=440,Height=286,StartPosition=FormStartPosition.CenterScreen}){
      f.AutoScaleMode=AutoScaleMode.Dpi;
      f.MaximizeBox=false;f.FormBorderStyle=FormBorderStyle.FixedDialog;
      var list=new ComboBox{Left=24,Top=362,Width=248,DropDownStyle=ComboBoxStyle.DropDownList};
      var open=new Button{Left=279,Top=356,Width=117,Height=36,Text="核对只读副本"};
      var select=new Button{Name="select",Left=24,Top=398,Width=178,Height=36,Text="切换主库"};
      var merge=new Button{Name="merge",Left=210,Top=398,Width=186,Height=36,Text="预览合并"};
      merge.Click+=delegate{try{MergeLibrary((ReviewEntry)list.SelectedItem);}catch(Exception e){Tell(e.Message);}};
      f.Controls.Add(merge);
      f.Controls.Add(list);f.Controls.Add(open);f.Controls.Add(select);
      select.Click+=delegate{
        try{SwitchLibrary((ReviewEntry)list.SelectedItem);Reviews(list,open);}catch(Exception e){Tell(e.Message);}
      };
      open.Click+=delegate{
        try{
          var entry=(ReviewEntry)list.SelectedItem;
          var check=Busy("正在核对副本…",()=>Run("review "+Quote(entry.PathName)));
          if(Yes("打开这份只读副本？\n"+entry.Title+"\n"+check[2]))
            Process.Start(Node("src\\desk\\start.mjs --managed --review "+Quote(check[1]),true));
        }catch(Exception e){Tell(e.Message);}
      };
      Reviews(list,open);
      f.Controls.Add(new Label{Left=24,Top=14,Width=385,Height=42,Text="换机前等草稿保存完毕。请分开保管数据包和密钥。\n迁移不会复制登录凭据或电脑上的外部原件。"});
      string[] labels={"旧电脑 · 导出加密换机包","新电脑 · 导入并核对","启用本机登录提醒","连接 Codex 项目","自动备份与恢复检查","教材原件 · 冷热存储","打开 ToKnow"};
      if(File.Exists(LoginPath()))labels[2]="关闭本机登录提醒";
      for(int i=0;i<labels.Length;i++){
        int index=i;
        var b=new Button{Text=labels[i],Left=24,Top=58+42*i,Width=372,Height=36};
        b.Click+=delegate{
          try{
            if(index<2){Move(index==0);if(index==1)Reviews(list,open);}
            else if(index==2)ToggleLogin(b);
            else if(index==3)ConnectProject();
            else if(index==4)Backup();
            else if(index==5)Tier();
            else{launch=true;f.Close();}
          }catch(Exception e){Tell(e.Message);}
        };
        f.Controls.Add(b);
      }
      BeforeDisplay(f);
      Application.Run(f);
    }
    if(launch)OpenDesk();
  }
  static void ConnectProject(){
    if(!Yes("准备独立的 Codex 助理项目？\n你在 Codex 中打开并信任该项目后，可通过项目工具读写本机 ToKnow 个人库。\n程序升级会更新未修改的项目说明和工具路径。不会更改全局配置。"))return;
    var result=Busy("正在准备独立项目…",()=>Run("assistant"));
    if(result[0]=="custom"){Tell("已有项目文件经过修改，未覆盖。请核对 Assistant 目录下的说明和工具路径。");return;}
    Tell("在 Codex 中选择「打开项目」，选择即将显示的 Assistant 文件夹，再新建对话。\n"+result[1]+"\n如需换机，请在首次使用前完成导入。");
    Process.Start(new ProcessStartInfo(result[1]){UseShellExecute=true});
  }
  [STAThread] static int Main(string[] args){
    Application.EnableVisualStyles();
    try{
      if(File.Exists(Path.Combine(DataRoot(),".switch.json"))){
        using(var mutex=new Mutex(false,setupLock)){
          if(!Acquire(mutex,5000))throw new Exception("正在切换个人库，请稍后再试。");
          try{Run("recover-switch");}finally{mutex.ReleaseMutex();}
        }
      }
      if(args.Length>0&&args[0]=="--login")Process.Start(Node("src\\login.mjs",true));
      else if(args.Length>0)Manage();
      else if(!HasLibrary())Welcome();
      else OpenDesk();
      return 0;
    }catch(Exception e){if(args.Length==0||args[0]!="--login")Tell(e.Message);return 1;}
  }
#endif
}
