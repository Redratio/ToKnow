// Optional Windows QA host. The real mouse gesture supplies a shell FileDrop
// from a disk file to an unmodified desk page. No script injection.
using System;
using System.IO;
using System.Collections.Specialized;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;
class NativeDrop {
  [STAThread] static void Main(string[] args) {
    var url=new Uri(args[0]);
    if (url.Host!="127.0.0.1" || url.Scheme!="http") return;
    Application.EnableVisualStyles();
    var form=new Form {Text="ToKnow - Native Drop QA", Width=1050, Height=720};
    var page=new WebView2 {Dock=DockStyle.Fill};
    var file=new Button {Text=Path.GetFileName(args[1]),Dock=DockStyle.Top,Height=48};
    file.MouseDown+=(sender,e)=>{
      if(e.Button!=MouseButtons.Left)return;
      var data=new DataObject();
      data.SetFileDropList(new StringCollection {args[1]});
      file.DoDragDrop(data,DragDropEffects.Copy);
    };
    form.Controls.Add(page);
    form.Controls.Add(file);
    page.Source=url;
    Application.Run(form);
  }
}
