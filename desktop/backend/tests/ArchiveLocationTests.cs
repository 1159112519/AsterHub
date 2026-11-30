using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

internal static class ArchiveLocationTests {
 static void Check(bool ok,string label){if(!ok)throw new Exception(label);Console.WriteLine("PASS "+label);}
 static int Main(string[] args){try{Run(args);return 0;}catch(Exception ex){Console.Error.WriteLine(ex.GetType().FullName+": "+ex.Message);Console.Error.WriteLine(ex.StackTrace);return 1;}}
 static void Run(string[] args){
  string fixture=Path.Combine(Path.GetFullPath(args[0]),"m-"+Guid.NewGuid().ToString("N").Substring(0,8));
  string original=Path.Combine(fixture,"History"),target=Path.Combine(fixture,"目标 folder"),bad=Path.Combine(fixture,"bad"),pointer=Path.Combine(fixture,"history-directory.txt");
  Directory.CreateDirectory(original);Directory.CreateDirectory(target);Directory.CreateDirectory(bad);
  var store=new ArchiveStore(ArchiveStore.ReadLocation(pointer,original));var server=new Server{Host="history.fixture",User="qa",Port=22};
  var second=new Server{Host="second.fixture",User="qa",Port=22};var now=DateTime.UtcNow;
  var unrelated=Path.Combine(fixture,"unrelated.txt");File.WriteAllText(unrelated,"keep");
  store.Append(server,ArchiveRecord.From(new Metrics{Cpu="44%"},now,2));
  store.Append(second,ArchiveRecord.From(new Metrics{Cpu="66%"},now,2));
  var old=store.Query(server,now.AddMinutes(-1),now.AddMinutes(1),CancellationToken.None).Points.Single();
  Directory.CreateDirectory(Path.Combine(bad,"AsterHub History"));
  try{store.MoveHistory(bad,pointer,original);throw new Exception("destination reuse");}catch(ArchiveLocationException){}
  var nested=Path.Combine(original,"child");Directory.CreateDirectory(nested);
  try{store.MoveHistory(nested,pointer,original);throw new Exception("nested destination");}catch(ArchiveLocationException){}
  Directory.Delete(nested);
  try{store.MoveHistory(target,Path.Combine(fixture,"missing","pointer"),original);throw new Exception("missing pointer parent");}catch(DirectoryNotFoundException){}
  Check(store.Root==original&&File.Exists(old.File)&&!Directory.EnumerateFileSystemEntries(target).Any(),"failed migration keeps source and rolls back copy");
  var writing=Task.Run(()=>{for(int i=1;i<=30;i++){store.Append(server,ArchiveRecord.From(new Metrics{Cpu="45%"},now.AddMilliseconds(i),2));Thread.Sleep(2);}});
  var moved=store.MoveHistory(target,pointer,original);writing.GetAwaiter().GetResult();
  Check(!moved.SourceRetained&&!Directory.Exists(original)&&File.Exists(unrelated),"source archive moved without touching sibling data");
  Check(store.Read(old).Cpu=="44%"&&store.Query(server,now.AddMinutes(-1),now.AddMinutes(1),CancellationToken.None).Points.Count==31,"reading old selections and writes during migration");
  var restart=new ArchiveStore(ArchiveStore.ReadLocation(pointer,original));
  Check(restart.Root==moved.Root&&restart.Query(second,now.AddMinutes(-1),now.AddMinutes(1),CancellationToken.None).Points.Count==1,"restart reads the new location and second device");
  var back=restart.MoveHistory(fixture,pointer,original);
  Check(back.Root==original&&ArchiveStore.ReadLocation(pointer,original)==original,"can move back to the original location");
 }
}
