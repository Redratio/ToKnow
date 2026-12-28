using System;
using System.IO;
using System.Threading;

// Only compiled by test/install-win.mjs. Never linked into the product.
class RemoveProbe {
  [STAThread] static int Main(string[] args){return ToKnow.CheckRemove(args[0]);}
}
partial class ToKnow {
  public static int CheckRemove(string path){
    var dir=new DirectoryInfo(Path.GetFullPath(path));
    if(!dir.Parent.Name.StartsWith("tk-release-")||
       !File.Exists(Path.Combine(dir.FullName,".toknow-install-test")))return 2;
    probe=true;
    install=Path.Combine(dir.FullName,"install");
    menu=Path.Combine(dir.FullName,"menu");
    startup=Path.Combine(dir.FullName,"startup");
    profile=Path.Combine(dir.FullName,"profile");
    try{RemoveInstalled();return 0;}
    catch(Exception e){Console.Error.WriteLine(e.Message);return 1;}
  }
}
