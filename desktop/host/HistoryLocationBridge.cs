using System;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Interop;
using Forms=System.Windows.Forms;

public sealed partial class WorkbenchWindow {
 bool archiveMoving;
 static string DefaultArchiveRoot { get { return Path.Combine(WorkbenchHost.DataRoot,"History"); } }
 static string ArchivePointer { get { return Path.Combine(WorkbenchHost.DataRoot,"history-directory.txt"); } }

 bool OpenArchiveDirectory(){
  string folder=archive.Store.Root;
  if(!Directory.Exists(folder)){
   if(File.Exists(ArchivePointer))throw new DirectoryNotFoundException("当前历史目录不可用。");
   Directory.CreateDirectory(folder);
  }
  using(Process.Start(new ProcessStartInfo{
   FileName=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe"),
   Arguments=QuoteArgument(folder),UseShellExecute=true
  })){}
  return true;
 }

 async Task<object> MoveArchiveDirectory(){
  if(IsExiting||archiveMoving)throw new InvalidOperationException("历史目录正在迁移，请稍候。");
  archiveMoving=true;
  try{
   string parent;
   using(var dialog=new Forms.FolderBrowserDialog()){
    dialog.Description=UiLanguage.Text("选择迁移位置。AsterHub 会创建历史目录并移动已有记录。");
    dialog.ShowNewFolderButton=true;
    string current=Path.GetDirectoryName(archive.Store.Root);
    if(Directory.Exists(current))dialog.SelectedPath=current;
    if(dialog.ShowDialog(new FileDialogOwner(new WindowInteropHelper(this).Handle))!=Forms.DialogResult.OK)return new{cancelled=true};
    parent=dialog.SelectedPath;
   }
   Send(new{type="archive-location",value=new{root=archive.Store.Root,moving=true}});
   ArchiveMoveResult moved;
   try{moved=await Task.Run(()=>archive.Store.MoveHistory(parent,ArchivePointer,DefaultArchiveRoot));}
   catch(UnauthorizedAccessException error){DiagnosticsLog.Write("archive-location",error);throw new IOException("所选位置不可写，历史仍保留在原目录。");}
   catch(IOException error){DiagnosticsLog.Write("archive-location",error);if(error is ArchiveLocationException)throw;throw new IOException("无法迁移历史目录，历史仍保留在原目录。");}
   return new{root=moved.Root,sourceRetained=moved.SourceRetained,cancelled=false};
  }finally{
   archiveMoving=false;
   Send(new{type="archive-location",value=new{root=archive.Store.Root,moving=false}});
  }
 }
}
