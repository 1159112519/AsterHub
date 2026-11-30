using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

public sealed class ArchiveLocationException : IOException {
 public ArchiveLocationException(string message) : base(message) {}
}

public sealed class ArchiveMoveResult {
 public string Root { get; internal set; }
 public bool SourceRetained { get; internal set; }
}

public partial class ArchiveStore {
 static readonly Regex ArchiveDeviceFolder=new Regex(@"\A[0-9a-f]{32}\z",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
 static readonly Regex ArchiveLogName=new Regex(@"\A[0-9]{8}-[0-9]{2}-[0-9]{3,}\.aqlog\z",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
 readonly ReaderWriterLockSlim archiveLocation=new ReaderWriterLockSlim();
 readonly object archiveMoveGate=new object();
 static readonly StringComparer ArchivePaths=StringComparer.OrdinalIgnoreCase;

 public static string ReadLocation(string pointer,string defaultRoot){
  if(!File.Exists(pointer))return defaultRoot;
  if(new FileInfo(pointer).Length>131072)throw new InvalidDataException("历史目录配置无效。");
  var path=File.ReadAllText(pointer).Trim();
  if(!LocalHistoryPath(path)||path.Length>32767)throw new InvalidDataException("历史目录配置无效。");
  return Path.GetFullPath(path);
 }
 static bool LocalHistoryPath(string path){return path!=null&&path.Length>=3&&char.IsLetter(path[0])&&path[1]==':'&&path[2]==Path.DirectorySeparatorChar;}
 static void CheckDirectoryChain(string path){
  for(var folder=new DirectoryInfo(path);folder!=null;folder=folder.Parent){
   if(!folder.Exists)throw new DirectoryNotFoundException();
   if((folder.Attributes&FileAttributes.ReparsePoint)!=0)throw new ArchiveLocationException("历史目录不能包含链接或联接。");
  }
 }
 static bool ContainsArchivePath(string parent,string child){
  return ArchivePaths.Equals(parent,child)||child.StartsWith(parent.TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase);
 }
 static string ArchiveDestination(string parent,string source,string defaultRoot){
  if(!LocalHistoryPath(parent))throw new ArchiveLocationException("请选择本机固定磁盘上的文件夹。");
  parent=Path.GetFullPath(parent);
  if(new DriveInfo(Path.GetPathRoot(parent)).DriveType!=DriveType.Fixed)throw new ArchiveLocationException("请选择本机固定磁盘上的文件夹。");
  CheckDirectoryChain(parent);
  string dest=ArchivePaths.Equals(parent.TrimEnd('\\'),Path.GetDirectoryName(defaultRoot))?defaultRoot:Path.Combine(parent,"AsterHub History");
  if(ContainsArchivePath(source,dest)||ContainsArchivePath(dest,source))throw new ArchiveLocationException("请选择当前历史目录之外的位置。");
  if(File.Exists(dest)||Directory.Exists(dest))throw new ArchiveLocationException("目标位置已有历史目录，请选择其他位置。");
  return dest;
 }
 sealed class ArchiveFileStamp {
  readonly long length,write,created;
  internal ArchiveFileStamp(FileInfo file){length=file.Length;write=file.LastWriteTimeUtc.Ticks;created=file.CreationTimeUtc.Ticks;}
  internal bool Matches(FileInfo file){return file.Exists&&(file.Attributes&FileAttributes.ReparsePoint)==0&&file.Length==length&&file.LastWriteTimeUtc.Ticks==write&&file.CreationTimeUtc.Ticks==created;}
 }
 static Dictionary<string,ArchiveFileStamp> HistoryFiles(string path){
  var files=new Dictionary<string,ArchiveFileStamp>(ArchivePaths);
  if(!Directory.Exists(path))return files;
  CheckDirectoryChain(path);
  foreach(var folder in new DirectoryInfo(path).EnumerateDirectories().Where(d=>ArchiveDeviceFolder.IsMatch(d.Name))){
   if((folder.Attributes&FileAttributes.ReparsePoint)!=0)throw new ArchiveLocationException("历史目录不能包含链接或联接。");
   foreach(var file in folder.EnumerateFiles().Where(f=>ArchivePaths.Equals(f.Name,"device.json")||ArchiveLogName.IsMatch(f.Name))){
    if((file.Attributes&FileAttributes.ReparsePoint)!=0)throw new ArchiveLocationException("历史目录不能包含链接或联接。");
    files.Add(Path.Combine(folder.Name,file.Name),new ArchiveFileStamp(file));
   }
  }
  return files;
 }
 static bool CopyArchiveFile(string source,string target,ArchiveFileStamp stamp){
  var file=new FileInfo(source);if(!stamp.Matches(file))return false;
  Directory.CreateDirectory(Path.GetDirectoryName(target));
  try{
   using(var input=new FileStream(source,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete,65536,FileOptions.SequentialScan))
   using(var output=new FileStream(target,FileMode.Create,FileAccess.ReadWrite,FileShare.None,65536))
   using(var hash=SHA256.Create()){
    input.CopyTo(output,65536);
    output.Flush(true);input.Position=0;output.Position=0;
    var matches=hash.ComputeHash(input).SequenceEqual(hash.ComputeHash(output));
    file.Refresh();if(!stamp.Matches(file))return false;
    if(!matches)throw new ArchiveLocationException("历史文件校验失败。");
    return true;
   }
  }catch(FileNotFoundException){return false;}
 }
 static void SaveLocation(string pointer,string value){
  string next=pointer+"."+Guid.NewGuid().ToString("N")+".tmp";
  try{
   using(var stream=new FileStream(next,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
    byte[] bytes=new UTF8Encoding(false).GetBytes(value);stream.Write(bytes,0,bytes.Length);stream.Flush(true);
   }
   if(File.Exists(pointer))File.Replace(next,pointer,null);else File.Move(next,pointer);
  }finally{TryDeleteArchiveFile(next);}
 }
 static bool TryDeleteArchiveFile(string path){try{File.Delete(path);return true;}catch(IOException){return false;}catch(UnauthorizedAccessException){return false;}}
 static bool TryDeleteEmptyArchiveFolder(string path){try{if(Directory.Exists(path))Directory.Delete(path,false);return true;}catch(IOException){return false;}catch(UnauthorizedAccessException){return false;}}
 static void DiscardArchiveCopy(string path,IEnumerable<string> written){
  foreach(var name in written)TryDeleteArchiveFile(Path.Combine(path,name));
  foreach(var dir in written.Select(Path.GetDirectoryName).Distinct(ArchivePaths))TryDeleteEmptyArchiveFolder(Path.Combine(path,dir));
  TryDeleteEmptyArchiveFolder(path);
 }
 public ArchiveMoveResult MoveHistory(string parent,string pointer,string defaultRoot){
  lock(archiveMoveGate){
   string source=Root,dest=ArchiveDestination(parent,source,defaultRoot);
   if(File.Exists(pointer)&&!Directory.Exists(source))throw new ArchiveLocationException("当前历史目录不可用。");
   string stage=Path.Combine(Path.GetDirectoryName(dest),".ah-"+Guid.NewGuid().ToString("N").Substring(0,12));
   bool stagedDirectory=false,promoted=false,switched=false;
   var written=new HashSet<string>(ArchivePaths);
   var staged=new Dictionary<string,ArchiveFileStamp>(ArchivePaths);
   Dictionary<string,ArchiveFileStamp> confirmed=null;
   try{
    Directory.CreateDirectory(stage);stagedDirectory=true;
    // Copy past hours in the background. The recorder can still append during this pass.
    foreach(var entry in HistoryFiles(source)){
     written.Add(entry.Key);
     if(CopyArchiveFile(Path.Combine(source,entry.Key),Path.Combine(stage,entry.Key),entry.Value))staged.Add(entry.Key,entry.Value);
    }
    // Briefly hold append/retention while reconciling the active and expired segments.
    lock(gate){
     confirmed=HistoryFiles(source);
     foreach(var name in written.Where(n=>!confirmed.ContainsKey(n))){
      if(!TryDeleteArchiveFile(Path.Combine(stage,name)))throw new ArchiveLocationException("无法移除已过期的迁移副本。");
     }
     foreach(var entry in confirmed){
      var original=Path.Combine(source,entry.Key);ArchiveFileStamp stamp;
      if(staged.TryGetValue(entry.Key,out stamp)&&stamp.Matches(new FileInfo(original)))continue;
      written.Add(entry.Key);
      if(!CopyArchiveFile(original,Path.Combine(stage,entry.Key),entry.Value))throw new ArchiveLocationException("迁移时历史文件发生变化，请重试。");
     }
     archiveLocation.EnterWriteLock();
     try{
      Directory.Move(stage,dest);promoted=true;
      SaveLocation(pointer,dest);
      Root=dest;switched=true;
      lock(indexGate)index.Clear();
     }finally{archiveLocation.ExitWriteLock();}
    }
   }finally{if(stagedDirectory&&!switched)DiscardArchiveCopy(promoted?dest:stage,written);}
   // The new archive is already usable. Only remove the originals that were verified and did not change.
   bool retained=false;
   foreach(var entry in confirmed){
    var file=Path.Combine(source,entry.Key);
    try{
     CheckDirectoryChain(Path.GetDirectoryName(file));
     var info=new FileInfo(file);if(info.Exists&&(!entry.Value.Matches(info)||!TryDeleteArchiveFile(file)))retained=true;
    }catch(IOException){retained=true;}catch(UnauthorizedAccessException){retained=true;}
   }
   foreach(var dir in confirmed.Keys.Select(Path.GetDirectoryName).Distinct(ArchivePaths))TryDeleteEmptyArchiveFolder(Path.Combine(source,dir));
   // Remove only empty source directories, leaving any unrelated files in place.
   TryDeleteEmptyArchiveFolder(source);
   return new ArchiveMoveResult{Root=dest,SourceRetained=retained};
  }
 }
}
