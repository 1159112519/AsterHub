import React,{useMemo,useRef,useLayoutEffect,useState} from 'react';
import {Cpu,Microchip,MemoryStick,Network,HardDrive,ArrowDown,ArrowUp} from 'lucide-react';
import {Button,NumberValue,SectionTitle,Sparkline} from '../components';
import {t,tr,useLocale} from '../i18n/index.js';
import {liveRangeSamples,orderedSamples,timelineSampleProps} from '../time-series';
import {ByteValue,HardwareInventory} from './ResourceWidgets';
import {ProgramResources} from './ProgramResources';
import {ProcessTable} from '../pages/Resources';
import {storageSummary,frequency} from './resource-summary';
import {resourceChartSamples} from './light-telemetry';
import {storageRate} from './storage-rates';
import {bytes} from './telemetry';
import {useWorkspaceState} from '../foundation/use-workspace-state';
import {reducedMotion,motion} from '../motion';
import './overview-focus.css';

const metrics=[['cpu','CPU',Cpu,'var(--icon-blue)','CPU 使用率'],['gpu','GPU',Microchip,'var(--icon-purple)','GPU 使用率'],['memory','内存',MemoryStick,'var(--icon-pink)','内存使用率'],['network','网络',Network,'var(--icon-cyan)','网络速率'],['storage','存储',HardDrive,'var(--icon-amber)','磁盘读写速率']];
const trendSpanMs=45000;
const chartColors=["var(--icon-cyan)","var(--icon-amber)"];
const gi=(n)=>Number.isFinite(n)?n.toFixed(1)+' GiB':'—';
const rate=(s,up=false)=>s.network?.[up?'UploadBytesPerSecond':'DownloadBytesPerSecond'];
const io=(s,write=false)=>storageRate(s,write?'WriteBytesPerSecond':'ReadBytesPerSecond');
const maxGpu=s=>maxReading(s.gpus||[],'util');
function rateSeries(rows,pick,tone){
 return [{color:tone,values:rows.map(r=>r.gap?null:pick(r))},
  {color:'var(--icon-blue)',values:rows.map(r=>r.gap?null:pick(r,true))}];
}
function percentSeries(rows,pick,tone){return [{color:tone,values:rows.map(r=>r.gap?null:pick(r))}];}
function trend(rows,series,isRate=false){
 const cutoff=(rows.at(-1)?.time??0)-trendSpanMs;
 let maximum=0;
 if(isRate)for(const {values} of series)for(let i=values.length-1;i>=0&&rows[i].time>=cutoff;i--){const v=values[i];if(Number.isFinite(v))maximum=Math.max(maximum,v);}
 return {timestamps:rows.map(r=>r.time),series,maxValue:isRate?Math.max(1,maximum*1.12):100,expectedMs:(rows.at(-1)?.interval||2)*1000,...timelineSampleProps(rows)};
}
const OverviewSpark=React.memo(function OverviewSpark({data,label}){
 const {series,...props}=data;
 return <span className="overview-focus-spark" aria-hidden="true" title={label}>
  <span className="overview-spark-curves">{series.map(({color,values})=>values.some(Number.isFinite)&&<Sparkline key={color} values={values} color={color} spanMs={trendSpanMs} {...props}/>)}</span>
 </span>;
});
function readingText(used,total,format){return Number.isFinite(used)&&Number.isFinite(total)?format(used)+' / '+format(total):'—'}
const measure=(n,unit)=>Number.isFinite(n)?Math.round(n)+' '+unit:'—';
const maxReading=(rows,key)=>rows.reduce((max,row)=>Number.isFinite(row[key])?Math.max(max??-Infinity,row[key]):max,null);
function context(s,id,visibleSeries){
 const h=s.hardware||{};
 if(id==='cpu')return [h.CpuModel,[['逻辑处理器',h.SystemThreads??(s.cores.length||'—')],['物理核心',h.PhysicalCores??'—'],['当前频率',Number.isFinite(s.cpuFrequencyMHz)?frequency(s.cpuFrequencyMHz):'—'],['CPU 封装温度',measure(s.cpuPackageTemperatureC,'°C')],['固件热区温度',measure(s.cpuAcpiZoneTemperatureC,'°C')],['CPU 封装功耗',measure(s.cpuPackagePowerW,'W')]]];
 if(id==='gpu'){
  const gpu=s.gpus[0],temp=maxReading(s.gpus,'temp'),allWatts=s.gpus.length>0&&s.gpus.every(g=>Number.isFinite(g.power))?s.gpus.reduce((n,g)=>n+g.power,0):null;
  return [s.gpus.length===1?gpu.name:null,(s.gpus.length===1?[['显存用量',readingText(gpu.used,gpu.total,gi)]]:s.gpus.map(g=>['GPU '+g.id,Number.isFinite(g.util)?g.util.toFixed(1)+'%':'—',g.name])).concat([[s.gpus.length>1?'最高显卡温度':'显卡温度',measure(temp,'°C')],[s.gpus.length>1?'显卡功耗合计':'显卡功耗',measure(allWatts,'W')]])];
 }
 if(id==='memory')return [null,[['已使用',gi(s.memUsed)],['可用',Number.isFinite(s.memUsed)&&Number.isFinite(s.memTotal)?gi(Math.max(0,s.memTotal-s.memUsed)):'—'],['总容量',gi(s.memTotal)]]];
 if(id==='network'){const peak=vs=>vs.reduce((max,v)=>Number.isFinite(v)?Math.max(max??0,v):max,null);return [s.network?.Interfaces?.map(i=>i.Name).slice(0,2).join(' · '),[['下载',bytes(rate(s),true)],['上传',bytes(rate(s,true),true)],['下载峰值',bytes(peak(visibleSeries[0].values),true)],['上传峰值',bytes(peak(visibleSeries[1].values),true)],['网络接口',s.network?.Interfaces?.length??'—']]];}
 const cap=storageSummary(s);return [null,[['读取',bytes(io(s),true)],['写入',bytes(io(s,true),true)],['最高磁盘活动',measure(maxReading(s.storage||[],'ActivePercent'),'%')],['可用空间',bytes(cap.free)],['总容量',bytes(cap.total)],['存储卷',cap.count||'—']]];
}
export default function OverviewFocus({sample,samples,lightSamples,deviceId,onEnd}){useLocale();
 const [expanded,setExpanded]=useState(false);
 const listNode=useRef(null),listMotion=useRef(null),nextOpacity=useRef(.58);
 function toggleProcessList(){
  const node=listNode.current;
  nextOpacity.current=node&&listMotion.current?.playState==='running'?Number(getComputedStyle(node).opacity):.58;
  setExpanded(value=>!value);
 }
 const motionReady=useRef(false);
 useLayoutEffect(()=>{
  if(!motionReady.current){motionReady.current=true;return;}
  if(reducedMotion())return;
  const animation=listNode.current?.animate([{opacity:nextOpacity.current},{opacity:1}],{duration:motion.duration.exit*1000,easing:motion.ease.css});
  listMotion.current=animation;
  return()=>{animation?.cancel();listMotion.current=null;};
 },[expanded]);
 const [selected,setSelected]=useWorkspaceState(deviceId,'overview-metric','cpu');const controls=useRef([]),contextNode=useRef(null),lastContext=useRef(null);
 const idx=Math.max(0,metrics.findIndex(([id])=>id===selected));
 const [id]=metrics[idx];
 const full=useMemo(()=>orderedSamples(liveRangeSamples(samples,3)),[samples]);
 const light=useMemo(()=>orderedSamples(liveRangeSamples(lightSamples||[],3)),[lightSamples]);
 const cpuTrend=useMemo(()=>{const rows=resourceChartSamples(full,light,'cpu');return trend(rows,percentSeries(rows,r=>r.cpu,metrics[0][3]));},[full,light]);
 const memoryTrend=useMemo(()=>{const rows=resourceChartSamples(full,light,'memory');return trend(rows,percentSeries(rows,r=>r.memory,metrics[2][3]));},[full,light]);
 const slowerTrends=useMemo(()=>{
  const rows=liveRangeSamples(full,1);
  const net=rateSeries(rows,rate,chartColors[0]);
  const networkPeaks=rateSeries(full.filter(r=>r.time>=(full.at(-1)?.time??0)-180000),rate,chartColors[0]);
  return {gpu:trend(rows,percentSeries(rows,maxGpu,metrics[1][3])),network:trend(rows,net,true),storage:trend(rows,rateSeries(rows,io,chartColors[1]),true),networkPeaks};
 },[full]);
 const trends={cpu:cpuTrend,memory:memoryTrend,...slowerTrends};
 const [model,fields]=context(sample,id,slowerTrends.networkPeaks);const contextTitle=id==='network'?t('网络摘要'):t('当前状态');const validFields=fields.filter(([,v])=>v!=='—');
 const cap=storageSummary(sample);
 const gpuTemperature=maxReading(sample.gpus,'temp');
 const current={cpu:sample.cpu,memory:sample.memory,gpu:maxGpu(sample),storage:cap.percent};
 const qualifiers={
  cpu:Number.isFinite(sample.cpuPackageTemperatureC)?[measure(sample.cpuPackageTemperatureC,'°C'),'CPU 封装温度']:[t('总占用')],
  gpu:Number.isFinite(gpuTemperature)?[measure(gpuTemperature,'°C'),sample.gpus.length>1?'最高显卡温度':'显卡温度']:[t(sample.gpus.length>1?'最高占用':'核心占用')],
  memory:Number.isFinite(sample.memUsed)?[gi(sample.memUsed),'已用',true]:[t('物理内存用量')],
  storage:Number.isFinite(cap.free)?[bytes(cap.free),'可用',true]:[t('总空间已用')],
 };
 useLayoutEffect(()=>{const previous=lastContext.current;lastContext.current=id;if(!previous||previous===id||reducedMotion())return;const animation=contextNode.current?.animate([{opacity:.35},{opacity:1}],{duration:motion.duration.surface*1000,easing:motion.ease.css});return()=>animation?.cancel()},[id]);
 function switchKey(e,i){const next=e.key==='ArrowRight'?(i+1)%metrics.length:e.key==='ArrowLeft'?(i+metrics.length-1)%metrics.length:e.key==='Home'?0:e.key==='End'?metrics.length-1:null;if(next===null)return;e.preventDefault();setSelected(metrics[next][0]);controls.current[next]?.focus({preventScroll:true});}
 return <section className="overview-focus" aria-label={t('资源速览')}>
  <div className="overview-focus-caption"><h2>{t('实时读数')}</h2></div>
  <div className="overview-focus-surface">
   <div className="overview-focus-select" role="tablist" aria-label={t('选择趋势指标')}>
    {metrics.map(([key,name,Icon,tone,title],i)=><button type="button" key={key} ref={b=>controls.current[i]=b} id={'overview-tab-'+key} role="tab" aria-controls="overview-context-panel" aria-selected={key===id} tabIndex={key===id?0:-1} className="overview-focus-tile" style={{'--metric-tone':tone}} onClick={()=>setSelected(key)} onKeyDown={e=>switchKey(e,i)}>
      <span className="overview-focus-name"><span className="overview-focus-icon"><Icon size={16} aria-hidden="true"/></span>{tr(name)}</span>
      {key==='network'?<><span className="overview-focus-reading overview-net-value"><ArrowDown size={12} aria-label={t('下载')}/><ByteValue value={rate(sample)} rate/></span><span className="overview-focus-qualifier overview-net-value"><ArrowUp size={11} aria-label={t('上传')}/><ByteValue value={rate(sample,true)} rate/></span></>:<><span className="overview-focus-reading"><NumberValue value={current[key]} decimals={1} suffix="%" stale={sample.stale||((key==='cpu'||key==='memory')&&sample.light?.stale)}/></span><span className="overview-focus-qualifier" title={qualifiers[key][1]?t(qualifiers[key][1]):undefined}>{qualifiers[key][0]}{qualifiers[key][2]&&<> · {t(qualifiers[key][1])}</>}</span></>}
      <OverviewSpark data={trends[key]} label={tr(title)}/>
    </button>)}
   </div>
   <div className="overview-focus-panel" data-processes-expanded={expanded}>
    <div className="overview-live-column"><section className="overview-processes"><header><SectionTitle>{t('进程占用')}</SectionTitle>{deviceId==='local'&&<Button tone="quiet" aria-expanded={expanded} aria-controls="overview-process-list" onClick={toggleProcessList}>{t(expanded?'收起列表':'查看全部')}</Button>}</header><div className="overview-shared-processes" id="overview-process-list" ref={listNode}>{deviceId==='local'?<ProgramResources key={deviceId} sample={sample} compact={!expanded}/>:<ProcessTable device={{gpuCount:sample.gpus.length}} processes={sample.processes} onEnd={onEnd}/>}</div></section></div><aside className="overview-detail-column" inert={expanded?"":undefined}><div className="overview-detail-inner"><section className="overview-focus-context" id="overview-context-panel" role="tabpanel" aria-labelledby={'overview-tab-'+id} ref={contextNode}>
     <SectionTitle>{contextTitle}</SectionTitle>
     {model&&<p className="overview-focus-model" title={model}>{model}</p>}
     {validFields.length?<dl>{validFields.map(([k,v,hint])=><div key={k} title={hint}><dt>{tr(k)}</dt><dd title={String(v)}>{v}</dd></div>)}</dl>:<p className="overview-focus-model">{t('暂无数据')}</p>}
    </section><HardwareInventory sample={sample} compact/></div></aside>
   </div>
  </div>
 </section>;
}
