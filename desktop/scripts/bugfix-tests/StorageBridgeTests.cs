using System;
using System.IO;
using System.Linq;
using System.Collections;
using System.Collections.Generic;
using System.Reflection;
using System.Runtime.Serialization;
using System.Threading;
using System.Threading.Tasks;
public static class StorageBridgeTests {
 static readonly BindingFlags Hidden=BindingFlags.Instance|BindingFlags.NonPublic;
 static readonly Type WindowType=typeof(WorkbenchWindow);
 static object Call(WorkbenchWindow window,string name,params object[] args){return WindowType.GetMethod(name,Hidden).Invoke(window,args);}
 static void Field(WorkbenchWindow window,string name,object value){WindowType.GetField(name,Hidden).SetValue(window,value);}
 static object Get(object value,string name){return value.GetType().GetProperty(name).GetValue(value,null);}
 static object CleanupJob(){var type=WindowType.GetNestedType("CleanupJob",BindingFlags.NonPublic);var job=Activator.CreateInstance(type,true);type.GetField("DeviceId",Hidden).SetValue(job,"local");return job;}
 static StorageTrashEntry HeldDirectory(string root,string name,string endpoint){var id=Guid.NewGuid().ToString("N");var held=Path.Combine(root,".asterhub-trash",id,name);Directory.CreateDirectory(held);File.WriteAllBytes(Path.Combine(held,"one.txt"),new byte[10]);File.WriteAllBytes(Path.Combine(held,"two.txt"),new byte[10]);return new StorageTrashEntry{Id=id,DeviceId="local",Endpoint=endpoint,Original=Path.Combine(root,name),Held=held,Name=name,State="moved",Bytes=20,Stamp=Directory.GetLastWriteTimeUtc(held),Created=DateTime.UtcNow,Directory=true};}
 static StorageTrashEntry ReadEntry(WorkbenchWindow window,string id){return ((IEnumerable<StorageTrashEntry>)Call(window,"ReadStorageTrash")).Single(x=>x.Id==id);}
 static void VerifyTrash(WorkbenchWindow window,string root,Server server){
  WorkbenchHost.DataRoot=root;Field(window,"storageQueries",new SemaphoreSlim(1,1));Field(window,"storageSnapshots",Activator.CreateInstance(WindowType.GetField("storageSnapshots",Hidden).FieldType,true));
  string endpoint=(string)WindowType.GetMethod("StorageEndpoint",BindingFlags.Static|BindingFlags.NonPublic).Invoke(null,new object[]{server});
  var retry=HeldDirectory(root,"retry",endpoint);var restore=HeldDirectory(root,"restore",endpoint);var neverDelete=Path.Combine(root,"file.txt");
  Call(window,"SaveStorageTrash",new List<StorageTrashEntry>{retry,restore});
  if(ReadEntry(window,retry.Id).RemainingBytes.HasValue)throw new Exception("old recovery size fallback changed");
  var manifest=Path.Combine(root,"Storage","recycle.json");
  using(var shared=new FileStream(manifest,FileMode.Open,FileAccess.Read,FileShare.Read)){
   var writer=Task.Run(()=>Call(window,"SaveStorageTrash",new List<StorageTrashEntry>{retry,restore}));
   if(writer.IsCompleted)writer.GetAwaiter().GetResult();
   Thread.Sleep(120);shared.Dispose();writer.GetAwaiter().GetResult();
  }
  using(var c=new FileConnection(server)){
   c.Connect(CancellationToken.None).GetAwaiter().GetResult();
   foreach(var entry in new[]{retry,restore}){
    var files=c.Enumerate(entry.Held,CancellationToken.None).Select(x=>x.FullPath).ToArray();
    using(var locked=new FileStream(files[1],FileMode.Open,FileAccess.Read,FileShare.Read)){
     Call(window,"ChangeTrash",server,c,new[]{entry.Id},true,CleanupJob());
     var after=ReadEntry(window,entry.Id);
     if(after.State!="moved"||after.Bytes!=20||after.RemainingBytes!=10||File.Exists(files[0])||!File.Exists(files[1]))throw new Exception("partial delete lost original scan size or surviving recovery item");
     var listed=((IEnumerable)((Task<object>)Call(window,"StorageRequest","storage.trash.list",new Dictionary<string,object>{{"deviceId","local"}})).GetAwaiter().GetResult()).Cast<object>().Single(x=>(string)Get(x,"id")==entry.Id);
     if((long)Get(listed,"bytes")!=10)throw new Exception("recycle list must show only remaining bytes");
    }
   }
   // A slow SQLite read must not hold a completed delete in the write queue.
   // Read-only DOS attributes must not make a selected held file undeletable.
   File.SetAttributes(Directory.GetFiles(retry.Held).Single(),FileAttributes.ReadOnly);
   var queryLock=(SemaphoreSlim)WindowType.GetField("storageQueries",Hidden).GetValue(window);
   queryLock.Wait();
   Task delete=null;bool completedWithoutReader=false;
   try{
    delete=Task.Run(()=>Call(window,"ChangeTrash",server,c,new[]{retry.Id},true,CleanupJob()));
    completedWithoutReader=delete.Wait(TimeSpan.FromSeconds(3));
   }finally{queryLock.Release();if(delete!=null)delete.GetAwaiter().GetResult();}
   if(!completedWithoutReader)throw new Exception("permanent deletion waited for an unrelated index query after removing the target");
   Call(window,"ChangeTrash",server,c,new[]{restore.Id},false,CleanupJob());
   if(Directory.Exists(retry.Held)||ReadEntry(window,retry.Id).State!="deleted"||Directory.GetFiles(restore.Original).Length!=1||!ReadEntry(window,restore.Id).Restored||!File.Exists(neverDelete))throw new Exception("retry or restore after partial delete failed or touched a non-target");
   var masks=WindowType.GetMethod("MasksSnapshot",BindingFlags.Static|BindingFlags.NonPublic);var restored=ReadEntry(window,restore.Id);
   if(!(bool)masks.Invoke(null,new object[]{restored,"local",endpoint,restored.Created.AddSeconds(-1)})||(bool)masks.Invoke(null,new object[]{restored,"local",endpoint,restored.Created.AddSeconds(1)}))throw new Exception("old scan must not resurrect partially deleted files after restore; newer scan must remain visible");
  }
  Console.WriteLine("PASS actual recycle bridge preserves original scan size and surviving bytes after a locked-file failure, then retries or restores safely");
 }
 [STAThread] public static int Main(){string fixture=Path.Combine(Path.GetTempPath(),"asterhub-storage-bridge-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(fixture);var lifetime=new CancellationTokenSource();var slots=new SemaphoreSlim(2,2);
 try{Directory.CreateDirectory(Path.Combine(fixture,"models"));File.WriteAllText(Path.Combine(fixture,"file.txt"),"fixture");var window=(WorkbenchWindow)FormatterServices.GetUninitializedObject(typeof(WorkbenchWindow));typeof(WorkbenchWindow).GetField("devices",Hidden).SetValue(window,new DeviceRegistry(fixture));typeof(WorkbenchWindow).GetField("storageGate",Hidden).SetValue(window,new object());typeof(WorkbenchWindow).GetField("fileReadSlots",Hidden).SetValue(window,slots);typeof(WorkbenchWindow).GetField("fileLifetime",Hidden).SetValue(window,lifetime);
 var task=(Task<object>)typeof(WorkbenchWindow).GetMethod("StorageRequest",Hidden).Invoke(window,new object[]{"storage.directories",new Dictionary<string,object>{{"deviceId","local"},{"path",fixture}}});var result=task.GetAwaiter().GetResult();if((string)Get(result,"path")!=fixture||(string)Get(result,"pathStyle")!="windows-local")throw new Exception("wrong local namespace");var roots=((IEnumerable)Get(result,"roots")).Cast<object>().Select(x=>(string)Get(x,"path")).ToArray();var actual=DriveInfo.GetDrives().Where(x=>x.IsReady).Select(x=>x.RootDirectory.FullName).ToArray();if(!roots.SequenceEqual(actual))throw new Exception("drive list does not match ready local drives");var items=((IEnumerable)Get(result,"items")).Cast<object>().ToArray();if(items.Length!=1||(string)Get(items[0],"name")!="models")throw new Exception("directory picker must list only folders");Console.WriteLine("PASS actual storage.directories bridge returns fixture folders and real ready drive roots: "+string.Join(",",roots));VerifyTrash(window,fixture,new Server{IsLocal=true});return 0;
 }catch(Exception ex){Console.WriteLine("FAIL actual storage bridge: "+ex);return 1;}finally{lifetime.Dispose();slots.Dispose();if(Path.GetDirectoryName(fixture)==Path.GetTempPath().TrimEnd('\\'))Directory.Delete(fixture,true);}}
}
