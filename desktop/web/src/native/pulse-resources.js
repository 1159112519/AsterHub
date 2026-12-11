import {useCallback,useEffect,useState,useSyncExternalStore} from 'react';
import {createPollingResource} from '../foundation/polling-resource.js';
import {native} from './bridge';

// Keep a small one-hour detail series while the memory view is sampling.
let memoryPoints=[];
export const pulseMemoryPoints=()=>memoryPoints;
const recordMemory=value=>{
 const reading=value?.reading,time=Date.parse(reading?.timeUtc);
 if(Number.isFinite(time)){
  const point={time,reading};
  memoryPoints=[...memoryPoints.filter(row=>row.time>time-3600000),point].slice(-1450);
 }
 return value;
};
const resources={
 memory:createPollingResource({interval:2500,load:signal=>native.request('pulse.memory',{deviceId:'local'},{signal,timeout:8000}).then(value=>signal.aborted?value:recordMemory(value))}),
 programs:createPollingResource({interval:5200,nextInterval:data=>data?5200:1200,load:signal=>native.request('pulse.programs',{deviceId:'local'},{signal,timeout:10000})})
};
export function usePulseResource(kind,active){
 const res=resources[kind];
 const [visible,setVisible]=useState(()=>!document.hidden);
 useEffect(()=>{const changed=()=>setVisible(!document.hidden);document.addEventListener('visibilitychange',changed);return()=>document.removeEventListener('visibilitychange',changed)},[]);
 const listen=useCallback(fn=>active&&visible?res.subscribe(fn):()=>{},[active,visible,res]);
 return [useSyncExternalStore(listen,res.getSnapshot,res.getSnapshot),res.refresh];
}
export const pulseIcons=new Map();
export function useAppIcons(rows,active=true){
 const [update,setUpdate]=useState(0);
 const ids=rows.filter(row=>row.Identity&&row.Path&&!pulseIcons.has(row.Path)).map(row=>row.Identity).slice(0,60).join('|');
 useEffect(()=>{
  if(!active||!ids)return;
  const controller=new AbortController();
  const selected=ids.split('|'),pathFor=new Map(rows.map(row=>[row.Identity,row.Path]));
  native.request('pulse.icons',{deviceId:'local',ids:selected},{signal:controller.signal,timeout:10000}).then(values=>{
   if(controller.signal.aborted)return;
   for(const id of selected){
    if(pulseIcons.size>=512)pulseIcons.delete(pulseIcons.keys().next().value);
    pulseIcons.set(pathFor.get(id),values?.[id]||null);
   }setUpdate(v=>v+1);
  }).catch(()=>{});
  return()=>controller.abort();
 },[ids,active]);
 return update;
}
