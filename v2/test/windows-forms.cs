using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows.Forms;

class NativeProbe {
  [STAThread] static int Main(string[] args){return ToKnow.CheckForms(args[0]);}
}

partial class ToKnow {
  static int captured;
  static Exception failed;
  static partial void BeforeDisplay(Form form){
    form.StartPosition=FormStartPosition.Manual;
    form.Location=new Point(-12000,-12000);
    form.ShowInTaskbar=false;
    form.Shown+=delegate{
      try{
        var items=form.Controls.Cast<Control>().Where(c=>c.Visible).ToArray();
        if(items.Any(c=>!form.ClientRectangle.Contains(c.Bounds)))throw new Exception("control out of bounds");
        if(items.Any(a=>items.Any(b=>a!=b&&a.Bounds.IntersectsWith(b.Bounds))))throw new Exception("overlap");
        if(captured==0&&items.OfType<Button>().Count()!=2)throw new Exception("first run choices");
        if(captured==1&&items.OfType<ComboBox>().Any())throw new Exception("empty review selector");
        if(captured==2&&items.OfType<ComboBox>().Single().Items.Count!=1)throw new Exception("missing copy");
        using(var bitmap=new Bitmap(form.Width,form.Height)){
          form.DrawToBitmap(bitmap,new Rectangle(0,0,form.Width,form.Height));
          bitmap.Save(Path.Combine(profile,++captured+".png"));
        }
      }catch(Exception e){failed=e;}
      if(!form.Controls.OfType<ProgressBar>().Any())form.BeginInvoke(new Action(()=>form.Close()));
    };
  }
  public static int CheckForms(string dir){
    profile=Path.GetFullPath(dir);
    if(!File.Exists(Path.Combine(profile,".toknow-install-test")))return 2;
    startup=menu=install=profile;
    Application.EnableVisualStyles();
    Welcome();
    Manage();
    Directory.CreateDirectory(Path.Combine(profile,".toknow","v2","review-"+Guid.NewGuid()));
    Manage();
    if(Busy("正在检查程序、备份旧版数据并准备工作区…",()=>{Thread.Sleep(120);return 27;})!=27)return 3;
    if(failed!=null){Console.Error.WriteLine(failed);return 4;}
    if(captured!=4)return 5;
    Console.WriteLine("First launch, management, side copy and busy dialog passed");
    return 0;
  }
}
