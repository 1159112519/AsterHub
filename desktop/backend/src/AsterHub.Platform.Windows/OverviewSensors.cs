using System;
using System.Diagnostics;
using System.Management;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

// Keep slow optional counters off the main sampler; do not keep stale readings forever.
internal static class OverviewSensors {
 static readonly object Gate=new object();
 static DateTime powerDue, powerAt, thermalDue, thermalAt;
 static double? zone;
 static double?[] watts;
 static bool powerPending, thermalPending;
 internal static void Apply(Metrics m){
  lock(Gate){
   DateTime now=DateTime.UtcNow;
   if(watts!=null&&now-powerAt<=TimeSpan.FromSeconds(19)){
    m.CpuPackagePowerW=watts[0];m.CpuCorePowerW=watts[1];m.CpuDramPowerW=watts[2];
   }
   if(now-thermalAt<=TimeSpan.FromSeconds(45))m.CpuAcpiZoneTemperatureC=zone;
   if(!powerPending&&now>=powerDue){powerPending=true;Task.Run((Action)RefreshPower);}
   if(!thermalPending&&now>=thermalDue){thermalPending=true;Task.Run((Action)RefreshThermal);}
  }
 }
 static void RefreshPower(){
  double?[] result=null;
  try{
   try{result=ReadPowerDomains();}catch(System.ComponentModel.Win32Exception){}catch(InvalidOperationException){}catch(UnauthorizedAccessException){}catch(System.Security.SecurityException){}
   if(result==null||!result[0].HasValue){
    try{var fallback=PackagePower();if(fallback.HasValue){if(result==null)result=new double?[3];result[0]=fallback;}}
    catch(System.ComponentModel.Win32Exception){}catch(InvalidOperationException){}catch(UnauthorizedAccessException){}catch(System.Security.SecurityException){}
   }
  }finally{
   lock(Gate){watts=result;powerAt=DateTime.UtcNow;powerDue=powerAt.AddSeconds(result!=null&&result.Any(w=>w.HasValue)?5:60);powerPending=false;}
  }
 }
 static void RefreshThermal(){
  double? value=null;
  try{value=FirmwareThermalZone();}
  catch(ManagementException){}catch(UnauthorizedAccessException){}catch(COMException){}
  finally{lock(Gate){zone=value;thermalAt=DateTime.UtcNow;thermalDue=thermalAt.AddSeconds(value.HasValue?15:60);thermalPending=false;}}
 }
 [StructLayout(LayoutKind.Sequential)]struct CounterItem{public IntPtr Name;public uint Status;public double Value;}
 [DllImport("pdh.dll",CharSet=CharSet.Unicode)]static extern uint PdhOpenQuery(string file,IntPtr user,out IntPtr query);
 [DllImport("pdh.dll",CharSet=CharSet.Unicode)]static extern uint PdhAddEnglishCounter(IntPtr query,string path,IntPtr user,out IntPtr counter);
 [DllImport("pdh.dll")]static extern uint PdhCollectQueryData(IntPtr query);
 [DllImport("pdh.dll",CharSet=CharSet.Unicode)]static extern uint PdhGetFormattedCounterArray(IntPtr counter,uint format,ref uint size,out uint count,IntPtr buffer);
 [DllImport("pdh.dll")]static extern uint PdhCloseQuery(IntPtr query);
 static readonly Regex Domain=new Regex(@"^RAPL_Package(\d+)_(PKG|PP0|DRAM)$",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);
 static bool Usable(double milliwatts){return milliwatts>0&&milliwatts<=1000000;}
 static double?[] ReadPowerDomains(){
  IntPtr query,counter;
  if(PdhOpenQuery(null,IntPtr.Zero,out query)!=0)return null;
  try{
   if(PdhAddEnglishCounter(query,@"\Energy Meter(*)\Power",IntPtr.Zero,out counter)!=0||PdhCollectQueryData(query)!=0)return null;
   Thread.Sleep(350);
   if(PdhCollectQueryData(query)!=0)return null;
   uint size=0,count;
   const uint formattedDoubleNoCap=0x8200;
   if(PdhGetFormattedCounterArray(counter,formattedDoubleNoCap,ref size,out count,IntPtr.Zero)!=0x800007D2||size==0||size>1024*1024)return null;
   IntPtr buffer=Marshal.AllocHGlobal((int)size);
   try{
    if(PdhGetFormattedCounterArray(counter,formattedDoubleNoCap,ref size,out count,buffer)!=0)return null;
    var packages=new Dictionary<string,double?[]>();
    int stride=Marshal.SizeOf(typeof(CounterItem));
    if(count>size/stride)return null;
    for(int i=0;i<count;i++){
     var item=(CounterItem)Marshal.PtrToStructure(IntPtr.Add(buffer,i*stride),typeof(CounterItem));
     var match=Domain.Match(Marshal.PtrToStringUni(item.Name)??"");
     if(!match.Success)continue;
     double?[] values;
     if(!packages.TryGetValue(match.Groups[1].Value,out values))packages[match.Groups[1].Value]=values=new double?[3];
     int slot=match.Groups[2].Value.Equals("PKG",StringComparison.OrdinalIgnoreCase)?0:match.Groups[2].Value.Equals("PP0",StringComparison.OrdinalIgnoreCase)?1:2;
     if(item.Status<=1&&Usable(item.Value))values[slot]=item.Value/1000.0;
    }
    var result=new double?[3];
    // Do not present a partial socket sum. PP0 is already included in PKG.
    for(int slot=0;slot<result.Length;slot++){
     int domain=slot;
     if(packages.Count>0&&packages.Values.All(v=>v[domain].HasValue))result[slot]=packages.Values.Sum(v=>v[domain].Value);
    }
    return result;
   }finally{Marshal.FreeHGlobal(buffer);}
  }finally{PdhCloseQuery(query);}
 }
 static double? PackagePower(){
  var group=new PerformanceCounterCategory("Energy Meter");
  var pkgs=new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase);
  var counters=new System.Collections.Generic.List<PerformanceCounter>();
  try{
   foreach(string instance in group.GetInstanceNames()){
    // Package includes its cores and iGPU; never add its subdomains twice.
    if(!Regex.IsMatch(instance,@"^RAPL_Package\d+_PKG$",RegexOptions.IgnoreCase)||!pkgs.Add(instance))continue;
    var counter=new PerformanceCounter(group.CategoryName,"Power",instance,true);counters.Add(counter);counter.NextValue();
   }
   if(counters.Count==0)return null;
   System.Threading.Thread.Sleep(300); // Some counters return zero until a second reading is taken.
   double total=0;
   foreach(var counter in counters){
    double mw=counter.NextValue();if(double.IsNaN(mw)||double.IsInfinity(mw)||mw<=0||mw>1000000)return null;
    total+=mw/1000.0;
   }
   return total;
  }finally{foreach(var counter in counters)counter.Dispose();}
 }
 static double? FirmwareThermalZone(){
  double? hottest=null;
  using(var search=new ManagementObjectSearcher(@"root\WMI","SELECT CurrentTemperature FROM MSAcpi_ThermalZoneTemperature")){
   search.Options.Timeout=TimeSpan.FromSeconds(2);
   using(var rows=search.Get())foreach(ManagementObject row in rows)using(row){
    object value=row["CurrentTemperature"];if(value==null)continue;
    double c=Convert.ToDouble(value)/10.0-273.15;
    if(c>=0&&c<=125&&(!hottest.HasValue||c>hottest.Value))hottest=c;
   }
  }
  return hottest;
 }
}
