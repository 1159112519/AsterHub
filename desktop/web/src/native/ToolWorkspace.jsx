import React,{useLayoutEffect,useRef} from 'react';
import {ArrowLeft,Brush,TimerReset,ChartPie,Files,Gauge,MemoryStick,HardDrive,Network} from 'lucide-react';
import {Button} from '../components';
import {ToolLauncher} from '../foundation/ui';
import {t,useLocale} from '../i18n/index.js';
import {MemoryMaintenanceTool} from './MemoryTools';
import {SpeedPanel} from './NetworkSpeed';
import {reducedMotion} from '../motion';
import './tool-workspace.css';

const groups=[
 ['内存',MemoryStick,'memory',[['cleanup','内存清理',Brush,'整理选定的内存区域','memory'],['policy','自动内存清理',TimerReset,'按占用阈值定时整理','purple']]],
 ['存储',HardDrive,'aqua',[['analysis','空间分析',ChartPie,'按目录查看空间占用','aqua'],['large','大文件清理',Files,'查找并处理大文件','warm']]],
 ['网络',Network,'blue',[['speed','网络测速',Gauge,'测量下载、上传和延迟','blue']]],
];
export const toolName=id=>groups.flatMap(([, , ,items])=>items).find(([key])=>key===id)?.[1];
export function ToolWorkspace({deviceId,tool,onOpen}){useLocale();
 const title=toolName(tool),content=useRef(null),heading=useRef(null),current=useRef(tool),lastLauncher=useRef(null);
 function open(id){lastLauncher.current=id;onOpen(id);}
 useLayoutEffect(()=>{
  const previous=current.current;current.current=tool;
  if(previous===tool)return;
  const host=content.current;
  if(!tool&&lastLauncher.current)host.querySelector('[data-launch-tool="'+lastLauncher.current+'"] button')?.focus({preventScroll:true});
  if(tool)(tool==='analysis'||tool==='large'?heading.current:host).focus({preventScroll:true});
  if(reducedMotion())return;
  const a=host.animate([{opacity:.7,transform:'translateY(4px)'},{opacity:1,transform:'translateY(0)'}],{duration:165,easing:'cubic-bezier(.2,.7,.2,1)'});
  return()=>a.cancel();
 },[tool]);
 return <section className="tool-workspace" data-workspace-tool={tool||'catalog'}>
  <div className="page-heading"><h1 ref={heading} tabIndex={-1}>{t(title||'工具')}</h1>{title&&<Button tone="quiet" icon={ArrowLeft} onClick={()=>onOpen(null)}>{t('全部工具')}</Button>}</div>
  <div ref={content} className="tool-workspace-body" key={tool||'catalog'} tabIndex={-1}>
   {!title&&<div className="tool-catalog">{groups.map(([group,CategoryIcon,categoryTone,items])=>{
    const available=items.filter(([key])=>deviceId==='local'||key==='analysis'||key==='large');
    return available.length>0&&<section className="tool-category" data-tone={categoryTone} key={group} aria-label={t(group)}>
     <h2><CategoryIcon size={17} aria-hidden="true"/>{t(group)}</h2>
     <div className="tool-catalog-row">{available.map(([id,name,Icon,description,tone])=><div key={id} data-launch-tool={id} data-tone={tone}><ToolLauncher icon={Icon} title={name} description={description} onClick={()=>open(id)}/></div>)}</div>
    </section>;
   })}</div>}
   {(tool==='cleanup'||tool==='policy')&&deviceId==='local'&&<MemoryMaintenanceTool key={tool} deviceId={deviceId} tool={tool}/>}
   {tool==='speed'&&deviceId==='local'&&<SpeedPanel/>}
  </div>
 </section>;
}
