using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Linq;
using System.Management;
using System.Threading.Tasks;

internal static class BatteryTelemetry {
 [StructLayout(LayoutKind.Sequential)]struct State {public byte Ac,Battery,Charging,Discharging,S1,S2,S3,Tag;public uint Maximum,Remaining;public int Rate;public uint Seconds,Alert1,Alert2;}
 [StructLayout(LayoutKind.Sequential)]struct PowerStatus {public byte Ac,Flag,Percent,Saver;public uint Runtime,FullRuntime;}
 [DllImport("powrprof.dll")]static extern uint CallNtPowerInformation(int level,IntPtr input,uint inputLength,out State state,uint length);
 [DllImport("kernel32.dll")]static extern bool GetSystemPowerStatus(out PowerStatus status);
 internal static BatteryReading Read(){
  PowerStatus status;bool known=GetSystemPowerStatus(out status);
  State data;
  if(CallNtPowerInformation(5,IntPtr.Zero,0,out data,(uint)Marshal.SizeOf(typeof(State)))!=0){
   if(!known||status.Flag==255)return null;
   return new BatteryReading{Present=(status.Flag&128)==0,AcOnline=status.Ac==1,Charging=(status.Flag&8)!=0,Percent=status.Percent<=100?(double?)status.Percent:null};
  }
  var reading=new BatteryReading{Present=data.Battery!=0,AcOnline=data.Ac!=0};
  if(!reading.Present)return reading;
  reading.Charging=data.Charging!=0;reading.Discharging=data.Discharging!=0;
  if(known&&status.Percent<=100)reading.Percent=status.Percent;
  if(data.Remaining!=uint.MaxValue&&data.Remaining<=1000000)reading.RemainingWh=data.Remaining/1000.0;
  if(data.Seconds!=uint.MaxValue&&data.Seconds>0&&data.Seconds<604800&&reading.Discharging)reading.RemainingSeconds=(int)data.Seconds;
  if(Math.Abs((long)data.Rate)<=1000000&&(data.Rate>0&&reading.Charging||data.Rate<0&&reading.Discharging))reading.RateW=data.Rate/1000.0;
  if(data.Maximum>0&&data.Maximum<=1000000)reading.DesignWh=data.Maximum/1000.0;
  ApplyFirmwareData(reading);
  return reading;
 }
 static readonly object gate=new object();
 static DateTime next,validUntil;
 static bool pending;
 static double? health;
 static int? cycles;
 static void ApplyFirmwareData(BatteryReading reading){
  lock(gate){
   var now=DateTime.UtcNow;
   if(now<validUntil){reading.HealthPercent=health;reading.Cycles=cycles;}
   if(pending||now<next)return;
   pending=true;Task.Run((Action)ReadFirmwareData);
  }
 }
 static Dictionary<string,uint> Values(string type,string field){
  var values=new Dictionary<string,uint>(StringComparer.OrdinalIgnoreCase);
  try{using(var query=new ManagementObjectSearcher(@"root\WMI","SELECT InstanceName,Active,"+field+" FROM "+type)){
   query.Options.Timeout=TimeSpan.FromSeconds(1);
   using(var rows=query.Get())foreach(ManagementObject row in rows)using(row){
    var key=Convert.ToString(row["InstanceName"]);
    if(!string.IsNullOrEmpty(key)&&row[field]!=null&&row["Active"] is bool&&(bool)row["Active"])values[key]=Convert.ToUInt32(row[field]);
   }
  }}catch(ManagementException){}catch(UnauthorizedAccessException){}catch(COMException){}
  return values;
 }
 static void ReadFirmwareData(){
  double? ratio=null;int? count=null;
  try{
   var design=Values("BatteryStaticData","DesignedCapacity");
   var full=Values("BatteryFullChargedCapacity","FullChargedCapacity");
   if(design.Count!=0&&design.Count==full.Count&&design.All(row=>row.Value>0&&row.Value<=1000000&&full.ContainsKey(row.Key)&&full[row.Key]>0&&full[row.Key]<=1000000))
    ratio=Math.Min(100,100*full.Values.Sum(v=>(double)v)/design.Values.Sum(v=>(double)v));
   var cycle=Values("BatteryCycleCount","CycleCount");
   if(design.Count==1&&cycle.Count==1&&cycle.ContainsKey(design.Keys.First())&&cycle.Values.First()<100000)count=(int)cycle.Values.First();
  }finally{
   lock(gate){health=ratio;cycles=count;next=DateTime.UtcNow.AddMinutes(3);validUntil=next.AddMinutes(1);pending=false;}
  }
 }
}
