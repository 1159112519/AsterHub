import React,{useMemo,useRef,useState} from 'react';
import {ChevronRight,Pause,Play,Search,X,OctagonX} from 'lucide-react';
import {Button,IconButton} from '../components';
import {ToolNavigation} from '../foundation/ToolNavigation';
import {useWorkspaceState} from '../foundation/use-workspace-state.js';
import {t,tr,useLocale,locale} from '../i18n/index.js';
import {bytes} from './telemetry';
import {canEndLocalProcess,EndLocalProcessDialog} from './ProcessDialog';
import {AppIcon} from './AppIcon';
import {useAppIcons,usePulseResource} from './pulse-resources';
import {attachGpuMemory,compareProcessRows,groupPrograms,measured,processName,sumComplete} from './pulse-model.mjs';
import {ProcessResourcePopover} from './ProcessResourcePopover';
import './process-resource-details.css';
import './pulse.css';

const EMPTY=[];
const PROCESS_BATCH=40;
const size=n=>measured(n)?bytes(n):'—';
const integer=n=>measured(n)?n.toLocaleString(locale()):'—';
const cpu=n=>measured(n)?n.toFixed(1)+'%':'—';
const elapsed=n=>measured(n)?[Math.floor(n/3600),Math.floor(n/60)%60,Math.floor(n)%60].map(x=>String(x).padStart(2,'0')).join(':'):'—';
const localTime=(s,full=false)=>s?(full?new Date(s).toLocaleString(locale()):new Date(s).toLocaleTimeString(locale(),{hour12:false})):'—';
const columns=[['Name','名称',processName],['Cpu','CPU',cpu],['ResidentBytes','内存',size],['GpuBytes','GPU 显存',size],['PrivateBytes','私有提交',size],['Threads','进程线程',integer],['CpuSeconds','CPU 时间',elapsed],['Pid','PID',String]];
const windowsFolder=/^[a-z]:\\windows(?:\\|$)/i;
const searchable=(row,q)=>[processName(row),row.Path,row.Pid].some(v=>String(v??'').toLowerCase().includes(q));
const rowId=row=>row.Identity||'unavailable:'+row.Pid;
const gpuProcessRows=sample=>!sample?.stale&&sample?.processes?.length?sample.processes:EMPTY;

export const ProgramResources=React.memo(function ProgramResources({deviceId='local',defaultSort='Cpu',sample,compact=false,scope='overview'}){
 useLocale();
 const [shared,setShared]=useWorkspaceState(deviceId,'pulse-processes:'+scope,()=>({sort:defaultSort,desc:true,query:'',mode:'all',expanded:null,limit:PROCESS_BATCH}));
 const wheelBatch=useRef(null);
 const [frozen,setFrozen]=useState(null),[detail,setDetail]=useState(null),[confirm,setConfirm]=useState(null),[actionMessage,setActionMessage]=useState(null),[removed,setRemoved]=useState(null);
 const [data,refresh]=usePulseResource('programs',deviceId==='local'&&!frozen);
 const view=shared;
 const patch=values=>setShared(old=>({...old,...values}));
 const snapshot=frozen||data.data,all=snapshot?.Processes||EMPTY;
 const [frozenGpu,setFrozenGpu]=useState(null);
 const gpuRows=frozen?frozenGpu:gpuProcessRows(sample);
 const liveRows=useMemo(()=>attachGpuMemory(all,gpuRows),[all,gpuRows]);
 const fields=compact?['Name','Cpu','PrivateBytes','GpuBytes'].map(id=>columns.find(([key])=>key===id)):columns;
 const {mode,query,expanded,limit}=view;
 const hasSort=fields.some(([key])=>key===view.sort),sort=hasSort?view.sort:defaultSort,desc=hasSort?view.desc:true;
 const rows=useMemo(()=>{
  const q=query.trim().toLowerCase();
  const keep=row=>row.Identity!==removed&&(mode==='all'||(mode==='session'?row.SameSession:mode==='system'?row.SystemSession:row.Path&&!row.SystemSession&&!windowsFolder.test(row.Path)));
  const source=mode==='session'||mode==='system'?liveRows.filter(keep):liveRows.filter(row=>row.Identity!==removed);
  const grouped=groupPrograms(source).map(row=>({...row,GpuBytes:sumComplete(row.members,'GpuBytes')}));
  const combined=[...grouped,...source.filter(row=>!row.Identity).map(row=>({...row,members:[row]}))];
  const collator=new Intl.Collator(locale(),{numeric:true,sensitivity:'base'});
  return combined.filter(row=>keep(row)&&(!q||row.members.some(member=>searchable(member,q)))).sort((a,b)=>compareProcessRows(a,b,sort,desc,collator));
 },[liveRows,removed,mode,query,sort,desc,locale()]);
 const shown=rows.slice(0,compact?Math.min(limit,12):limit),selected=rows.find(row=>rowId(row)===expanded);
 const hasMore=!compact&&shown.length<rows.length;
 const loadMore=()=>{
  if(hasMore)setShared(old=>old.limit===limit?{...old,limit:Math.min(rows.length,limit+PROCESS_BATCH)}:old);
 };
 const wheelMore=e=>{
  if(!hasMore||e.ctrlKey||e.shiftKey||e.deltaY<=0||Math.abs(e.deltaX)>e.deltaY)return;
  const list=e.currentTarget;
  if(list.scrollHeight-list.clientHeight-list.scrollTop>1)return;
  const now=performance.now();
  if(wheelBatch.current?.deviceId===deviceId&&now-wheelBatch.current.time<220)return;
  wheelBatch.current={deviceId,time:now};
  loadMore();
 };
 useAppIcons([...shown,...(selected?.members||EMPTY)]);
 const inspecting=detail&&liveRows.find(row=>rowId(row)===detail.identity)||detail?.row;
 const stale=snapshot&&Date.now()-Date.parse(snapshot.TimeUtc)>25000;
 const total=snapshot?.Total??null,threads=all.length?all.reduce((n,row)=>n+(row.Threads||0),0):null;
 const pending=deviceId==='local'&&!snapshot&&!data.error;
 const canEnd=row=>canEndLocalProcess(row)&&!frozen&&!stale&&row.Identity!==removed&&all.some(item=>item.Identity===row.Identity);
 const requestEnd=row=>{if(canEnd(row)){setDetail(null);setConfirm(row)}};
 const sortBy=key=>patch({sort:key,desc:sort===key?!desc:!['Name','Pid'].includes(key)});
 const tableRow=(row,child=false)=>{
  const id=rowId(row),group=!child&&row.members.length>1,open=group&&expanded===id;
  return <tr key={id} className={child?'pulse-process-child':open?'pulse-process-expanded':undefined}>
   <th scope="row"><button type="button" className="pulse-process-name" aria-expanded={group?open:undefined} aria-haspopup={group?undefined:'dialog'}
    onClick={e=>{if(group){setDetail(null);patch({expanded:open?null:id})}else setDetail({row,identity:id,anchor:e.currentTarget})}}>
    <span className="pulse-disclosure" data-open={open}>{group?<ChevronRight size={13}/>:child?<i/>:null}</span><AppIcon row={row}/>
    <span className="pulse-row-label" title={row.Path||processName(row)}>{processName(row)}</span>{group&&<span className="pulse-process-count">{row.members.length}</span>}
   </button></th>
   {fields.slice(1).map(([key,,format])=><td key={key} data-sort={key===sort||undefined}>{key==='Pid'&&group?'—':format(row[key])}</td>)}
   <td className="process-row-action">{!group&&canEnd(row)&&<IconButton icon={OctagonX} label={t('结束进程')} onClick={()=>requestEnd(row)}/>}</td>
  </tr>;
 };
 return <section className="pulse-page pulse-processes" data-compact={compact} aria-label={t('进程列表')}>
  {!compact&&<div className="pulse-process-toolbar"><label className="table-search pulse-search"><Search size={15}/><input aria-label={t('搜索进程')} placeholder={t('搜索名称、路径或 PID')} value={query} onChange={e=>{setDetail(null);patch({query:e.target.value,limit:40})}}/>{query&&<IconButton icon={X} label={t('清除搜索')} onClick={()=>patch({query:'',limit:40})}/>}</label>
   <ToolNavigation label={t('进程筛选')} items={[[ 'all','全部'],['app','应用进程'],['session','当前会话'],['system','系统会话']]} value={mode} onChange={mode=>{setDetail(null);patch({mode,expanded:null,limit:40})}}/>
   <IconButton icon={frozen?Play:Pause} label={t(frozen?'恢复更新':'暂停更新')} aria-pressed={!!frozen} disabled={!snapshot} onClick={()=>{setDetail(null);setFrozenGpu(frozen?null:sample?.processes);setFrozen(frozen?null:data.data)}}/>
  </div>}
  {actionMessage&&<p className="pulse-process-message" role={actionMessage.error?'alert':'status'}>{tr(actionMessage.text)}</p>}
  <div className="pulse-process-scroll" tabIndex={0} onWheel={scope==='overview'&&hasMore?wheelMore:undefined} aria-label={t('进程列表')}>
   <table className="pulse-process-table" aria-busy={pending||undefined}><colgroup>{fields.map(([id])=><col key={id} data-process-field={id}/>)}<col data-process-field="action"/></colgroup><thead><tr>{fields.map(([id,label])=><th key={id} scope="col" aria-sort={sort===id?(desc?'descending':'ascending'):undefined}>
    <button type="button" title={t(label)} onClick={()=>sortBy(id)}><span className="control-label">{t(compact&&id==='PrivateBytes'?'内存':label)}</span>{sort===id&&<span aria-hidden="true">{desc?'↓':'↑'}</span>}</button>
   </th>)}<th className="process-row-action" scope="col" aria-label={t('操作')}/></tr></thead><tbody>
    {shown.map(row=><React.Fragment key={rowId(row)}>{tableRow(row)}{rowId(row)===expanded&&row.members.length>1&&[...row.members].sort((a,b)=>Number(b.Identity===row.Identity)-Number(a.Identity===row.Identity)||a.Pid-b.Pid).map(child=>tableRow(child,true))}</React.Fragment>)}
   </tbody></table>
   {!shown.length&&<div className="pulse-inset-empty">{t(deviceId!=='local'?'仅支持本机进程':pending?'正在读取进程…':data.error?'读数不可用':'没有匹配的进程')}</div>}
   {hasMore&&<div className="pulse-process-more"><Button tone="quiet" onClick={loadMore}>{t('加载更多')}</Button></div>}
  </div>
  <footer className="pulse-process-foot"><span>{t('{0} 个进程',[integer(total)])} · {t('{0} 个线程',[integer(threads)])}</span>
   {!compact&&snapshot?.Unavailable>0&&<span>{t('{0} 个进程读数受限',[snapshot.Unavailable])}</span>}
   <span>{t(frozen?'已暂停':stale?'上次采样':'实时快照')} {localTime(snapshot?.TimeUtc)}</span>
   {!compact&&sample&&<span>CPU {cpu(sample.cpu)} · {t('内存')} {measured(sample.memUsed)?sample.memUsed.toFixed(1)+' GiB':'—'}</span>}
  </footer>
  {detail?.anchor?.isConnected&&inspecting&&<ProcessResourcePopover anchor={detail.anchor} title={processName(inspecting)} preferredWidth={420} onClose={()=>setDetail(null)}>
   <div className="process-resource-detail"><dl className="process-resource-readings"><div><dt>CPU</dt><dd>{cpu(inspecting.Cpu)}</dd></div><div><dt>{t('工作集')}</dt><dd>{size(inspecting.ResidentBytes)}</dd></div><div><dt>{t('私有提交')}</dt><dd>{size(inspecting.PrivateBytes)}</dd></div></dl>
    <dl className="process-resource-facts"><div><dt>PID</dt><dd>{inspecting.Pid}</dd></div><div><dt>{t('启动时间')}</dt><dd>{localTime(inspecting.StartedUtc,true)}</dd></div><div className="process-resource-path"><dt>{t('可执行文件')}</dt><dd dir="ltr">{inspecting.Path||t('路径不可读取')}</dd></div></dl>
    {canEnd(inspecting)&&<div className="pulse-popover-actions"><Button className="process-end-compact" tone="quiet" onClick={()=>requestEnd(inspecting)}>{t('结束进程')}</Button></div>}
   </div>
  </ProcessResourcePopover>}
  {confirm&&<EndLocalProcessDialog process={confirm} deviceId={deviceId} onClose={()=>setConfirm(null)} onResult={(error,row)=>{
   setActionMessage(error?{text:error.message,error:true}:{text:'进程已结束'});
   if(!error){setRemoved(row.Identity);void refresh()}
  }}/>}
 </section>;
},(a,b)=>a.deviceId===b.deviceId&&a.defaultSort===b.defaultSort&&a.compact===b.compact&&a.scope===b.scope&&gpuProcessRows(a.sample)===gpuProcessRows(b.sample));
