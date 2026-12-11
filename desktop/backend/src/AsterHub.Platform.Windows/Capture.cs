using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
public sealed class DeviceReading {
 public Server Device;public Metrics Metrics;public DateTime TimeUtc;public int Interval,IntervalMs;
}
public sealed class DeviceCapture : IDisposable {
 readonly LocalResourceProcesses resourceProcesses=new LocalResourceProcesses(); public IReadOnlyList<ResourceProcess> RecentLocalProcesses(){return resourceProcesses.Recent();} public ProgramSnapshot RecentPrograms(){return resourceProcesses.Programs();}
 sealed class State {public Server Device;public int Version,Interval;public bool Busy;public DateTime Due=DateTime.MinValue,Started;public DeviceReading Latest,Good;public int Failures;}
 readonly object gate=new object();readonly HashSet<string> inflight=new HashSet<string>();readonly Dictionary<string,State> states=new Dictionary<string,State>();readonly Func<Server,Metrics> collect;readonly Action<DeviceReading> received;readonly ArchiveService archive;readonly System.Threading.Timer timer;readonly int parallelism;int interval=5,running;bool stopping;
 public int DeviceCount{get{lock(gate)return states.Count;}}public int ConnectedCount{get{lock(gate)return states.Values.Count(x=>x.Latest!=null&&string.IsNullOrEmpty(x.Latest.Metrics.Error));}}public int FailedCount{get{lock(gate)return states.Values.Count(x=>x.Latest!=null&&!string.IsNullOrEmpty(x.Latest.Metrics.Error));}}public int RunningCount{get{lock(gate)return running;}}
 public DeviceCapture(ArchiveService writer,Action<DeviceReading> callback,Func<Server,Metrics> provider=null,int concurrency=4){archive=writer;received=callback;collect=provider??Remote.Collect;parallelism=Math.Max(1,concurrency);timer=new System.Threading.Timer(Tick,null,250,250);}
 public void Configure(IEnumerable<Server> devices,int seconds){int legacy=Math.Max(2,Math.Min(120,seconds));Configure(devices,seconds,legacy*1000);}
 public void Configure(IEnumerable<Server> devices,int seconds,int localMilliseconds){lock(gate){if(stopping)return;interval=Math.Max(2,Math.Min(120,seconds));var desired=devices.Where(x=>x!=null).GroupBy(ArchiveStore.Key).Select(x=>x.First().Copy()).ToList();var keep=new HashSet<string>(desired.Select(ArchiveStore.Key));foreach(string key in states.Keys.Where(x=>!keep.Contains(x)).ToArray())states.Remove(key);foreach(var device in desired){string key=ArchiveStore.Key(device);int next=DeviceSamplingPolicy.FullIntervalMilliseconds(device.IsLocal,interval,localMilliseconds);State state;if(!states.TryGetValue(key,out state)){state=new State{Device=device,Interval=next};states[key]=state;}else{bool credentialsChanged=state.Device.KeyPath!=device.KeyPath||state.Device.AuthMode!=device.AuthMode||state.Device.ProtectedPassword!=device.ProtectedPassword||state.Device.Password!=device.Password||state.Device.IsLocal!=device.IsLocal;if(credentialsChanged){state.Version++;state.Latest=null;state.Good=null;state.Failures=0;state.Due=DateTime.MinValue;}else if(next!=state.Interval)state.Due=DateTime.UtcNow;state.Device=device;state.Interval=next;}}}Tick(null);}
 public int IntervalSeconds(Server device){lock(gate){State state;return device!=null&&states.TryGetValue(ArchiveStore.Key(device),out state)?(int)Math.Ceiling(state.Interval/1000.0):interval;}}
 public int IntervalMilliseconds(Server device){lock(gate){State state;return device!=null&&states.TryGetValue(ArchiveStore.Key(device),out state)?state.Interval:interval*1000;}}
 public DeviceReading Latest(Server device){if(device==null)return null;lock(gate){State state;return states.TryGetValue(ArchiveStore.Key(device),out state)?state.Latest:null;}}
 public DeviceReading LastSuccessful(Server device){if(device==null)return null;lock(gate){State state;return states.TryGetValue(ArchiveStore.Key(device),out state)?state.Good:null;}}
 public void RequestRefresh(){lock(gate){if(stopping)return;foreach(var state in states.Values)if(!state.Busy)state.Due=DateTime.MinValue;}Tick(null);}
 void Tick(object ignored){var jobs=new List<Tuple<string,State,Server,int,int>>();lock(gate){if(stopping)return;DateTime now=DateTime.UtcNow;foreach(var entry in states.Where(x=>!x.Value.Busy&&!inflight.Contains(x.Key)&&x.Value.Due<=now).OrderBy(x=>x.Value.Due).ToArray()){if(running>=parallelism)break;var state=entry.Value;state.Busy=true;state.Started=now;inflight.Add(entry.Key);running++;jobs.Add(Tuple.Create(entry.Key,state,state.Device.Copy(),state.Version,state.Interval));}}
 foreach(var job in jobs)Task.Run(()=>Collect(job));}
 // After a previously healthy connection misses one sample, try again within
 // a short bounded delay; cold and repeated failures keep the bounded backoff.
 public static double RetryDelaySeconds(int intervalMs,int failures,bool hadGood){
  double interval=intervalMs/1000.0;
  if(hadGood&&failures==1)return Math.Max(.75,Math.Min(2,interval/2));
  return Math.Min(120,Math.Max(5,interval)*Math.Pow(2,Math.Min(5,Math.Max(0,failures-1))));
 }
 void Collect(Tuple<string,State,Server,int,int> job){Metrics metrics;try{metrics=collect(job.Item3)??new Metrics{Error="采集未返回数据"};}catch(Exception e){metrics=new Metrics{Error=e.GetBaseException().Message};}if(archive!=null&&job.Item3.IsLocal&&string.IsNullOrEmpty(metrics.Error))metrics.ResourceProcesses=resourceProcesses.Sample();var reading=new DeviceReading{Device=job.Item3,Metrics=metrics,TimeUtc=DateTime.UtcNow,Interval=(int)Math.Ceiling(job.Item5/1000.0),IntervalMs=job.Item5};
 try{lock(gate){State current;bool same=states.TryGetValue(job.Item1,out current)&&object.ReferenceEquals(current,job.Item2);bool valid=same&&current.Version==job.Item4;if(valid){current.Latest=reading;if(string.IsNullOrEmpty(metrics.Error)){PeripheralMetrics.CalculateRates(metrics.Network,current.Good==null?null:current.Good.Metrics.Network);PeripheralMetrics.CalculateStorageRates(metrics,current.Good==null?null:current.Good.Metrics);current.Good=reading;current.Failures=0;}else current.Failures++;if(archive!=null)archive.Enqueue(reading.Device,reading.Metrics,reading.Interval,reading.TimeUtc);if(received!=null)try{received(reading);}catch{}}if(same){current.Busy=false;var due=current.Failures>0?DateTime.UtcNow.AddSeconds(RetryDelaySeconds(current.Interval,current.Failures,current.Good!=null)):current.Started.AddMilliseconds(current.Interval);current.Due=current.Version==job.Item4?(due>DateTime.UtcNow?due:DateTime.UtcNow):DateTime.MinValue;}}}
 finally{lock(gate){running--;inflight.Remove(job.Item1);Monitor.PulseAll(gate);}}
 }
 public bool Stop(int milliseconds=17000){lock(gate){stopping=true;}timer.Dispose();var until=DateTime.UtcNow.AddMilliseconds(milliseconds);lock(gate){while(running>0){int remaining=(int)(until-DateTime.UtcNow).TotalMilliseconds;if(remaining<=0)return false;Monitor.Wait(gate,remaining);}return true;}}
 public void Dispose(){if(Stop())SshAuthentication.CloseMonitoring();}
}

public sealed class ProgramReading {
 public int Pid,Threads;public bool SameSession,SystemSession;
 public string Identity,ParentIdentity,Name,Path,StartTicks,StartedUtc;
 public double? Cpu,CpuSeconds;
 public long? PrivateBytes,ResidentBytes;
}
public sealed class ProgramSnapshot {
 public string TimeUtc;public int Total,Unavailable;
 public List<ProgramReading> Processes;
}
// Keep one live catalog and the existing bounded archive. The UI never uses a
// current row to fill a historical sample. Toolhelp supplies names even when a
// limited process handle is denied; such rows cannot be grouped or acted upon.
internal sealed class LocalResourceProcesses {
 [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential,CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
 struct Entry {public uint Size,Usage,Pid;public UIntPtr Heap;public uint Module,Threads,Parent;public int Priority;public uint Flags;[System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.ByValTStr,SizeConst=260)]public string Name;}
 [System.Runtime.InteropServices.DllImport("kernel32.dll",SetLastError=true)]static extern IntPtr CreateToolhelp32Snapshot(uint flags,uint pid);
 [System.Runtime.InteropServices.DllImport("kernel32.dll",ExactSpelling=true,CharSet=System.Runtime.InteropServices.CharSet.Unicode,SetLastError=true)]static extern bool Process32FirstW(IntPtr snapshot,ref Entry entry);
 [System.Runtime.InteropServices.DllImport("kernel32.dll",ExactSpelling=true,CharSet=System.Runtime.InteropServices.CharSet.Unicode,SetLastError=true)]static extern bool Process32NextW(IntPtr snapshot,ref Entry entry);
 [System.Runtime.InteropServices.DllImport("kernel32.dll")]static extern bool CloseHandle(IntPtr handle);
 [System.Runtime.InteropServices.DllImport("kernel32.dll",SetLastError=true)]static extern bool ProcessIdToSessionId(uint id,out uint session);
 static readonly uint ownSession=CurrentSession();
 static uint CurrentSession(){using(var self=System.Diagnostics.Process.GetCurrentProcess())return (uint)self.SessionId;}
 readonly System.Diagnostics.Stopwatch clock=System.Diagnostics.Stopwatch.StartNew();
 double last=-10;
 volatile Tuple<double,List<ResourceProcess>,ProgramSnapshot> latest;
 Dictionary<string,long> previous=new Dictionary<string,long>();
 Dictionary<string,string> paths=new Dictionary<string,string>();
 internal IReadOnlyList<ResourceProcess> Recent(){var data=latest;return data!=null&&clock.Elapsed.TotalSeconds-data.Item1<=135?data.Item2:null;}
 internal ProgramSnapshot Programs(){var data=latest;return data!=null&&clock.Elapsed.TotalSeconds-data.Item1<=135?data.Item3:null;}
 internal List<ResourceProcess> Sample(){
  double now=clock.Elapsed.TotalSeconds,elapsed=now-last;if(elapsed<10)return null;
  var time=DateTime.UtcNow;
  var entries=new Dictionary<int,Entry>();
  var table=CreateToolhelp32Snapshot(2,0);
  if(table==new IntPtr(-1))return null;
  try{
   var entry=new Entry{Size=(uint)System.Runtime.InteropServices.Marshal.SizeOf(typeof(Entry))};
   if(!Process32FirstW(table,ref entry))return null;
   do{if(entry.Pid!=0)entries[(int)entry.Pid]=entry;}while(Process32NextW(table,ref entry));
   if(System.Runtime.InteropServices.Marshal.GetLastWin32Error()!=18)return null;
  }finally{CloseHandle(table);}
  var next=new Dictionary<string,long>();var cached=new Dictionary<string,string>();
  var creation=new Dictionary<int,long>();
  var rows=new List<ProgramReading>(entries.Count);
  var buffer=new System.Text.StringBuilder(512);
  foreach(var pair in entries){
   var e=pair.Value;var row=new ProgramReading{Pid=pair.Key,Name=e.Name,Threads=(int)e.Threads};rows.Add(row);uint session;if(ProcessIdToSessionId(e.Pid,out session)){row.SameSession=session==ownSession;row.SystemSession=session==0;}
   using(var handle=ProcessMetadata.OpenRead(row.Pid)){
    long started,total,old;if(!ProcessMetadata.TryReadTimes(handle,out started,out total))continue;
    var date=DateTime.FromFileTimeUtc(started);
    row.Identity=row.Pid+":"+date.Ticks;
    row.StartTicks=started.ToString(System.Globalization.CultureInfo.InvariantCulture);
    row.StartedUtc=date.ToString("o");
    row.CpuSeconds=(double)total/TimeSpan.TicksPerSecond;
    row.Cpu=elapsed<=130&&previous.TryGetValue(row.Identity,out old)&&total>=old?(double?)Math.Min(100,(total-old)*100/TimeSpan.TicksPerSecond/elapsed/Math.Max(1,Environment.ProcessorCount)):null;
    next[row.Identity]=total;creation[row.Pid]=started;
    ProcessMetadata.ReadMemory(handle,out row.ResidentBytes,out row.PrivateBytes);
    string path;if(!paths.TryGetValue(row.Identity,out path))path=ProcessMetadata.ReadImage(handle,buffer);
    row.Path=path;cached[row.Identity]=path;
   }
  }
  var byPid=rows.ToDictionary(p=>p.Pid);
  foreach(var row in rows){
   long child,parent;int parentPid=(int)entries[row.Pid].Parent;
   if(parentPid!=row.Pid&&creation.TryGetValue(row.Pid,out child)&&creation.TryGetValue(parentPid,out parent)&&parent<child)
    row.ParentIdentity=byPid[parentPid].Identity;
  }
  previous=next;paths=cached;last=now;
  var ranked=rows.Where(p=>p.Identity!=null&&p.ResidentBytes.HasValue).OrderByDescending(p=>p.ResidentBytes.Value).Take(32)
   .Concat(rows.Where(p=>p.Identity!=null&&p.Cpu.HasValue).OrderByDescending(p=>p.Cpu.Value).Take(32))
   .GroupBy(p=>p.Identity).Select(g=>g.First())
   .Select(p=>new ResourceProcess{Pid=p.Pid,Name=System.IO.Path.GetFileNameWithoutExtension(p.Name),Identity=p.Identity,Path=p.Path,Cpu=p.Cpu,ResidentBytes=p.ResidentBytes}).ToList();
  latest=Tuple.Create(now,ranked,new ProgramSnapshot{TimeUtc=time.ToString("o"),Total=rows.Count,Unavailable=rows.Count-creation.Count,Processes=rows});
  return ranked;
 }
}
