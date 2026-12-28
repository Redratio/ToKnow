#if STUB || SETUP
using Microsoft.Win32;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;

partial class ToKnow {
  const string registration=@"Software\Microsoft\Windows\CurrentVersion\Uninstall\ToKnow";
  static string RemovalCommand(){return Quote(Path.Combine(install,"Launch.exe"))+" --uninstall";}
  static void CheckRegistration(){
    if(probe)return;
    using(var k=Registry.CurrentUser.OpenSubKey(registration)){
      if(k!=null&&!String.Equals(k.GetValue("UninstallString") as string,RemovalCommand(),StringComparison.OrdinalIgnoreCase))
        throw new Exception("系统已有其他同名安装记录，未覆盖。");
    }
  }
#if SETUP
  static void Register(string version){
    if(probe){File.WriteAllLines(Path.Combine(menu,"registration.txt"),new[]{version,RemovalCommand()});return;}
    using(var k=Registry.CurrentUser.CreateSubKey(registration)){
      k.SetValue("UninstallString",RemovalCommand());
      k.SetValue("DisplayName","ToKnow");
      k.SetValue("DisplayVersion",version);
      k.SetValue("InstallLocation",install);
      k.SetValue("DisplayIcon",Path.Combine(install,"Launch.exe"));
      k.SetValue("NoModify",1);k.SetValue("NoRepair",1);
    }
  }
#else
  static bool Plain(string path){return (File.GetAttributes(path)&FileAttributes.ReparsePoint)==0;}
  static string Digest(string path){
    using(var sha=SHA256.Create())
    using(var file=File.OpenRead(path))return BitConverter.ToString(sha.ComputeHash(file)).Replace("-","").ToLowerInvariant();
  }
  static void RemoveLink(string dir,string name,string args){
    string path=Path.Combine(dir,name+".lnk");
    if(!File.Exists(path)||!Plain(path))return;
    dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
    dynamic link=shell.CreateShortcut(path);
    if(link.Description==marker&&link.Arguments==args&&
      String.Equals(link.TargetPath,Path.Combine(install,"Launch.exe"),StringComparison.OrdinalIgnoreCase))File.Delete(path);
  }
  // Only literal package paths may be removed. Never enumerate user files
  // recursively, follow directory junctions or remove modified resources.
  static string Member(string root,string name){
    string path=root;
    foreach(string part in name.Split('/')){
      if(part==""||part=="."||part==".."||part.EndsWith(".")||part.EndsWith(" ")||
         part.IndexOfAny(Path.GetInvalidFileNameChars())>=0)return null;
      path=Path.Combine(path,part);
      if((!File.Exists(path)&&!Directory.Exists(path))||!Plain(path))return null;
    }
    return File.Exists(path)?path:null;
  }
  static void EmptyDirectory(string path){
    if(Directory.Exists(path)&&Plain(path)&&!Directory.EnumerateFileSystemEntries(path).Any())Directory.Delete(path);
  }
  static string RemoveInstalled(){
    CheckRegistration();
    if(!Plain(install))throw new Exception("无法核对安装目录，已停止。");
    string current=Member(install,"current.txt"),launch=Member(install,"Launch.exe");
    if(current==null||launch==null)throw new Exception("安装记录缺失，请重新安装后重试。");
    string[] info=File.ReadAllLines(current);
    if(info.Length!=3||!Regex.IsMatch(info[1],"^build-[a-f0-9]{32}$"))throw new Exception("安装记录损坏。");
    var files=new List<string>();
    var dirs=new HashSet<string>();
    bool confirmed=false;
    foreach(string dir in Directory.EnumerateDirectories(install,"build-*")){
      if(!Regex.IsMatch(Path.GetFileName(dir),"^build-[a-f0-9]{32}$")||!Plain(dir))continue;
      string manifest=Member(dir,"release.tsv");
      if(manifest==null)continue;
      var entries=File.ReadAllLines(manifest);
      if(!entries.Any(line=>line.EndsWith("\tLaunch.exe"))||!entries.Any(line=>line.EndsWith("\tToKnow.exe")))continue;
      foreach(var line in entries){
        string[] parts=line.Split('\t');
        if(parts.Length!=2||!Regex.IsMatch(parts[0],"^[a-f0-9]{64}$"))continue;
        if(Path.GetFileName(dir)==info[1]&&parts[1]=="Launch.exe"&&Digest(launch)==parts[0])confirmed=true;
        string file=Member(dir,parts[1]);
        if(file==null||Digest(file)!=parts[0])continue;
        if(parts[1]=="node.exe"||parts[1]=="ToKnow.exe"){
          try{using(File.Open(file,FileMode.Open,FileAccess.Write,FileShare.None)){}}
          catch(IOException){throw new Exception("程序仍在使用。请先关闭工作区、核对页面和 Codex 助理项目。提醒仍在运行时请关闭登录提醒并注销后重试。");}
        }
        files.Add(file);
        for(string d=Path.GetDirectoryName(file);d!=dir;d=Path.GetDirectoryName(d))dirs.Add(d);
      }
      files.Add(manifest);dirs.Add(dir);
    }
    if(!confirmed)throw new Exception("启动器与安装清单不一致，请重新安装后再试。");
    RemoveLink(menu,"ToKnow","");
    RemoveLink(menu,"ToKnow 换机与提醒","--manage");
    RemoveLink(startup,"ToKnow 登录提醒","--login");
    foreach(string file in files)File.Delete(file);
    foreach(string dir in dirs.OrderByDescending(p=>p.Length))EmptyDirectory(dir);
    if(probe)File.Delete(Path.Combine(menu,"registration.txt"));
    else Registry.CurrentUser.DeleteSubKey(registration,false);
    // The running image cannot always be deleted on Windows. Move just
    // this stub into the user's temporary directory when possible.
    if(probe)File.Delete(launch);
    else try{File.Move(launch,Path.Combine(Path.GetTempPath(),"ToKnow-"+Guid.NewGuid().ToString("N")+".tmp"));}
      catch(IOException){}catch(UnauthorizedAccessException){}
    if(!File.Exists(launch))File.Delete(current);
    try{EmptyDirectory(install);}catch(IOException){}
    return "已移除程序入口。个人库、备份和助理项目仍保留。"+
      (Directory.Exists(install)?"\n安装目录中有保留文件："+install:"");
  }
  static int Uninstall(){
    try{
      if(!String.Equals(Path.GetFullPath(here).TrimEnd('\\'),install,StringComparison.OrdinalIgnoreCase))
        throw new Exception("请从 Windows 的已安装应用中卸载。");
      if(!Yes("卸载 ToKnow 和本机登录提醒？\n保留个人库、备份、助理项目和改过的文件。请先关闭相关窗口。"))return 0;
      using(var mutex=new Mutex(false,setupLock)){
        if(!Acquire(mutex,0))throw new Exception("安装程序正在运行。");
        try{
          EventWaitHandle live;
          if(EventWaitHandle.TryOpenExisting(deskEvent,out live)){live.Dispose();throw new Exception("请先关闭 ToKnow 页面，等 15 秒后重试。");}
          Tell(Busy("正在核对并移除未修改的程序文件…",RemoveInstalled));
        }finally{mutex.ReleaseMutex();}
      }
      return 0;
    }catch(Exception e){Tell("卸载未完成。"+e.Message);return 1;}
  }
#endif
}
#endif
