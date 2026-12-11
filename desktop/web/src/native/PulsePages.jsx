import React,{useEffect,useMemo,useState} from 'react';
import {Activity,BatteryCharging,HardDrive,MemoryStick,Network,Thermometer,Zap} from 'lucide-react';
import {NumberValue} from '../components';
import {ThemedSelect} from '../themed-select';
import {t,useLocale} from '../i18n/index.js';
import {bytes} from './telemetry';
import {storageRate} from './storage-rates.js';
import {usePulseResource,pulseMemoryPoints} from './pulse-resources';
import {componentPowers,measured,physicalMemory,sampledEnergy} from './pulse-model.mjs';
import {DASH,DotTrend,Panel,Ring,Stat,TimeTabs,Track,percent,share,watts} from './PulseParts';
import './pulse.css';

const empty=[];
const size=n=>measured(n)?bytes(n):DASH;
const temperature=n=>measured(n)?n.toFixed(0)+' °C':DASH;
const memoryPercent=row=>row.error?null:row.memory;
export function PulseMemory({sample,samples,deviceId}){
 useLocale();const [minutes,setMinutes]=useState(1);
 const local=deviceId==='local',[live]=usePulseResource('memory',local);
 const reading=local&&!live.error?live.data?.reading:null,mem=physicalMemory(reading,sample);
 const pagefile=local&&!live.error?live.data:null,capacity=share(mem.used,mem.total),commit=share(reading?.commitUsedBytes,reading?.commitLimitBytes);
 const parts=mem.parts.map(([,amount,tone])=>[tone,share(amount,mem.total)]);
 const memoryPoints=local?pulseMemoryPoints():empty;
 const end=Math.max(samples.at(-1)?.time??sample.time??0,memoryPoints.at(-1)?.time??0);
 const detail=useMemo(()=>memoryPoints.map(({time,reading})=>({time,parts:physicalMemory(reading).parts,fallback:physicalMemory(reading).parts.length!==4})),[memoryPoints]);
 const layers=useMemo(()=>['memory','warm','aqua'].map(tone=>({tone,rows:detail,maxAge:5200,read:row=>row.fallback?null:share(row.parts.find(p=>p[2]===tone)?.[1],row.parts.reduce((a,p)=>a+p[1],0))*100})),[detail]);
 const activeMemory=mem.used;
 const graphSamples=useMemo(()=>{
  const first=detail.find(row=>!row.fallback);return first?samples.filter(row=>row.time<first.time):samples;
 },[samples,detail]);
 return <div className="pulse-page pulse-memory">
  <Panel title="内存使用" icon={MemoryStick} tone="memory" action={<TimeTabs minutes={minutes} onChange={setMinutes}/>}>
   <div className="pulse-hero-stats"><div className="pulse-primary"><span>{t('正在使用')} / {size(mem.total)}</span><div aria-label={t('正在使用')}>{measured(activeMemory)?<NumberValue value={activeMemory/1024**3} decimals={1} suffix=" GiB"/>:DASH}</div></div>
    {mem.parts.filter(([, ,tone])=>tone!=='memory').map(([label,value,tone])=><Stat key={tone} label={label} value={size(value)}/>)}
   </div>
   <Track parts={parts}/>
   <div className="pulse-memory-legend">{mem.parts.map(([label,,tone])=><span key={tone}><i className="pulse-mark" data-tone={tone}/>{t(label)}</span>)}</div>
   <DotTrend rows={graphSamples} layers={layers} end={end} minutes={minutes} metric={memoryPercent} maxAge={Math.max(2500,(samples.at(-1)?.interval??2)*1750)} label="内存使用趋势" tone="memory"/>
  </Panel>
  <div className="pulse-columns pulse-memory-cards">
   <Panel title="内存构成" icon={MemoryStick} tone="memory">
    <div className="pulse-memory-layout"><Ring segments={parts} value={percent(capacity==null?null:capacity*100)} label="使用率"/>
     <dl className="pulse-facts">{mem.parts.map(([label,n,tone])=><div key={label}><dt><i className="pulse-mark" data-tone={tone}/>{t(label)}</dt><dd>{size(n)}</dd></div>)}</dl>
    </div>
   </Panel>
   <Panel title="提交压力" icon={Activity} tone="aqua">
    <div className="pulse-memory-layout"><Ring segments={[[commit!=null&&commit>=.85?'warm':'aqua',commit]]} value={percent(commit==null?null:commit*100)} label="提交占用"/>
     <dl className="pulse-facts">{[['已提交',reading?.commitUsedBytes],['提交上限',reading?.commitLimitBytes],['可用内存',mem.available]].map(([label,n])=><div key={label}><dt>{t(label)}</dt><dd>{size(n)}</dd></div>)}</dl></div>
   </Panel>
   <Panel title="分页文件" icon={HardDrive} tone="aqua">
    <div className="pulse-primary pulse-small-primary"><span>{t('已使用')}</span><div>{size(pagefile?.pagefileUsedBytes)}</div></div>
    <Track tone="aqua" value={share(pagefile?.pagefileUsedBytes,pagefile?.pagefileBytes)}/>
    <dl className="pulse-facts"><div><dt>{t('分页文件容量')}</dt><dd>{size(pagefile?.pagefileBytes)}</dd></div><div><dt>{t('非分页池')}</dt><dd>{size(reading?.nonpagedBytes)}</dd></div></dl>
   </Panel>
  </div>

 </div>;
}

export function PulseEnergy({sample,samples,deviceId}){
 useLocale();const [minutes,setMinutes]=useState(1),[chosen,setChosen]=useState(null);
 const battery=deviceId==='local'?sample.power:null;
 const cpuDomains=deviceId==='local'?[['cpu','CPU 封装功耗',sample.cpuPackagePowerW],
  ['cpu-cores','CPU 核心功耗',sample.cpuCorePowerW,'包含在 CPU 封装功耗中'],
  ['cpu-dram','内存域功耗',sample.cpuDramPowerW]].filter(([key,,value])=>key==='cpu'||measured(value)||samples.some(row=>measured(componentPowers(row,key)))):[];
 const channelOptions=[...(deviceId==='local'?[['system','整机功耗']]:[]),...(battery?.Present?[['battery','电池充放电']]:[]),...cpuDomains,...sample.gpus.map(g=>[String(g.id),'GPU '+g.id])];
 const first=channelOptions.find(([key])=>measured(componentPowers(sample,key)))?.[0];
 const channel=channelOptions.some(([key])=>key===chosen)?chosen:first??channelOptions[0]?.[0];
 const read=useMemo(()=>row=>componentPowers(row,channel),[channel]);
 const end=samples.at(-1)?.time??sample.time??0,start=end-minutes*60000;
 const {wh,coveredMs}=useMemo(()=>deviceId==='local'?sampledEnergy(samples,start,end,row=>componentPowers(row,'system')):{},[deviceId,samples,start,end]);
 const systemWatts=deviceId==='local'?componentPowers(sample,'system'):null;
 const history=samples.filter(row=>row.time>=start).map(read).filter(n=>measured(n)&&n>=0);
 const value=read(sample), peak=history.length?Math.max(...history):null,average=history.length?history.reduce((a,b)=>a+b,0)/history.length:null;
 const batteryStatus=battery==null?'读数不可用':!battery.Present?'无电池':battery.Charging?'充电中':battery.Discharging?'电池供电':battery.AcOnline?'已接入电源':'电池供电';
 const flow=measured(battery?.RateW)?(battery.RateW>0?'+':'−')+watts(Math.abs(battery.RateW)):DASH;
 const remain=battery?.RemainingSeconds?new Intl.NumberFormat(undefined,{maximumFractionDigits:0}).format(battery.RemainingSeconds/60):null;
 const components=[...cpuDomains.map(([,label,power,note])=>[label,power,note]),...sample.gpus.map(g=>['GPU '+g.id+' · '+g.name,g.power])];
 const temp=[['CPU 封装温度',sample.cpuPackageTemperatureC],['ACPI 热区',sample.cpuAcpiZoneTemperatureC],...sample.gpus.map(g=>['GPU '+g.id+' · '+g.name,g.temp])].filter(([name,value])=>measured(value)||name.startsWith('GPU'));
 const title=channelOptions.find(([key])=>key===channel)?.[1]??'功耗';
 return <div className="pulse-page pulse-energy">
  <Panel title="电池" icon={BatteryCharging} tone="green" action={<span className="pulse-status" data-state={battery?.Present?'active':undefined}>{t(batteryStatus)}</span>}>
   <div className="pulse-battery-layout">
    <Ring segments={[[battery?.Discharging?'warm':'green',share(battery?.Percent,100)]]} value={percent(battery?.Percent)} label="电量"/>
    <div className="pulse-battery-facts">
     <Stat label="充放电功率" value={flow}/>
     <Stat label="剩余能量" value={measured(battery?.RemainingWh)?battery.RemainingWh.toFixed(1)+' Wh':DASH}/>
     <Stat label="预计续航" value={remain==='0'?t('续航不足一分钟'):remain==='1'?t('1 分钟'):remain!=null?t('{0} 分钟',[remain]):DASH}/>
     <Stat label="设计容量" value={measured(battery?.DesignWh)?battery.DesignWh.toFixed(1)+' Wh':DASH}/>
     {measured(battery?.HealthPercent)&&<Stat label="电池健康度" value={percent(battery.HealthPercent)}/>}
     {measured(battery?.Cycles)&&<Stat label="充电循环" value={battery.Cycles}/>}
    </div>
   </div>
  </Panel>
  <Panel title="功耗趋势" icon={Zap} tone="warm" action={<TimeTabs minutes={minutes} onChange={setMinutes}/>}>
   <div className="pulse-hero-stats"><div className="pulse-primary"><span>{t(title)}</span><div>{watts(value)}</div></div>
    <Stat label="区间平均" value={watts(average)}/><Stat label="区间最高" value={watts(peak)}/>
    {!!channelOptions.length&&<div className="pulse-input"><ThemedSelect aria-label={t('功耗来源')} value={channel} onChange={e=>setChosen(e.target.value)}>{channelOptions.map(([key,name])=><option key={key} value={key}>{t(name)}</option>)}</ThemedSelect></div>}
   </div>
   <DotTrend rows={samples} end={end} minutes={minutes} metric={read} max={Math.max(1,peak??0,value??0)*1.06} maxAge={Math.max(4000,(samples.at(-1)?.interval??5)*1700)} label="功耗趋势" tone="warm"/>
   {deviceId==='local'&&<div className="pulse-energy-total">
    {channel!=='system'&&<Stat label="整机功耗" value={watts(systemWatts)}/>}
    <Stat label="区间累计电耗" value={measured(wh)?(wh<1?(wh*1000).toFixed(1)+' mWh':wh.toFixed(2)+' Wh'):DASH}/>
    <span className="pulse-status">{coveredMs?t('电池供电 · 已测 {0} 秒',[Math.round(coveredMs/1000)]):t('仅在电池供电时可测')}</span>
   </div>}
  </Panel>
  <div className="pulse-columns">
   <Panel title="部件功耗" icon={Zap} tone="warm"><ul className="pulse-meter-list">{components.length?components.map(([label,n,note])=><li key={label}><div><span title={t(note||label)}>{t(label)}{note&&<small className="pulse-domain-note">{t(note)}</small>}</span><strong>{watts(n)}</strong></div><Track tone="warm" value={share(n,Math.max(1,...components.map(([,w])=>w??0)))}/></li>):<li>{t('读数不可用')}</li>}</ul></Panel>
   <Panel title="温度" icon={Thermometer} tone="green"><ul className="pulse-meter-list">{temp.length?temp.map(([label,n])=><li key={label}><div><span title={t(label)}>{t(label)}</span><strong>{temperature(n)}</strong></div><Track tone="green" value={share(n,100)}/></li>):<li>{t('读数不可用')}</li>}</ul></Panel>
  </div>
 </div>;
}

export function PulseCompute({metric,sample,samples,summaryOnly=false}){
 useLocale();const [minutes,setMinutes]=useState(1),[chosen,setChosen]=useState(null);
 const gpu=metric==='gpu',target=sample.gpus.find(g=>g.id===chosen)||sample.gpus[0];
 const read=useMemo(()=>row=>row.error?null:gpu?row.gpus?.find(g=>g.id===target?.id)?.util:row.cpu,[gpu,target?.id]);
 const end=samples.at(-1)?.time??sample.time??0,v=read(sample);
 const model=gpu?target?.name:sample.hardware?.CpuModel;
 const tone=gpu?'purple':'blue',label=gpu?'GPU 利用率':'CPU 利用率';
 if(summaryOnly)return gpu?null:<Panel className="pulse-live-summary" title="处理器状态" icon={Activity} tone="blue"><div className="pulse-hero-stats"><Stat label="逻辑处理器" value={sample.hardware?.SystemThreads??(sample.cores.length||null)}/><Stat label="当前频率" value={measured(sample.cpuFrequencyMHz)?(sample.cpuFrequencyMHz/1000).toFixed(2)+' GHz':DASH}/><Stat label="CPU 封装功耗" value={watts(sample.cpuPackagePowerW)}/><Stat label="CPU 封装温度" value={temperature(sample.cpuPackageTemperatureC)}/></div></Panel>;

 return <div className="pulse-page pulse-compute">
  <Panel title={label} icon={Activity} tone={tone} action={<TimeTabs minutes={minutes} onChange={setMinutes}/>}>
   <div className="pulse-hero-stats"><div className="pulse-primary"><span title={model}>{model||label}</span><div>{measured(v)?<NumberValue value={v} decimals={1} suffix="%"/>:DASH}</div></div>
    {gpu?<><Stat label="显存" value={measured(target?.used)?size(target.used*1024**3):DASH}/><Stat label="温度" value={temperature(target?.temp)}/><Stat label="功耗" value={watts(target?.power)}/></>:<><Stat label="逻辑处理器" value={sample.hardware?.SystemThreads}/><Stat label="当前频率" value={measured(sample.cpuFrequencyMHz)?(sample.cpuFrequencyMHz/1000).toFixed(2)+' GHz':DASH}/><Stat label="CPU 封装功耗" value={watts(sample.cpuPackagePowerW)}/></>}
    {gpu&&sample.gpus.length>1&&<div className="pulse-input"><ThemedSelect aria-label="GPU" value={target?.id} onChange={e=>setChosen(Number(e.target.value))}>{sample.gpus.map(g=><option value={g.id} key={g.id}>GPU {g.id}</option>)}</ThemedSelect></div>}
   </div>
   <DotTrend rows={samples} end={end} minutes={minutes} metric={read} maxAge={Math.max(3000,(samples.at(-1)?.interval??2)*1700)} label={label} tone={tone}/>
  </Panel>
  {gpu?<Panel title="GPU 详情" icon={Activity} tone={tone}><ul className="pulse-meter-list">{sample.gpus.map(g=><li key={g.id}><div><span title={g.name}>GPU {g.id} · {g.name}</span><strong>{percent(g.util)}</strong></div><Track tone={tone} value={share(g.util,100)}/></li>)}</ul></Panel>:
   <Panel title="逐核占用" icon={Activity} tone={tone}><div className="pulse-cores">{sample.cores.map(c=><div key={c.Index} title={'CPU '+c.Index+' · '+percent(c.Util)}><span>{c.Index}</span><Track tone={tone} value={share(c.Util,100)}/></div>)}</div></Panel>}
 </div>;
}

const rate=n=>measured(n)?bytes(n,true):DASH;
const linkDown=row=>row.network?.DownloadBytesPerSecond??null;
const linkUp=row=>row.network?.UploadBytesPerSecond??null;
const diskRead=row=>storageRate(row,'ReadBytesPerSecond');
const diskWrite=row=>storageRate(row,'WriteBytesPerSecond');
export function PulsePeripheral({metric,sample,samples,summaryOnly=false}){
 useLocale();const [minutes,setMinutes]=useState(1);
 const disk=metric==='storage',a=disk?diskRead:linkDown,b=disk?diskWrite:linkUp;
 const mainLabel=disk?'磁盘读写':'网络收发',left=disk?'读取速度':'下载速度',right=disk?'写入速度':'上传速度';
 const end=samples.at(-1)?.time??sample.time??0,nowA=a(sample),nowB=b(sample);
 const peak=useMemo(()=>{
  let top=1;
  for(const row of samples)if(row.time>=end-minutes*60000)top=Math.max(top,a(row)??0,b(row)??0);
  return top;
 },[samples,end,minutes,a,b]);
 const options=useMemo(()=>[['aqua',a],['blue',b]],[a,b]),Icon=disk?HardDrive:Network;
 if(summaryOnly)return <Panel className="pulse-live-summary" title={mainLabel} icon={Icon} tone="aqua"><div className="pulse-hero-stats"><Stat label={left} value={rate(nowA)}/><Stat label={right} value={rate(nowB)}/>{disk?<><Stat label="已使用 / 总容量" value={sample.volumes?.length?size(sample.volumes.reduce((n,v)=>n+(v.UsedBytes||0),0))+' / '+size(sample.volumes.reduce((n,v)=>n+(v.TotalBytes||0),0)):DASH}/><Stat label="当前队列长度" value={sample.storage?.some(x=>measured(x.QueueDepth))?sample.storage.reduce((n,x)=>n+(x.QueueDepth||0),0).toFixed(1):DASH}/></>:<><Stat label="网络接口" value={sample.network?.Interfaces?.length}/><Stat label="TCP 活动连接" value={sample.network?.TcpConnections}/></>}</div></Panel>;
 return <div className="pulse-page pulse-peripheral">
  <Panel title={mainLabel} icon={Icon} tone="aqua" action={<TimeTabs minutes={minutes} onChange={setMinutes}/>}>
   <div className="pulse-peripheral-charts">{options.map(([tone,read],i)=><div className="pulse-peripheral-plot" key={tone} data-tone={tone}>
    <div className="pulse-primary pulse-small-primary"><span><i className="pulse-mark" data-tone={tone}/>{t(i?right:left)}</span><div>{rate(i?nowB:nowA)}</div></div>
    <DotTrend rows={samples} end={end} minutes={minutes} metric={read} max={Math.max(peak,nowA??0,nowB??0)*1.06} maxAge={Math.max(3500,(samples.at(-1)?.interval??3)*1700)} label={i?right:left} tone={tone}/>
   </div>)}</div>
  </Panel>
  <Panel title={disk?'存储卷':'网络接口'} icon={Icon} tone="blue">
   <ul className="pulse-meter-list">{disk?(sample.volumes||[]).map(v=><li key={v.Path}><div><span title={v.Path}>{v.Path}</span><strong>{size(v.UsedBytes)} / {size(v.TotalBytes)}</strong></div>
    <Track tone="blue" value={share(v.UsedBytes,v.TotalBytes)}/></li>):(sample.network?.Interfaces||[]).map(n=><li key={n.Id||n.Name}><div><span title={n.Name}>{n.Name}</span><strong>↓ {rate(n.DownloadBytesPerSecond)}　↑ {rate(n.UploadBytesPerSecond)}</strong></div></li>)}</ul>
   {!(disk?sample.volumes?.length:sample.network?.Interfaces?.length)&&<p className="pulse-inset-empty">{t('读数不可用')}</p>}
  </Panel>
 </div>;
}
