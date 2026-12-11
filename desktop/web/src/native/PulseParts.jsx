import React,{useId,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {ToolNavigation} from '../foundation/ToolNavigation';
import {t,useLocale} from '../i18n/index.js';
import {bucketTimeline,measured} from './pulse-model.mjs';

export const DASH='—';
export const percent=value=>measured(value)?value.toFixed(0)+'%':DASH;
export const watts=value=>measured(value)?value.toFixed(1)+' W':DASH;
export const share=(n,total)=>measured(n)&&measured(total)&&total>0?Math.max(0,Math.min(1,n/total)):null;
export function Panel({title,icon:Icon,tone,action,children,className=''}){useLocale();
 return <section className={'pulse-panel '+className} data-tone={tone} aria-label={t(title)}>
  <header className="pulse-panel-head"><h2><span className="pulse-icon"><Icon size={16} aria-hidden="true"/></span>{t(title)}</h2>{action}</header>{children}
 </section>;
}
export function Stat({label,value,note}){useLocale();return <div className="pulse-stat"><span>{t(label)}</span><strong>{value??DASH}</strong>{note&&<small>{note}</small>}</div>}
export function Ring({segments,value,label}){useLocale();const circumference=2*Math.PI*39;
 let progress=0;
 return <div className="pulse-ring" data-optical-anchor data-ink-center role="img" aria-label={t(label)+' '+value}><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="39" className="pulse-ring-rail"/>{segments.map(([tone,fraction])=>{
  if(!measured(fraction)||fraction<=0)return null;
  const offset=progress;progress+=fraction;
  return <circle key={tone} cx="50" cy="50" r="39" className="pulse-ring-arc" data-tone={tone} transform="rotate(-90 50 50)" strokeDasharray={Math.min(1,fraction)*circumference+' '+circumference} strokeDashoffset={-offset*circumference}/>;
 })}</svg><div><div className="pulse-ring-label control-label"><strong>{value}</strong><span>{t(label)}</span></div></div></div>
}
export function Track({value,parts,tone}){
 return <div className="pulse-track" aria-hidden="true">{(parts||[[tone,value]]).map(([color,fraction])=>measured(fraction)&&fraction>0?<i key={color||'main'} data-tone={color} style={{width:Math.min(1,fraction)*100+'%'}}/>:null)}</div>;
}
export function TimeTabs({minutes,onChange}){
 return <ToolNavigation label={t('图表时间范围')} items={[[1,'1 分钟'],[5,'5 分钟'],[15,'15 分钟'],[60,'1 小时']]} value={minutes} onChange={onChange}/>;
}
const dot=(x,y,r)=>'M'+(x-r)+','+y+'a'+r+','+r+' 0 1 0 '+(2*r)+',0a'+r+','+r+' 0 1 0 '+(-2*r)+',0';
export function DotTrend({rows,end,minutes,metric,max=100,maxAge=12000,label,tone,layers=[]}){
 useLocale();const pattern=useId().replace(/:/g,''),plot=useRef(null);
 const [grid,setGrid]=useState({x:72,y:15});
 useLayoutEffect(()=>{
  const node=plot.current;function measure(){
   const x=Math.max(20,Math.min(175,Math.round(node.clientWidth/8)));
   const y=Math.max(8,Math.min(25,Math.round(node.clientHeight/8)));
   setGrid(old=>old.x===x&&old.y===y?old:{x,y});
  }
  measure();const observer=new ResizeObserver(measure);observer.observe(node);
  return()=>observer.disconnect();
 },[]);
 const {x:xCount,y:yCount}=grid,W=xCount*10,H=yCount*10;
 const values=useMemo(()=>bucketTimeline(rows,end,minutes*60000,metric,xCount,maxAge),[rows,end,minutes,metric,maxAge,xCount]);
 const d=useMemo(()=>values.map((n,x)=>measured(n)?Array.from({length:Math.round(yCount*Math.min(1,n/max))},(_,i)=>dot(x*10+5,H-5-i*10,2)).join(''):'').join(''),[values,max,yCount,H]);
 const stack=useMemo(()=>{
  if(!layers.length)return [];
  const totals=Array(xCount).fill(0);
  return layers.map(({tone,rows,read,maxAge})=>{
   const values=bucketTimeline(rows,end,minutes*60000,read,xCount,maxAge);
   const d=values.map((n,x)=>{
    if(!measured(n))return '';
    const start=Math.round(yCount*totals[x]/max);
    totals[x]+=n;
    const stop=Math.min(yCount,Math.round(yCount*totals[x]/max));
    return Array.from({length:Math.max(0,stop-start)},(_,i)=>dot(x*10+5,H-5-(start+i)*10,2)).join('');
   }).join('');
   return {tone,d};
  });
 },[layers,end,minutes,max,xCount,yCount,H]);
 const hasData=values.some(measured)||stack.some(row=>row.d);
 const format=n=>n<1?t('{0} 秒',[Math.round(n*60)]):Number.isInteger(n)&&n===1?t('1 分钟'):t('{0} 分钟',[n]);
 return <div className="pulse-plot" data-tone={tone} role="img" aria-label={t(label)+(hasData?'':': '+t('暂无采样'))}>
  <svg ref={plot} viewBox={'0 0 '+W+' '+H} preserveAspectRatio="none" aria-hidden="true"><defs><pattern id={pattern} width="10" height="10" patternUnits="userSpaceOnUse"><circle cx="5" cy="5" r="2" fill="currentColor" opacity=".15"/></pattern></defs><rect width={W} height={H} fill={'url(#'+pattern+')'}/><path d={d} fill="currentColor"/>{stack.map(({tone,d})=><path key={tone} data-tone={tone} d={d} fill="var(--pulse-accent)"/>)}</svg>
  {!hasData&&<span className="pulse-plot-empty">{t('暂无采样')}</span>}
  <div className="pulse-axis" aria-hidden="true">{[1,.75,.5,.25,0].map(n=><span key={n}>{n?'−'+format(minutes*n):t('现在')}</span>)}</div>
 </div>
}
