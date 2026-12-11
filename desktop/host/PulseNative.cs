using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;

internal static class PulseNative {
 [StructLayout(LayoutKind.Sequential)]struct PageFile {public uint Size,Reserved;public UIntPtr Total,Used,Peak;}
 delegate bool PageFileCallback(IntPtr data,ref PageFile info,IntPtr filename);
 [DllImport("psapi.dll",EntryPoint="EnumPageFilesW",ExactSpelling=true)]static extern bool EnumPageFiles(PageFileCallback callback,IntPtr context);
 internal static object ReadMemory(){
  var reading=MemoryMaintenance.Read();long total=0,used=0;
  bool ok=EnumPageFiles(delegate(IntPtr context,ref PageFile info,IntPtr name){
   total+=(long)info.Total.ToUInt64()*Environment.SystemPageSize;
   used+=(long)info.Used.ToUInt64()*Environment.SystemPageSize;return true;
  },IntPtr.Zero);
  return new{reading,pagefileBytes=ok?(long?)total:null,pagefileUsedBytes=ok&&used<=total?(long?)used:null};
 }
 static readonly Dictionary<string,string> iconCache=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode)]static extern uint GetDriveType(string root);
 internal static object Icons(ProgramSnapshot sample,object input){
  var results=new Dictionary<string,string>();
  var ids=input as IList;if(sample==null||ids==null||ids.Count>64)return results;
  var byId=sample.Processes.Where(row=>row.Identity!=null).ToDictionary(row=>row.Identity);
  foreach(var item in ids){
   var id=item as string;ProgramReading row;
   if(id==null||!byId.TryGetValue(id,out row)||string.IsNullOrEmpty(row.Path)||row.Path.Length<4||row.Path[1]!=':'||row.Path[2]!='\\'||GetDriveType(row.Path.Substring(0,3))!=3)continue;
   string icon;lock(iconCache){
    if(!iconCache.TryGetValue(row.Path,out icon)){
     icon=null;try{using(var source=Icon.ExtractAssociatedIcon(row.Path))if(source!=null)using(var original=source.ToBitmap())using(var bitmap=new Bitmap(original,24,24))using(var stream=new MemoryStream()){
      bitmap.Save(stream,ImageFormat.Png);icon="data:image/png;base64,"+Convert.ToBase64String(stream.ToArray());
     }}catch(ArgumentException){}catch(IOException){}catch(UnauthorizedAccessException){}catch(System.ComponentModel.Win32Exception){}catch(ExternalException){}
     if(iconCache.Count>=512)iconCache.Clear();iconCache[row.Path]=icon;
    }
   }
   if(icon!=null)results[id]=icon;
  }
  return results;
 }
}
