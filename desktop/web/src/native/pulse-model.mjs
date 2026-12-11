const normalize=path=>String(path||'').replaceAll('\\','/').toLowerCase();
const helpers=new Set(['msedgewebview2','chrome_crashpad_handler','crashpad_handler','code helper']);
const stem=name=>String(name||'').replace(/\.exe$/i,'').toLowerCase();
export const measured=value=>typeof value==='number'&&Number.isFinite(value);
export const processName=row=>String(row?.Name||row?.Path||row?.Pid||'—').split(/[\\/]/).at(-1).replace(/\.exe$/i,'');
export const sumComplete=(rows,key)=>rows.length&&rows.every(row=>measured(row[key]))?rows.reduce((sum,row)=>sum+row[key],0):null;
export function groupPrograms(rows=[]){
 const byId=new Map(rows.filter(row=>row.Identity).map(row=>[row.Identity,row]));
 const rootFor=row=>{
  const seen=new Set();let root=row;
  while(root.ParentIdentity&&!seen.has(root.Identity)){
   seen.add(root.Identity);const parent=byId.get(root.ParentIdentity);
   if(!parent?.Path||!root.Path)break;
   if(normalize(parent.Path)!==normalize(root.Path)&&!helpers.has(stem(root.Name)))break;
   root=parent;
  }return root;
 };
 const groups=new Map();
 for(const row of rows){
  if(!row.Identity)continue;
  const root=rootFor(row);
  if(!groups.has(root.Identity))groups.set(root.Identity,{...root,members:[]});
  groups.get(root.Identity).members.push(row);
 }
 return [...groups.values()].map(group=>({...group,Name:group.Name||processName(group),Cpu:sumComplete(group.members,'Cpu'),Threads:sumComplete(group.members,'Threads'),CpuSeconds:sumComplete(group.members,'CpuSeconds'),PrivateBytes:sumComplete(group.members,'PrivateBytes'),ResidentBytes:group.members.length===1?group.ResidentBytes:null}));
}
export function physicalMemory(reading,sample){
 const total=reading?.totalBytes??(measured(sample?.memTotal)?sample.memTotal*1024**3:null);
 if(!measured(total)||total<=0)return {total:null,parts:[]};
 const {standbyBytes,freeBytes,modifiedBytes}=reading||{};
 if([standbyBytes,freeBytes,modifiedBytes].every(n=>measured(n)&&n>=0)&&standbyBytes+freeBytes+modifiedBytes<=total){
  const used=total-standbyBytes-freeBytes-modifiedBytes;
  return {total,used,available:standbyBytes+freeBytes,parts:[['正在使用',used,'memory'],['已修改',modifiedBytes,'warm'],['备用缓存',standbyBytes,'aqua'],['内存空闲',freeBytes,'quiet']]};
 }
 const available=reading?.availableBytes??(measured(sample?.memUsed)?total-sample.memUsed*1024**3:null);
 if(!measured(available)||available<0||available>total)return {total,parts:[]};
 return {total,used:total-available,available,parts:[['已使用',total-available,'memory'],['可用内存',available,'quiet']]};
}
export function bucketTimeline(rows,end,span,value,columns,maxAge){
 const start=end-span, step=span/columns, buckets=Array(columns).fill(null);
 for(const row of rows){
  if(!measured(row.time)||row.time<start||row.time>end)continue;
  const col=Math.min(columns-1,Math.floor((row.time-start)/step));
  const v=value(row);
  if(!buckets[col]||buckets[col].time<=row.time)buckets[col]={time:row.time,value:measured(v)&&v>=0?v:null};
 }
 // Carry a sample only within its normal cadence. A missing reading ends the
 // segment immediately; older values must never bridge a disconnect.
 let last=null;
 return buckets.map((bucket,i)=>{
  if(bucket)last=bucket;
  return last&&start+(i+1)*step-last.time<=maxAge?last.value:null;
 });
}
export function componentPowers(sample,channel){
 if(sample?.error||sample?.gap||sample?.stale)return null;
 if(channel==='system'){
  const p=sample?.power;
  return p?.Present&&p.AcOnline===false&&p.Discharging&&!p.Charging&&measured(p.RateW)&&p.RateW<0?-p.RateW:null;
 }
 if(channel==='battery')return sample?.power?.Present&&measured(sample.power.RateW)?Math.abs(sample.power.RateW):null;
 if(channel==='cpu')return sample?.cpuPackagePowerW??null;
 if(channel==='cpu-cores')return sample?.cpuCorePowerW??null;
 if(channel==='cpu-dram')return sample?.cpuDramPowerW??null;
 return sample?.gpus?.find(g=>String(g.id)===channel)?.power??null;
}

// Integrate adjacent valid readings and clip each segment to the selected range.
export function sampledEnergy(rows,start,end,read){
 let wh=0,coveredMs=0;
 for(let i=1;i<rows.length;i++){
  const a=rows[i-1],b=rows[i],elapsed=b.time-a.time;
  const cadence=Math.max(a.interval??2,b.interval??2)*1000;
  if(!measured(elapsed)||elapsed<=0||elapsed>cadence*1.75||b.gapBefore)continue;
  const left=Math.max(start,a.time),right=Math.min(end,b.time);
  if(right<=left)continue;
  const first=read(a),last=read(b);
  if(!measured(first)||!measured(last)||first<0||last<0)continue;
  const slope=(last-first)/elapsed;
  wh+=(first+slope*((left+right)/2-a.time))*(right-left)/3600000;
  coveredMs+=right-left;
 }
 return {wh:coveredMs?wh:null,coveredMs};
}

// GPU samples and the process table have different cadences. Join only the same
// PID and Windows creation identity; a missing GPU reading stays unavailable.
export function attachGpuMemory(programs,gpuProcesses){
 const byIdentity=new Map();
 for(const row of gpuProcesses||[]){
  if(!/^win:\d+$/.test(row.identity||'')||!Number.isInteger(row.gpu)||!measured(row.memory)||row.memory<0)continue;
  const key=row.pid+':'+row.identity,gpus=byIdentity.get(key)||new Map();
  gpus.set(row.gpu,Math.max(gpus.get(row.gpu)??0,row.memory*1024**3));byIdentity.set(key,gpus);
 }
 if(!byIdentity.size)return programs;
 return programs.map(row=>{
  if(!row.StartTicks||!/^\d{2,}$/.test(row.StartTicks))return row;
  const devices=byIdentity.get(row.Pid+':win:'+row.StartTicks.slice(0,-1));
  return devices?{...row,GpuBytes:[...devices.values()].reduce((a,b)=>a+b,0)}:row;
 });
}
export function compareProcessRows(a,b,sort,desc,collator){
 if(sort==='Name')return (desc?-1:1)*collator.compare(processName(a),processName(b))||a.Pid-b.Pid;
 const av=a[sort],bv=b[sort];
 if(!measured(av)||!measured(bv))return Number(measured(bv))-Number(measured(av))||a.Pid-b.Pid;
 return (desc?bv-av:av-bv)||a.Pid-b.Pid;
}
