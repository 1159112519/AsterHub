import {t,tr,useLocale,locale} from '../i18n/index.js';
import {storageTaskFocus} from '../foundation/task-focus';
import React,{useState,useEffect,useLayoutEffect,useMemo,useRef,useSyncExternalStore,useId} from 'react';
import {PathAddress} from '../foundation/PathAddress';
import {Toolbar} from '../foundation/ui';
import {ToolNavigation} from '../foundation/ToolNavigation';
import {useDismissableLayer} from '../foundation/overlay';
import {animateDirectoryTransition} from '../foundation/directory-motion';
import {cleanupPathsOverlap, pruneMovedItems, pruneMovedNode, captureStorageTiles, animateStorageTiles} from './storage-cleanup-view';
import {subscribeReducedMotion,reducedMotion} from '../motion';
import {isActiveTask,storageJobs,cleanupJobs,storageStatusResource,storageDeviceState} from './storage-jobs';
import {useFileTransfers,refreshFileTransfers} from './file-transfers';
import {isActiveTransfer,cleanupJobProgress} from './task-center-model';
import {HardDrive,ChartNoAxesCombined,FolderOpen,File,ArrowLeft,ArrowRight,ArrowUp,ChevronDown,ChevronRight,Search,LayoutGrid,List,Copy,ClipboardPaste,Trash2,RotateCcw,RefreshCw,Pause,Play,X,ScanLine,Info} from 'lucide-react';
import {StorageScanDialog} from './StorageScanDialog';
import {scanRecordLabel} from './storage-scan-scope';
import {StorageSizeFilter} from './StorageSizeFilter';
import {storageQueryMinimum} from './storage-size-filter';
import {storageTreeBounds,clampStorageTreeWidth} from './storage-device-state';
import {native} from './bridge';import {Button,FormDialog,Empty} from '../components';import {ThemedSelect} from '../themed-select';import {StoragePage} from './PeripheralPages';import {storageTiles,storageTileRect,commonStorageDirectory,planStorageNavigation,bytesText,tileColor} from './storage-layout';import './storage-tools.css';
const activeJob=isActiveTask;
const isDiskRoot=path=>path==='/'||/^[a-z]:[\\/]?$/i.test(path);
const states={queued:'等待扫描',enumerating:'正在扫描',aggregating:'整理结果',paused:'已暂停',ready:'扫描完成',cancelled:'扫描已取消',failed:'扫描未完成'};
const kinds={folder:'文件夹',model:'模型文件',archive:'压缩文件',media:'图像与视频',data:'数据库与日志',file:'其他文件'};
export function tileTypography(w,h,name){const short=Math.min(w,h),pad=Math.min(18,Math.max(5,short*.085)),aw=Math.max(0,w-pad*2),ah=Math.max(0,h-pad*2),label=Math.max(14,Math.min(22,Math.sqrt(w*h)*.065));return {pad,label,value:Math.max(14,Math.min(24,label+2)),icon:Math.round(Math.max(16,Math.min(28,short*.15))),showName:aw>=64&&ah>=52,showValue:aw>=60&&ah>=82,showIcon:short>=24};}
export function StorageTools(props){useLocale();return <StorageWorkspace key={props.deviceId} {...props}/>;}
function StorageWorkspace({deviceId,device,sample,samples,settings,active=true,onToolChange}){useLocale();
 const [restored]=useState(()=>storageDeviceState.read(deviceId)||{});
 const restoredSnapshot=useRef(restored.snapshotId??null);
 const [treeWidth,setTreeWidth]=useState(()=>clampStorageTreeWidth(restored.treeWidth)),[treeAvailable,setTreeAvailable]=useState(1000),treeLayout=useRef(null),treeDrag=useRef(null),treeId=useId();
 const treeBounds=storageTreeBounds(treeAvailable),visibleTreeWidth=clampStorageTreeWidth(treeWidth,treeAvailable);
 function releaseTreePointer(event){const drag=treeDrag.current;if(!drag||event?.pointerId!==undefined&&event.pointerId!==drag.id)return;treeDrag.current=null;drag.node.removeAttribute('data-resizing');if(drag.node.hasPointerCapture(drag.id))drag.node.releasePointerCapture(drag.id);}
 function beginTreeResize(event){if(event.button!==0)return;event.preventDefault();resetTransition();releaseTreePointer();const node=event.currentTarget;node.setPointerCapture(event.pointerId);node.dataset.resizing='true';treeDrag.current={id:event.pointerId,node,x:event.clientX,width:visibleTreeWidth};}
 function moveTreeResize(event){const drag=treeDrag.current;if(drag?.id===event.pointerId)setTreeWidth(clampStorageTreeWidth(drag.width+event.clientX-drag.x,treeAvailable));}
 function keyTreeResize(event){let next;const step=event.shiftKey?48:16;if(event.key==='ArrowLeft')next=visibleTreeWidth-step;else if(event.key==='ArrowRight')next=visibleTreeWidth+step;else if(event.key==='Home')next=treeBounds.min;else if(event.key==='End')next=treeBounds.max;else return;event.preventDefault();setTreeWidth(clampStorageTreeWidth(next,treeAvailable));}
 const [tool,setTool]=useState(restored.tool??null),[status,setStatus]=useState(restored.status??null),[path,setPath]=useState(restored.path??''),[data,setData]=useState(restored.data??null),[nodeId,setNodeId]=useState(restored.nodeId??'0'),[layout,setLayout]=useState(restored.layout??'map'),[query,setQuery]=useState(restored.query??''),[kind,setKind]=useState(restored.kind??''),[minimum,setMinimum]=useState(restored.minimum??104857600),[customSize,setCustomSize]=useState(restored.customSize??null),[age,setAge]=useState(restored.age??0),[folders,setFolders]=useState(restored.folders??{}),[expanded,setExpanded]=useState(restored.expanded??new Set()),[history,setHistory]=useState(restored.history??{entries:[{id:'0',directory:true}],cursor:0}),[offset,setOffset]=useState(restored.offset??0),[selected,setSelected]=useState(new Set()),[clipboard,setClipboard]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(restored.notice??''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[dialog,setDialog]=useState(null),[trash,setTrash]=useState([]),[hover,setHover]=useState(null),[menu,setMenu]=useState(null),[refresh,setRefresh]=useState(0),[transfer,setTransfer]=useState(restored.transfer??null),[size,setSize]=useState({w:800,h:440}),[mapTransition,setMapTransition]=useState(null),[navigating,setNavigating]=useState(false);
 const [aggregateView,setAggregateView]=useState(null);
 const [switching,setSwitching]=useState(false),[folderLoading,setFolderLoading]=useState(new Set());
 const busyRef=useRef(busy);busyRef.current=busy;
 const scopeRevision=useRef(0),scopeActivation=useRef(false),pageEpoch=useRef(0),mapRequests=useRef(new Map());
 const resultPages=useRef(new Map()),mapPages=useRef(new Map()),navigationRevision=useRef(0),navigationResult=useRef(null),outPortal=useRef(),inPortal=useRef();
 const tilePalettes=useRef({}),tileLayouts=useRef(new WeakMap()),folderRequests=useRef(new Map()),folderCache=useRef(restored.folders||{}),generation=useRef(0),requestRevision=useRef(0),stage=useRef(),content=useRef(),transition=useRef(null),animation=useRef(null),hoverId=useRef(null),tooltipNode=useRef(null),contextRef=useRef(),statusRef=useRef(),toolRef=useRef();toolRef.current=tool;statusRef.current=status;
 const preference=useSyncExternalStore(subscribeReducedMotion,reducedMotion),statusResource=useMemo(()=>storageStatusResource(deviceId),[deviceId]);
 const snapshot=status?.snapshot,snapshotId=snapshot?.id,job=status?.job,preparation=status?.preparation;
 const records=useMemo(()=>{
  const scopes=status?.records?.length?status.records:snapshot?[snapshot]:[];
  const names=scopes.map(({root})=>isDiskRoot(root)?root:root.replace(/[\\/]+$/,'').split(/[\\/]/).at(-1)||root);
  return scopes.map((record,index)=>({...record,name:names.indexOf(names[index])===names.lastIndexOf(names[index])?names[index]:record.root}));
 },[status?.records,snapshot]);
 const [recycleAction,setRecycleAction]=useState(null),[recycleError,setRecycleError]=useState(''),[recycleSelection,setRecycleSelection]=useState(new Set()),[optimistic,setOptimistic]=useState([]),[puffs,setPuffs]=useState([]);
 const optimisticSerial=useRef(0),puffTimer=useRef(null),seenCleanup=useRef(new Set()),cleanupItems=useRef(new Map()),cleanupMotion=useRef(null),tileAnimations=useRef(new Set()),silentView=useRef(null);
 const viewKey=JSON.stringify([snapshotId,tool,nodeId,layout,query,kind,minimum,age,offset,aggregateView?.ids]);
 const viewRef=useRef(viewKey);viewRef.current=viewKey;
 const cleanupPaths=useMemo(()=>optimistic.flatMap(entry=>entry.items??[]),[optimistic]);
 const cleanup=useSyncExternalStore(cleanupJobs.subscribe,cleanupJobs.getSnapshot);
 const deviceCleanup=useMemo(()=>(Array.isArray(cleanup.data)?cleanup.data:[]).filter(task=>task.deviceId===deviceId),[cleanup.data,deviceId]);
 const hiddenIds=useMemo(()=>new Set([...optimistic.filter(task=>task.snapshot===snapshotId).flatMap(task=>task.ids),...deviceCleanup.filter(task=>task.action==='move'&&task.snapshot===snapshotId&&isActiveTask(task)).flatMap(task=>task.targets)]),[optimistic,deviceCleanup,snapshotId]);
 const recyclingIds=new Set([...(recycleAction?.ids??[]),...deviceCleanup.filter(task=>task.action!=='move'&&isActiveTask(task)).flatMap(task=>task.targets)]);
 const recycleJob=deviceCleanup.find(task=>task.id===recycleAction?.job);
 const deleteJob=recycleAction?.name==='delete'?recycleJob:deviceCleanup.find(task=>task.action==='delete'&&isActiveTask(task));
 const deleting=recycleAction?.name==='delete'||Boolean(deleteJob);
 const deleteProgress=deleteJob&&isActiveTask(deleteJob)?cleanupJobProgress(deleteJob):deleteJob?.status==='completed'?100:null;
 const deleteLabel=t(deleteJob?.phase==='checking'?'正在检查回收项目':'正在删除回收项目');
 const selectableTrash=trash.filter(item=>!recyclingIds.has(item.id)),selectedTrash=selectableTrash.filter(item=>recycleSelection.has(item.id));
 const mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;clearTimeout(puffTimer.current);stopCleanupMotion();}},[]);
 useEffect(()=>{
  const terminal=deviceCleanup.filter(task=>!isActiveTask(task));
  const settled=terminal.filter(task=>!seenCleanup.current.has(task.id));
  const own=terminal.filter(task=>optimistic.some(entry=>entry.job===task.id)||cleanupItems.current.has(task.id));
  if(!settled.length&&!own.length)return;
  settled.forEach(task=>seenCleanup.current.add(task.id));
  const changed=[...new Set([...settled,...own])].filter(task=>task.action!=='delete'&&(task.succeeded>0||task.status==='completed'));
  const affected=changed.map(task=>{
   const items=cleanupItems.current.get(task.id)??optimistic.find(entry=>entry.job===task.id)?.items;
   const failures=new Set(task.failures?.map(item=>item.id));
   return {snapshot:task.snapshot,items:items?.filter(item=>task.targets.includes(item.id)&&!failures.has(item.id)),move:task.action==='move'};
  });
  for(const task of [...settled,...own])cleanupItems.current.delete(task.id);
  const moved=affected.filter(change=>change.move).flatMap(change=>(change.items??[]).map(item=>({...item,snapshot:change.snapshot})));
  if(own.length||affected.length){
   captureCleanupMotion();
   if(moved.length)setData(old=>pruneMovedItems(old,moved,status?.isLocal));
   if(own.length)setOptimistic(old=>old.filter(entry=>!own.some(task=>task.id===entry.job)));
  }
  if(affected.length){
   const touches=page=>page&&affected.some(change=>change.items?.length?change.items.some(item=>cleanupPathsOverlap(page.node.path,item.path,status?.isLocal)):!change.snapshot||page.snapshotId===change.snapshot);
   const removed=node=>node&&moved.some(item=>item.directory&&cleanupPathsOverlap(node.path,item.path,status?.isLocal,true));
   const desiredDepths=new Map(Object.entries(folderCache.current).map(([key,page])=>[key,page.items.length]));
   const pending=[...folderRequests.current];
   pageEpoch.current++;mapRequests.current.clear();folderRequests.current.clear();setFolderLoading(new Set());
   for(const [key,page] of mapPages.current)if(touches(page))mapPages.current.delete(key);
   for(const [key,page] of resultPages.current)if(touches(page))resultPages.current.delete(key);
   if(touches(navigationResult.current?.result))navigationResult.current=null;
   let next={...folderCache.current};
   for(const [key,page] of Object.entries(next))if(removed(page.node))delete next[key];else next[key]=pruneMovedItems(page,moved,status?.isLocal);
   folderCache.current=next;setFolders(next);
   if(active&&tool==='analysis'){
    for(const [key,page] of Object.entries(next))if(touches(page)&&expanded.has(key)){
     loadFolders(page.snapshotId,page.node.id,false,{atLeast:desiredDepths.get(key),quiet:true});
    }
    for(const [key,ticket] of pending)if(expanded.has(key)&&!folderRequests.current.has(key)&&!removed(next[key]?.node))loadFolders(ticket.sid,ticket.id,ticket.append,ticket.options);
   }
   if(touches(data)){
    requestRevision.current++;setLoading(false);
    if(tool==='analysis'&&removed(data.node)){
     const parent=[...(data.crumbs||[])].reverse().find(node=>!removed(node));
     if(parent){
      navigationRevision.current++;setNavigating(false);setNodeId(parent.id);setSelected(new Set());setAggregateView(null);setQuery('');setKind('');setOffset(0);
      setHistory(old=>{const entries=old.entries.filter(node=>!removed(node));const cursor=entries.findLastIndex(node=>node.id===parent.id);return cursor>=0?{entries,cursor}:{entries:[...entries,parent],cursor:entries.length};});
      const cached=next[snapshotId+':'+parent.id];
      setData(cached??{...data,node:parent,crumbs:data.crumbs.filter(node=>!removed(node)),items:[],bytes:0,total:0,offset:0});
      silentView.current=JSON.stringify([snapshotId,tool,parent.id,layout,'','',minimum,age,0,undefined]);
     }
    }else silentView.current=viewKey;
    setRefresh(value=>value+1);
   }
   void statusResource.refresh();
  }
  if(dialog?.type==='recycle'&&!recycleAction)refreshTrash().catch(e=>setError(e.message));
 },[deviceCleanup,optimistic,snapshotId,dialog?.type,recycleAction]);
 useEffect(()=>{
  if(!recycleAction||!recycleJob||isActiveTask(recycleJob))return;
  let current=true;
  refreshTrash().catch(e=>{if(current)setRecycleError(e.message)}).finally(()=>{
   if(!current)return;
   if(recycleJob.error)setRecycleError(recycleJob.error);
   else if(recycleJob.failures?.length)setRecycleError(t("{0} 项未处理，仍保留在回收区。",[recycleJob.failures.length]));
   setRecycleAction(value=>value===recycleAction?null:value);
  });
  return()=>{current=false};
 },[recycleAction,recycleJob?.status]);

 const aggregate=aggregateView?.node===nodeId&&aggregateView?.snapshot===snapshotId?aggregateView:null;
 useEffect(()=>{onToolChange?.(deviceId,tool)},[deviceId,tool,onToolChange]);
 const retainedView=useRef();retainedView.current={tool,status,path,data,nodeId,layout,query,kind,minimum,customSize,age,folders,expanded,history,offset,notice,transfer,treeWidth};
 useEffect(()=>()=>{storageDeviceState.save(deviceId,retainedView.current);generation.current++},[deviceId]);
 useEffect(()=>{storageDeviceState.save(deviceId,retainedView.current)},[deviceId,tool,path,layout,query,kind,minimum,customSize,age,treeWidth,nodeId,offset,expanded,history,snapshotId]);
 const call=(method,params={},timeout)=>native.request(method,{deviceId,...params},timeout??(method==='storage.query'?300000:undefined));
 useLayoutEffect(()=>{const node=treeLayout.current;if(!node)return;const update=()=>{const width=node.getBoundingClientRect().width;if(width>0)setTreeAvailable(width)};update();const observer=new ResizeObserver(update);observer.observe(node);return()=>observer.disconnect()},[tool,!!snapshotId]);
 useLayoutEffect(()=>{releaseTreePointer();return releaseTreePointer},[active,tool]);
 function stopCleanupMotion(){
  cleanupMotion.current=null;tileAnimations.current.forEach(item=>item.cancel());tileAnimations.current.clear();
 }
 function captureCleanupMotion(delay=0){
  if(!active||layout!=='map'||tool!=='analysis'||settings.reduced||preference||!content.current?.classList.contains('settled'))return;
  cleanupMotion.current={rects:captureStorageTiles(content.current),view:viewKey,delay};
 }
 function resetTransition(){
  animation.current?.cancel();animation.current=null;transition.current=null;setMapTransition(null);
  stopCleanupMotion();clearTimeout(puffTimer.current);setPuffs(old=>old.length?[]:old);
 }
 const focusTicket=useSyncExternalStore(storageTaskFocus.subscribe,()=>storageTaskFocus.read(deviceId));
 useEffect(()=>{if(!active||!focusTicket)return;resetTransition();setTool('analysis');setNotice('');storageTaskFocus.consume(deviceId,focusTicket)},[active,deviceId,focusTicket]);
 useEffect(()=>{
  generation.current++;scopeRevision.current++;navigationRevision.current++;folderRequests.current.clear();setFolderLoading(new Set());setNavigating(false);setSwitching(false);resetTransition();if(!active)return;
  let alive=true;const rev=generation.current;
  const update=()=>{const state=statusResource.getSnapshot();if(!alive||rev!==generation.current)return;
   if(state.error){setError(state.error.message);return}const next=state.data;if(!next)return;
   setStatus(old=>{const sameRestoredSnapshot=next.snapshot?.id&&next.snapshot.id===restoredSnapshot.current;restoredSnapshot.current=null;if(next.snapshot?.id!==old?.snapshot?.id&&!sameRestoredSnapshot){navigationRevision.current++;setNavigating(false);resetTransition();const sid=next.snapshot?.id,ready=sid&&navigationResult.current?.snapshotId===sid?navigationResult.current:null;const node=ready?.result.node??{id:'0',directory:true};setData(ready?.result??(toolRef.current==='analysis'?mapPages.current.get(sid+':0'):null)??null);setNodeId(node.id);setOffset(0);setSelected(new Set());setAggregateView(null);if(ready){setQuery('');setKind('')}setExpanded(current=>sid?new Set([...current,sid+':0']):current);setHistory({entries:ready?.result.crumbs?.length?ready.result.crumbs:[node],cursor:Math.max(0,(ready?.result.crumbs?.length??1)-1)})}return next});setPath(p=>p||next.snapshot?.root||next.job?.root||'');
  };const off=statusResource.subscribe(update);update();
  return()=>{alive=false;off();resetTransition()};
 },[deviceId,statusResource,active]);
 // A viewed graph gets an explicit lease. Status polling elsewhere must never pin it.
 useEffect(()=>{
  let visible=true,changed=false,alive=true;const controller=new AbortController();
  const refresh=()=>native.request('storage.lease',{deviceId,active:active&&visible&&(tool==='analysis'||tool==='large')}).catch(()=>{});
  const off=native.subscribe(value=>{changed=true;visible=value===true;refresh()},'window-telemetry');
  native.request('window.telemetry',{}, {signal:controller.signal}).then(value=>{if(alive&&!changed){visible=value===true;refresh()}}).catch(()=>{});
  refresh();const timer=setInterval(refresh,15000);
  return()=>{alive=false;controller.abort();off();clearInterval(timer);native.request('storage.lease',{deviceId,active:false}).catch(()=>{})};
 },[active,tool,deviceId]);
 useEffect(()=>{if(preference||settings.reduced)resetTransition()},[preference,settings.reduced]);
 useEffect(()=>{scopeRevision.current++;setSwitching(false);setHover(null);setMenu(null);if(!active)resetTransition();document.documentElement.dataset.storageTool=active&&tool?'open':'closed';return()=>{document.documentElement.dataset.storageTool='closed'}},[active,tool]);
 useEffect(()=>{
  if(!active||!tool||!snapshotId)return;const revision=++requestRevision.current,rev=generation.current,key=JSON.stringify([snapshotId,tool,nodeId,query,kind,minimum,age,offset,refresh,aggregate?.ids]);let cancelled=false;
  const cached=navigationResult.current;if(cached&&cached.snapshotId===snapshotId&&cached.nodeId===nodeId&&tool==='analysis'&&!query&&!kind&&!aggregate&&offset===0){navigationResult.current=null;rememberPage(key,cached.result);setData(cached.result);setLoading(false);return;}
  const quiet=silentView.current===viewKey;silentView.current=null;
  const plain=tool==='analysis'&&!query&&!kind&&!aggregate&&offset===0;const known=resultPages.current.get(key)||(plain&&mapPages.current.get(snapshotId+':'+nodeId));if(known){if(quiet)captureCleanupMotion();setData(known);setLoading(false);return;}
  const timer=setTimeout(async()=>{if(!quiet)setLoading(true);try{const result=plain?await mapPage(nodeId):await call('storage.query',{snapshotId,nodeId,mode:tool==='large'?'large':'tree',query,kind,minBytes:tool==='large'?storageQueryMinimum(minimum):0,olderThanDays:tool==='large'?age:0,offset,excludeIds:aggregate?.ids});if(cancelled||revision!==requestRevision.current||rev!==generation.current||viewRef.current!==viewKey&&quiet)return;
   rememberPage(key,result);if(quiet)captureCleanupMotion();setData(result);
   if(tool==='analysis'&&!query&&!kind&&!aggregate&&offset===0)cacheMapPage(result);
   if(!quiet){setError('');setSelected(new Set())}
  }catch(e){if(!cancelled&&rev===generation.current&&!quiet&&!e.stale){setError(e.message);resetTransition()}}finally{if(!cancelled&&revision===requestRevision.current)setLoading(false)}},query&&!quiet?150:0);
  return()=>{cancelled=true;clearTimeout(timer);if(revision===requestRevision.current)setLoading(false)};
 },[deviceId,active,tool,snapshotId,nodeId,query,kind,minimum,age,offset,refresh,aggregate]);
 const {jobs:fileJobs}=useFileTransfers(Boolean(transfer&&isActiveTransfer(transfer.status)));
 useEffect(()=>{if(!transfer||!isActiveTransfer(transfer.status))return;const next=fileJobs.find(job=>job.id===transfer.id);if(!next||next===transfer)return;setTransfer(next);if(!isActiveTransfer(next.status))setNotice(next.status==='completed'?'复制完成，重新扫描可查看新文件':next.error||'复制任务已结束');},[transfer,fileJobs]);
 useLayoutEffect(()=>{const node=stage.current;if(!node)return;let previous=null;const observer=new ResizeObserver(entries=>{const rect=entries[0].contentRect,next={w:rect.width,h:rect.height};if(previous&&(Math.abs(next.w-previous.w)>.5||Math.abs(next.h-previous.h)>.5)&&(transition.current||tileAnimations.current.size||cleanupMotion.current))resetTransition();previous=next;setSize(next);setHover(null)});observer.observe(node);return()=>observer.disconnect()},[tool,layout,!!snapshotId]);
 useLayoutEffect(()=>{
  const pending=mapTransition;if(!pending||!content.current||!stage.current)return;
  animation.current=animateDirectoryTransition({content:content.current,stage:stage.current,shade:content.current.nextElementSibling,pending,outgoing:outPortal.current,incoming:inPortal.current,onComplete:()=>{if(transition.current===pending){transition.current=null;animation.current=null;setMapTransition(null)}}});
  return()=>{animation.current?.cancel();animation.current=null;};
 },[mapTransition]);
 useDismissableLayer({open:Boolean(menu),refs:[contextRef],onDismiss:()=>setMenu(null)});
 useEffect(()=>{if(!menu)return;const dismiss=()=>setMenu(null);window.addEventListener('resize',dismiss);return()=>window.removeEventListener('resize',dismiss)},[menu]);
 async function action(work){setBusy(true);setError('');const rev=generation.current;try{await work()}catch(e){if(rev===generation.current)setError(e.message)}finally{if(rev===generation.current)setBusy(false)}}
 async function scan(chosenPath){await action(async()=>{const result=await call('storage.scan',typeof chosenPath==='string'?{path:chosenPath}:chosenPath);setPath(typeof chosenPath==='string'?chosenPath:result.root);setStatus(s=>({...s,job:result}));storageJobs.refresh();setNotice('');setDialog(null)})}
 async function selectRecord(id,node={id:'0',directory:true}){
  if(scopeActivation.current||busy)return false;
  const ticket=++scopeRevision.current,rev=generation.current,epoch=pageEpoch.current;
  if(id===snapshotId){setSwitching(false);return tool==='analysis'?navigate(node,true,null,'tree'):true;}
  const inAnalysis=tool==='analysis';setError('');setMenu(null);setHover(null);
  const timer=setTimeout(()=>{if(ticket===scopeRevision.current&&rev===generation.current)setSwitching(true)},160);
  try{
   const page=inAnalysis?(mapPages.current.get(id+':'+node.id)??await mapPage(node.id,id)):null;
   if(ticket!==scopeRevision.current||rev!==generation.current||toolRef.current!==tool||busyRef.current||pageEpoch.current!==epoch||scopeActivation.current)return false;
   scopeActivation.current=true;
   try{
    const result=await call('storage.select',{id});
    if(rev===generation.current&&toolRef.current===tool&&page&&result.snapshot?.id===id)navigationResult.current={snapshotId:id,nodeId:node.id,result:page};
    statusResource.publish(result);
    if(rev===generation.current)setPath(result.snapshot?.root||'');
    return result.snapshot?.id===id;
   }finally{scopeActivation.current=false;}
  }catch(e){if(ticket===scopeRevision.current&&rev===generation.current)setError(e.message);return false;}
  finally{clearTimeout(timer);if(ticket===scopeRevision.current&&rev===generation.current)setSwitching(false);}
 }
 async function control(actionName){await action(async()=>{const result=await call('storage.control',{id:job.id,action:actionName});setStatus(s=>({...s,job:result}))})}
 function rememberPage(key,result){const pages=resultPages.current;pages.delete(key);pages.set(key,result);while(pages.size>12)pages.delete(pages.keys().next().value);}
 function cacheMapPage(result){if(!result?.node)return;const key=result.snapshotId+':'+result.node.id;mapPages.current.delete(key);mapPages.current.set(key,result);while(mapPages.current.size>24)mapPages.current.delete(mapPages.current.keys().next().value);}
 function mapPage(id,sid=snapshotId){
  const key=sid+':'+id,cached=mapPages.current.get(key);if(cached)return Promise.resolve(cached);
  const existing=mapRequests.current.get(key);if(existing)return existing;
  const epoch=pageEpoch.current;
  const pending=call('storage.query',{snapshotId:sid,nodeId:id,mode:'tree',offset:0}).then(result=>{
   if(result.snapshotId!==sid||result.node.id!==id)throw new Error(tr('扫描结果已更新，请重新选择项目'));
   if(pageEpoch.current!==epoch){const error=new Error('Stale storage page');error.stale=true;throw error;}cacheMapPage(result);return result;
  }).finally(()=>{if(mapRequests.current.get(key)===pending)mapRequests.current.delete(key)});
  mapRequests.current.set(key,pending);return pending;
 }
 const warmScopes=JSON.stringify(records.map(record=>record.id).filter(id=>id!==snapshotId));
 useEffect(()=>{
  if(!active||tool!=='analysis'||!snapshotId)return;
  let stopped=false;const ids=JSON.parse(warmScopes).slice(0,12);
  const timer=setTimeout(async()=>{for(const sid of ids){if(stopped)return;try{await mapPage('0',sid)}catch{} }},200);
  return()=>{stopped=true;clearTimeout(timer)};
 },[active,tool,snapshotId,warmScopes,refresh]);
 async function navigate(node,record=true,travelIndex=null,sourceKind='tile'){
  if(!node?.directory||navigating)return false;if(node.id===nodeId)return true;setMenu(null);setHover(null);resetTransition();requestRevision.current++;
  const rev=generation.current,nav=++navigationRevision.current,from=data,sid=snapshotId;
  setNavigating(true);setError('');
  try{
   const target=await mapPage(node.id);if(rev!==generation.current||nav!==navigationRevision.current||statusRef.current?.snapshot?.id!==sid)return false;
   let pending=null;
   if(tool==='analysis'&&layout==='map'&&stage.current&&from&&!settings.reduced&&!preference){
    if(sourceKind==='tree'){pending={direction:'tree',layouts:{before:tilesFor(from),after:tilesFor(target)}};transition.current=pending;setMapTransition(pending);}else{
    const common=commonStorageDirectory(from,target);const parent=common===from.node.id?from:common===target.node.id?target:common?await mapPage(common):null;
    if(rev!==generation.current||nav!==navigationRevision.current)return false;
    const source=stage.current.querySelector(`[data-tile="${CSS.escape(node.id)}"]`),stageRect=stage.current.getBoundingClientRect(),sourceRect=source?.getBoundingClientRect();
    const parentTiles=tilesFor(parent);
    pending=planStorageNavigation({from,to:target,parent,tiles:parentTiles,actualSource:sourceRect?{x:sourceRect.left-stageRect.left,y:sourceRect.top-stageRect.top,width:sourceRect.width,height:sourceRect.height}:null});
    if(pending){pending.layouts={parent:parentTiles,before:pending.before?tilesFor(from):[],after:pending.after?tilesFor(target):[]};transition.current=pending;setMapTransition(pending);}
    }
   }
   navigationResult.current={snapshotId:sid,nodeId:node.id,result:target};setData(target);setAggregateView(null);setNodeId(node.id);setOffset(0);setQuery('');setKind('');setSelected(new Set());
   if(record)setHistory(h=>({entries:[...h.entries.slice(0,h.cursor+1),node],cursor:h.cursor+1}));else if(travelIndex!==null)setHistory(h=>({...h,cursor:travelIndex}));return true;
  }catch(e){if(rev===generation.current&&!e.stale){setError(e.message);resetTransition();}return false;}
  finally{if(rev===generation.current&&nav===navigationRevision.current)setNavigating(false);}
 }
 const displayData=useMemo(()=>pruneMovedItems(data,cleanupPaths,status?.isLocal,hiddenIds),[data,cleanupPaths,hiddenIds,status?.isLocal]);
 const currentItems=displayData?.items||[],selection=currentItems.filter(n=>selected.has(n.id));
 async function loadFolders(sid,id,append=false,options=null){
  const key=sid+':'+id;if(!sid||folderRequests.current.has(key)||folderCache.current[key]&&!append&&!options?.quiet)return;
  const ticket={sid,id,append,options};folderRequests.current.set(key,ticket);const rev=generation.current,epoch=pageEpoch.current;
  const valid=()=>rev===generation.current&&epoch===pageEpoch.current&&folderRequests.current.get(key)===ticket;
  if(!options?.quiet)setFolderLoading(old=>new Set([...old,key]));
  const queryPage=offset=>call('storage.query',{snapshotId:sid,nodeId:id,mode:'tree',offset});
  try{const old=folderCache.current[key],result=append?await queryPage(old?.items.length||0):await mapPage(id,sid);
   if(!valid())return;
   const items=append?[...(old?.items||[]),...result.items]:[...result.items];
   while(options?.quiet&&items.length<options.atLeast&&items.length<result.total){
    const more=await queryPage(items.length);if(!valid())return;if(!more.items.length)break;items.push(...more.items);
   }
   const next={...result,items};
   const entries=new Map(Object.entries(folderCache.current));entries.delete(key);entries.set(key,next);while(entries.size>32)entries.delete(entries.keys().next().value);
   folderCache.current=Object.fromEntries(entries);setFolders(folderCache.current);
  }catch(e){if(valid()&&!options?.quiet)setError(e.message)}finally{if(folderRequests.current.get(key)===ticket){folderRequests.current.delete(key);if(rev===generation.current)setFolderLoading(old=>{const next=new Set(old);next.delete(key);return next})}}
 }
 useEffect(()=>{if(!active||tool!=='analysis'||!snapshotId)return;const ids=['0',...(data?.snapshotId===snapshotId?data.crumbs.map(n=>n.id):[])];setExpanded(old=>new Set([...old,...ids.map(id=>snapshotId+':'+id)]));new Set(ids).forEach(id=>loadFolders(snapshotId,id));},[active,tool,snapshotId,data?.node.id,refresh]);
 function travel(delta){const i=history.cursor+delta;if(i>=0&&i<history.entries.length)navigate(history.entries[i],false,i)}
 function folderRow(n,depth,scope){
  const root=depth===0,currentScope=scope.id===snapshotId,key=scope.id+':'+n.id,branch=folders[key];
  const shownNode=pruneMovedNode(root&&branch?.node?branch.node:n,cleanupPaths,status?.isLocal);
  const expandable=n.directory&&(!branch||branch.total>0),isExpanded=expandable&&expanded.has(key);
  const Icon=root?(isDiskRoot(scope.root)?HardDrive:FolderOpen):n.directory?FolderOpen:File;
  const open=async()=>{if(root||n.directory)return selectRecord(scope.id,n);if(currentScope)setDialog({type:'detail',item:n});else if(await selectRecord(scope.id))setDialog({type:'detail',item:n});};
  return <React.Fragment key={key}>
  <div className={'storage-tree-row'+(currentScope&&nodeId===n.id?' active':'')} data-tree-node={currentScope?n.id:undefined} style={{paddingLeft:Math.min(depth,6)*10}}>
   {tr(expandable?<button className="storage-tree-toggle" aria-label={tr((isExpanded?'收起 ':'展开 ')+n.name)} aria-expanded={isExpanded} onClick={()=>{setExpanded(old=>{const next=new Set(old);isExpanded?next.delete(key):next.add(key);return next});if(!isExpanded)loadFolders(scope.id,n.id)}}>{tr(isExpanded?<ChevronDown size={13}/>:<ChevronRight size={13}/>)}</button>:<span className="storage-tree-toggle-spacer" aria-hidden="true"/>)}
   <button type="button" className="storage-tree-folder" aria-current={currentScope&&nodeId===n.id?'true':undefined} onClick={open} title={n.path} aria-label={tr(root?scanRecordLabel(scope.root):(n.directory?'文件夹 ':'文件 ')+n.name)}><Icon size={17} aria-hidden="true"/><span className="control-label">{n.name}</span>{Number.isFinite(shownNode.bytes)&&<small className="control-label">{tr(bytesText(shownNode.bytes))}</small>}</button>
  </div>
  {tr(isExpanded&&!branch&&folderLoading.has(key)&&<div className="storage-tree-loading" role="status">{t("正在读取…")}</div>)}
  {tr(isExpanded&&branch?.items.filter(child=>!(currentScope&&hiddenIds.has(child.id))&&!cleanupPaths.some(item=>item.path&&cleanupPathsOverlap(child.path,item.path,status?.isLocal,true))).map(child=>folderRow(child,depth+1,scope)))}
  {tr(isExpanded&&branch&&branch.total>branch.items.length&&<button className="storage-tree-more" onClick={()=>loadFolders(scope.id,n.id,true)}><span className="control-label">{t("显示更多…")}</span></button>)}
 </React.Fragment>}

 function tilesFor(result){
  if(!result)return [];
  let entry=tileLayouts.current.get(result);
  if(!entry||entry.w!==size.w||entry.h!==size.h){
   entry={w:size.w,h:size.h,tiles:storageTiles(result,size.w,size.h,tilePalettes.current)};
   tileLayouts.current.set(result,entry);
  }
  return entry.tiles;
 }
 const tiles=tilesFor(displayData),other=tiles.find(tile=>tile.aggregate);
 useLayoutEffect(()=>{
  const pending=cleanupMotion.current;if(!pending)return;
  cleanupMotion.current=null;
  if(pending.view!==viewKey||!content.current?.classList.contains('settled')||settings.reduced||preference)return;
  const animations=animateStorageTiles(content.current,pending,tileAnimations.current);
  for(const anim of animations){tileAnimations.current.add(anim);anim.finished.catch(()=>{}).finally(()=>tileAnimations.current.delete(anim));}
 });
 function showFileList(){resetTransition();setHover(null);setOffset(0);setData(null);setLoading(true);setAggregateView({node:nodeId,snapshot:snapshotId,ids:tiles.filter(tile=>!tile.aggregate).map(tile=>tile.id)});setLayout('list')}
 function showMap(){resetTransition();setOffset(0);if(aggregate){setData(mapPages.current.get(snapshotId+':'+nodeId)||null);setAggregateView(null)}setLayout('map')}
 function mapTiles(items,decorative=false){return items.map(n=>{
  const rect=storageTileRect(n),type=tileTypography(rect.width,rect.height,n.name),short=Math.min(rect.width,rect.height);
  if(short<1)return null;
  const glyph=n.directory?<FolderOpen size={type.icon}/>:<File size={type.icon}/>;
  const shape=short<9?' micro':(rect.width>=72&&rect.height>=24&&n.directory?' directory-mark':'');
  const Tag=decorative?'div':'button';
  const label=(n.aggregate?n.name:(n.directory?'文件夹 ':'文件 ')+n.name)+' · '+bytesText(n.bytes)+(n.aggregate?' · '+n.aggregateCount.toLocaleString(locale())+' 项':'');
  const interaction=decorative?{}:{type:'button',tabIndex:mapTransition?-1:0,'aria-label':label,onClick:e=>{
   if(mapTransition||navigating)return;
   if(n.aggregate)showFileList();else if(n.directory&&!e.ctrlKey&&!e.metaKey)navigate(n);else toggle(n,e.ctrlKey||e.metaKey);
  },onContextMenu:e=>!mapTransition&&!n.aggregate&&itemMenu(e,n),onPointerMove:e=>!mapTransition&&tooltip(e,n),onFocus:e=>!mapTransition&&tooltip(e,n),onBlur:()=>setHover(null)};
  return <Tag key={n.id} data-tile={n.id} className={'storage-tile color-'+(n.color||tileColor(n))+(n.directory?' directory':' file')+shape+(!decorative&&selected.has(n.id)?' selected':'')}
   style={{left:rect.x,top:rect.y,width:rect.width,height:rect.height,padding:short<24?0:type.pad,borderRadius:Math.min(22,short*.2)}} {...interaction}>
   {tr((type.showIcon||type.showName||type.showValue)&&<span className="storage-tile-content">{tr(type.showIcon&&glyph)}{type.showName&&<span className="storage-tile-name" style={{fontSize:type.label}}>{n.name}</span>}{tr(type.showValue&&<span className="storage-tile-value" style={{fontSize:type.value}}>{tr(bytesText(n.bytes))}</span>)}{tr(n.aggregate&&type.showValue&&rect.height-type.pad*2>=130&&<span className="storage-tile-count">{tr(n.aggregateCount.toLocaleString(locale()))}{t(" 项")}</span>)}</span>)}
   {tr(!n.aggregate&&rect.width>130&&rect.height>155&&<span className="storage-tile-kind">{tr(n.directory?'文件夹':'文件')}</span>)}
  </Tag>
 })}
 function portal(entry,ref,direction){
  if(!entry)return null;
  const type=tileTypography(entry.rect.width,entry.rect.height,entry.source.name);
  return <div ref={ref} aria-hidden="true" className={'storage-map-portal color-'+entry.color} data-direction={direction} data-map-node={entry.result.node.id}>
   <div className="storage-portal-content" style={{width:size.w,height:size.h}}>{tr(mapTiles(mapTransition.layouts[direction==='in'?'after':'before'],true))}</div>
   <div className="storage-portal-face" style={{'--portal-name-size':type.label+'px','--portal-value-size':type.value+'px'}}>{tr(type.showIcon&&<FolderOpen size={type.icon}/>)} {type.showName&&<strong>{entry.source.name}</strong>}{tr(type.showValue&&<b>{tr(bytesText(entry.source.bytes))}</b>)}</div>
  </div>
 }
 function toggle(n,multiple=true){setSelected(old=>{const next=multiple?new Set(old):new Set();if(next.has(n.id))next.delete(n.id);else next.add(n.id);return next})}
 function copy(items=selection){if(!items.length)return;setClipboard({deviceId,snapshotId,ids:items.map(n=>n.id),names:items.map(n=>n.name)});setNotice(`已复制 ${items.length} 项`);setMenu(null)}
 async function paste(){if(!clipboard||clipboard.deviceId!==deviceId||clipboard.snapshotId!==snapshotId){setClipboard(null);setNotice('扫描已更新，请重新复制');return}await action(async()=>{const plan=await call('storage.copy',{snapshotId,ids:clipboard.ids,targetId:nodeId},120000);setDialog({type:'copy',plan})})}
 async function askTrash(items=selection){
  const eligible=items.filter(item=>!item.aggregate&&!hiddenIds.has(item.id));if(!eligible.length)return;
  const ids=eligible.map(item=>item.id),key=++optimisticSerial.current,rev=generation.current;
  setMenu(null);setHover(null);setSelected(new Set());setError('');
  captureCleanupMotion(66);
  if(!settings.reduced&&!preference){
   const positions=tiles.filter(tile=>ids.includes(tile.id)).slice(0,10).map(tile=>{const rect=storageTileRect(tile);return {x:rect.x+rect.width/2,y:rect.y+rect.height/2,folder:tile.directory};});
   if(positions.length){clearTimeout(puffTimer.current);setPuffs(old=>[...old,...positions.map((point,i)=>({...point,key:key+'-'+i}))].slice(-20));puffTimer.current=setTimeout(()=>setPuffs([]),540);}
  }
  setOptimistic(old=>[...old,{key,ids,items:eligible,snapshot:snapshotId}]);
  try{
   const task=await call('storage.trash',{snapshotId,ids});
   if(mounted.current){cleanupItems.current.set(task.id,eligible);setOptimistic(old=>old.map(entry=>entry.key===key?{...entry,job:task.id}:entry));}
   cleanupJobs.refresh();
  }catch(e){if(mounted.current){if(rev===generation.current){captureCleanupMotion();setError(e.message);}setOptimistic(old=>old.filter(entry=>entry.key!==key));}}
 }
 async function refreshTrash(){const rev=generation.current,entries=await call('storage.trash.list');if(rev!==generation.current)return;setTrash(entries);setRecycleSelection(old=>new Set([...old].filter(id=>entries.some(item=>item.id===id))))}
 async function showTrash(){await action(async()=>{await refreshTrash();setRecycleSelection(new Set());setDialog({type:'recycle'})})}
 async function changeTrash(actionName,items){
  if(!items.length||recycleAction)return;
  const ids=items.map(item=>item.id),pending={name:actionName,ids};
  setRecycleAction(pending);setDialog(actionName==='delete'?{type:'recycle'}:null);setRecycleSelection(new Set());setError('');setRecycleError('');
  try{
   const task=await call('storage.trash.'+actionName,{ids,confirm:actionName==='delete'});
   if(mounted.current){
    if(actionName==='restore')cleanupItems.current.set(task.id,items);
    setRecycleAction(value=>value===pending?{...pending,job:task.id}:value);
   }
   cleanupJobs.refresh();
  }catch(e){if(mounted.current){setRecycleAction(value=>value===pending?null:value);(actionName==='delete'?setRecycleError:setError)(e.message);}}
 }
 function toggleRecycleItem(id){setRecycleSelection(old=>{const next=new Set(old);next.has(id)?next.delete(id):next.add(id);return next;});}
 function selectAllRecycle(){setRecycleSelection(new Set(selectedTrash.length===selectableTrash.length?[]:selectableTrash.map(item=>item.id)));}
 const confirmTrash=(items,clear=false)=>setDialog({type:'delete',items,clear});
 function tooltip(e,n){const rect=e.currentTarget.getBoundingClientRect(),x=e.clientX||rect.left+rect.width/2,y=e.clientY||rect.top+rect.height/2;if(hoverId.current!==n.id||!tooltipNode.current){hoverId.current=n.id;setHover({n,x,y})}else{tooltipNode.current.style.left=Math.max(12,Math.min(x+14,innerWidth-312))+'px';tooltipNode.current.style.top=Math.max(12,Math.min(y+16,innerHeight-122))+'px'}}
 function itemMenu(e,n){e.preventDefault();setSelected(new Set([n.id]));setHover(null);setMenu({n,x:Math.min(e.clientX,innerWidth-230),y:Math.min(e.clientY,innerHeight-180)})}
 const scanWarnings=snapshot?.partial?[
  snapshot.entryLimitReached?t("旧扫描达到条目上限，只显示已扫描的部分。"):null,
  snapshot.accessDenied>0?t("{0} 个目录因权限不足无法读取。",[snapshot.accessDenied.toLocaleString(locale())]):null,
  snapshot.skipped>0?t("{0} 处路径、链接或系统目录未纳入统计。",[snapshot.skipped.toLocaleString(locale())]):null,
 ].filter(Boolean):[];
 const tableRows=()=> <><div className="storage-table-head" data-optical-anchor><span className="control-label">{t("文件 / 文件夹")}</span>{tool==='large'&&<span className="storage-file-path control-label">{t("路径")}</span>}<span className="control-label">{t("大小")}</span><span className="control-label">{t("修改时间")}</span></div>{tr(currentItems.map(n=><div data-optical-anchor data-ink-center className={'storage-file-row'+(selected.has(n.id)?' selected':'')} key={n.id} onContextMenu={e=>itemMenu(e,n)}><input type="checkbox" checked={selected.has(n.id)} aria-label={tr('选择 '+n.name)} onChange={()=>toggle(n)}/><button type="button" className="storage-file-name" onClick={()=>n.directory?navigate(n):setDialog({type:'detail',item:n})} title={n.path}>{tr(n.directory?<FolderOpen size={19}/>:<File size={19}/>)}<span className="control-label">{n.name}</span></button>{tool==='large'&&<span className="storage-file-path control-label" title={n.path}>{n.path}</span>}<span className="control-label">{tr(bytesText(n.bytes))}</span><time className="control-label">{tr(new Date(n.modified).toLocaleDateString(locale()))}</time></div>))}{tr(!currentItems.length&&!loading&&!isActiveTask(preparation)&&<Empty icon={FolderOpen} title={t("没有符合条件的文件")}/>)}</>;
 const table=()=> <div className={"storage-file-table"+(tool==='large'?' storage-large-table':'')}>{tr(aggregate&&<div className="storage-other-heading"><strong>{t("其他文件")}</strong><Button onClick={showMap}>{t("返回面积图")}</Button></div>)}<div className="storage-table-scroll">{tableRows()}</div><div className="storage-pagination" data-optical-anchor data-ink-center><span className="storage-result-count control-label">{tr(displayData?.total||0)}{t(" 项 · ")}{tr(bytesText(displayData?.bytes||0))}</span>{tr(scanWarnings.length>0&&<Button className="storage-scan-info" title={t("扫描说明")} aria-label={t("扫描说明")} onClick={()=>setDialog({type:'scan-notes'})} icon={Info}>{t("扫描说明")}</Button>)}<div className="storage-page-buttons" data-optical-anchor><Button disabled={offset===0} onClick={()=>setOffset(Math.max(0,offset-200))}>{t("上一页")}</Button><span className="control-label">{tr(Math.floor(offset/200)+1)}</span><Button disabled={offset+200>=(data?.total||0)} onClick={()=>setOffset(offset+200)}>{t("下一页")}</Button></div></div></div>;
 return <section className="storage-tools" data-tool={tool||'monitor'} hidden={!active}>
 <div className="page-heading storage-tool-heading"><div><div className="eyebrow">{tr((device?.isLocal??(deviceId==='local'))?'本机':'SSH')}{device?.host&&' · '+device.host}</div><h1>{t("存储")}</h1></div></div>
 <ToolNavigation actions={tool&&<div className="storage-heading-actions" data-ink-center><Button disabled={busy} onClick={showTrash} icon={RotateCcw}>{t("回收区")}</Button><Button disabled={busy} onClick={()=>{setError('');setDialog({type:'scan'})}} icon={ScanLine}>{t("选择扫描范围")}</Button>{tr(snapshot?.root&&<Button disabled={busy||activeJob(job)} icon={ScanLine} title={tr(snapshot.root)} onClick={()=>scan(snapshot.root)}>{t("重新扫描")}</Button>)}</div>} label={t("存储页面")} items={[["monitor","运行监测"],["analysis","空间分析"],["large","大文件清理"]]} value={tool||'monitor'} onChange={next=>{if(next==='monitor'){resetTransition();setTool(null)}else{resetTransition();setTool(next);setNotice('')}}}>
 <div className="foundation-tool-view" data-tool-view={tool||'monitor'}>
 {tr(!tool?<><StoragePage sample={sample||{}} samples={samples||[]}/>{tr(activeJob(job)&&<div className="storage-inline-task"><ScanLine size={18}/><span>{tr(states[job.status])}{t(" · 已发现 ")}{tr(job.enumerated.toLocaleString())}{t(" 项")}</span><Button onClick={()=>setTool('analysis')}>{t("查看")}</Button></div>)}</>:<>
 {tr(activeJob(job)||job?.status==='failed'||job?.status==='cancelled'?<div className="storage-scan-progress" role="status"><span><i className={activeJob(job)?'running':''}/>{tr(states[job.status])}{tr(job.scopeCount>1&&` · ${job.scopeIndex+1}/${job.scopeCount}`)}{tr(activeJob(job)&&` · ${job.enumerated.toLocaleString()} 项 · ${job.seconds} 秒`)}</span><span title={tr(job.current)}>{tr(job.error||job.current||(job.status==='cancelled'?'已保留上次完整结果':''))}</span><div>{tr(['enumerating','paused'].includes(job.status)&&<Button disabled={busy} onClick={()=>control(job.status==='paused'?'resume':'pause')}>{tr(job.status==='paused'?<Play size={16}/>:<Pause size={16}/>)} {tr(job.status==='paused'?'继续':'暂停')}</Button>)}{tr(activeJob(job)&&<Button disabled={busy} onClick={()=>control('cancel')}>{t("取消扫描")}</Button>)}</div>{tr(activeJob(job)&&<div className={'storage-scan-track '+job.status} role="progressbar" aria-label={tr(states[job.status])} aria-valuetext={tr(job.status==='aggregating'?'正在整理扫描结果':`已扫描 ${job.enumerated.toLocaleString()} 项，${bytesText(job.bytes||0)}`)}><b/></div>)}</div>:null)}
 {tr(snapshot&&<>
 <section className="storage-explorer" aria-label={tr(tool==='analysis'?'磁盘空间分析工作区':'大文件清理工作区')}>
  {tool==='large'&&records.length>1&&<Toolbar label={t("扫描记录")} className="storage-records" data-ink-center>{records.map(record=><Button key={record.id} icon={isDiskRoot(record.root)?HardDrive:FolderOpen} disabled={busy} aria-pressed={record.id===snapshotId} title={record.root} aria-label={scanRecordLabel(record.root)} onClick={()=>selectRecord(record.id)}>{record.name}</Button>)}</Toolbar>}
  <div className="storage-explorer-toolbar">
   {tr(tool==='analysis'?<>
    <PathAddress key={snapshotId} className="storage-address" path={data?.node.path||snapshot.root} crumbs={data?.crumbs||[{id:'0',name:snapshot.root,path:snapshot.root,directory:true}]} label={t("当前路径")} disabled={loading||navigating||Boolean(mapTransition)} before={<div className="storage-nav-buttons"><button aria-label={t("后退")} disabled={history.cursor===0||loading||navigating||Boolean(mapTransition)} onClick={()=>travel(-1)}><ArrowLeft size={18}/></button><button aria-label={t("前进")} disabled={history.cursor>=history.entries.length-1||loading||navigating||Boolean(mapTransition)} onClick={()=>travel(1)}><ArrowRight size={18}/></button><button aria-label={t("返回上一级")} disabled={!data?.node.parent||loading||navigating||Boolean(mapTransition)} onClick={()=>navigate(data.crumbs.at(-2))}><ArrowUp size={18}/></button></div>} onNavigate={async value=>{if(typeof value!=='string')return navigate(value);const rev=generation.current,sid=snapshotId;try{const node=await call('storage.locate',{snapshotId:sid,path:value});if(rev!==generation.current||statusRef.current?.snapshot?.id!==sid)return false;return await navigate(node)}catch(e){if(rev===generation.current)setError(e.message);return false}}}/>

   </>:<div className="storage-large-filters">
    <StorageSizeFilter minimum={minimum} customSize={customSize} onChange={(bytes,custom)=>{if(custom)setCustomSize(custom);setOffset(0);setMinimum(bytes)}}/>
    <ThemedSelect aria-label={t("文件类型")} value={kind} onChange={e=>{setOffset(0);setKind(e.target.value)}}><option value="">{t("全部类型")}</option>{tr(Object.entries(kinds).filter(([k])=>k!=='folder').map(([k,n])=><option key={k} value={k}>{tr(n)}</option>))}</ThemedSelect>
    <ThemedSelect aria-label={t("修改时间")} value={age} onChange={e=>{setOffset(0);setAge(Number(e.target.value))}}>{tr([[0,'全部时间'],[30,'30 天前'],[90,'90 天前'],[180,'180 天前']].map(([v,t])=><option key={v} value={v}>{tr(t)}</option>))}</ThemedSelect>
   </div>)}
   <label className="storage-search"><Search size={17}/><input value={query} placeholder={t("搜索文件")} aria-label={t("搜索文件")} onChange={e=>{resetTransition();setOffset(0);setQuery(e.target.value)}}/>{tr(query&&<button aria-label={t("清除搜索")} onClick={()=>setQuery('')}><X size={14}/></button>)}</label>
  </div>
  <div className="storage-explorer-actions">
   <Toolbar label={t("文件操作")} className="storage-file-actions"><Button disabled={busy||!selection.length} onClick={()=>copy()} icon={Copy}>{t("复制")}</Button><Button disabled={busy||!clipboard||tool==='large'} onClick={paste} icon={ClipboardPaste}>{t("粘贴")}</Button><span className="storage-action-divider"/><Button disabled={busy||!selection.length} onClick={()=>askTrash()} icon={Trash2}>{t("移入回收区")}</Button></Toolbar>
   <div className="storage-view-controls"><span role="status">{tr(isActiveTask(preparation)&&!displayData?preparation.current:loading||navigating||switching?'正在读取…':selection.length?`已选择 ${selection.length} 项`:'')}</span>{tr(tool==='analysis'&&<div className="storage-layout-switch"><button aria-label={t("面积图")} aria-pressed={layout==='map'} onClick={showMap}><LayoutGrid size={18}/></button><button aria-label={t("文件列表")} aria-pressed={layout==='list'} onClick={()=>{resetTransition();setLayout('list')}}><List size={18}/></button></div>)}</div>
  </div>
  {tr(tool==='analysis'?<div ref={treeLayout} className={"storage-analysis-layout"+(treeAvailable<446?" storage-tree-narrow":"")} style={{'--storage-tree-width':visibleTreeWidth+'px'}}>
   <aside id={treeId} className="storage-folder-list" aria-label={t("文件夹目录树")}><div className="storage-folder-title">{t("文件与文件夹")}</div>{records.map(record=>folderRow({id:'0',directory:true,name:record.name,path:record.root,bytes:record.bytes},0,record))}</aside>
   <div className="storage-tree-separator" role="separator" tabIndex={0} aria-label={t("调整文件夹目录树宽度")} aria-orientation="vertical" aria-controls={treeId} aria-valuemin={treeBounds.min} aria-valuemax={treeBounds.max} aria-valuenow={Math.round(visibleTreeWidth)} aria-valuetext={tr(Math.round(visibleTreeWidth)+' 像素')} onPointerDown={beginTreeResize} onPointerMove={moveTreeResize} onPointerUp={releaseTreePointer} onPointerCancel={releaseTreePointer} onLostPointerCapture={releaseTreePointer} onKeyDown={keyTreeResize}/>
   <div className="storage-map-column">
    {tr(layout==='map'?<><div ref={stage} className={'storage-map-stage'+(mapTransition?' animating':'')} aria-busy={Boolean(mapTransition||navigating)} onPointerLeave={()=>setHover(null)}>{tr(mapTransition?.direction==='tree'?<><div ref={content} className="storage-map-content storage-map-tree-in" aria-hidden="true">{tr(mapTiles(mapTransition.layouts.after,true))}</div><div className="storage-map-content storage-map-tree-out" aria-hidden="true">{tr(mapTiles(mapTransition.layouts.before,true))}</div></>:mapTransition?<><div ref={content} className="storage-map-content storage-map-underlay" aria-hidden="true" data-map-node={mapTransition.parent.node.id}>{tr(mapTiles(mapTransition.layouts.parent,true))}</div><div className="storage-map-shade" aria-hidden="true"/>{tr(portal(mapTransition.before,outPortal,'out'))}{tr(portal(mapTransition.after,inPortal,'in'))}</>:<div ref={content} className="storage-map-content settled" data-map-node={data?.node.id}>{tr(mapTiles(tiles))}{tr(puffs.map(puff=><div key={puff.key} className="storage-dash" aria-hidden="true" style={{left:puff.x,top:puff.y}}><div className="storage-dash-cloud"><i/><i/><i/><i/><b/><b/></div><span>{tr(puff.folder?<FolderOpen size={22}/>:<File size={22}/>)}</span></div>))}{tr(!tiles.length&&!puffs.length&&!loading&&!isActiveTask(preparation)&&<Empty icon={FolderOpen} title={t("此处没有可显示的文件")} description={t("尝试文件列表或调整搜索")}/>)}</div>)}</div></>:table())}
   </div>
  </div>:<div className="storage-large-results">{tr(table())}</div>)}
 </section>
 </>)}
 {tr(!snapshot&&!activeJob(job)&&<Empty icon={ChartNoAxesCombined} title={t("还没有扫描结果")} description={t("扫描在后台进行，期间可以继续使用其他页面。")}/>)}
 </>)}
 </div>

 {tr(error&&<div className="storage-message error" role="alert">{tr(error)}<button aria-label={t("关闭错误提示")} onClick={()=>setError('')}><X size={16}/></button></div>)}{tr(notice&&<div className="storage-message" role="status">{tr(notice)}<button aria-label={t("关闭提示")} onClick={()=>setNotice('')}><X size={16}/></button></div>)}
 {tr(transfer&&['queued','running'].includes(transfer.status)&&<div className="storage-inline-task"><Copy size={17}/><span>{t("正在复制 ")}{tr(transfer.filesDone)} / {tr(transfer.files)}{t(" 项 · ")}{tr(bytesText(transfer.done))} / {tr(bytesText(transfer.bytes))}</span><Button onClick={()=>action(()=>call('files.cancel',{id:transfer.id}))}>{t("取消复制")}</Button></div>)}
 {tr(hover&&!dialog&&!menu&&<div ref={tooltipNode} className="storage-tooltip" role="tooltip" style={{left:Math.max(12,Math.min(hover.x+14,innerWidth-312)),top:Math.max(12,Math.min(hover.y+16,innerHeight-122))}}><strong>{hover.n.name}</strong><span>{tr(bytesText(hover.n.bytes))} · {tr((hover.n.bytes/(data?.bytes||1)*100).toFixed(1))}%</span><small>{tr(hover.n.path||'查看文件列表以浏览其余项目')}</small></div>)}
 {tr(menu&&<div ref={contextRef} className="storage-context" role="menu" style={{left:menu.x,top:menu.y}}>{tr(status?.isLocal&&<button role="menuitem" onClick={()=>{const nodeId=menu.n.id;setMenu(null);action(()=>call('storage.reveal',{snapshotId,nodeId}))}}><FolderOpen size={17}/><span className="control-label">{t("在资源管理器中打开")}</span></button>)}<button role="menuitem" onClick={()=>copy([menu.n])}><Copy size={17}/><span className="control-label">{t("复制")}</span></button><button role="menuitem" disabled={!clipboard} onClick={()=>{setMenu(null);paste()}}><ClipboardPaste size={17}/><span className="control-label">{t("粘贴到当前文件夹")}</span></button><button role="menuitem" onClick={()=>askTrash([menu.n])}><Trash2 size={17}/><span className="control-label">{t("移入回收区")}</span></button><button role="menuitem" onClick={()=>{setDialog({type:'detail',item:menu.n});setMenu(null)}}><span className="control-label">{t("查看详情")}</span></button></div>)}
 {tr(dialog?.type==='scan'&&<StorageScanDialog deviceId={deviceId} initialPath={path} busy={busy} blocked={activeJob(job)} submitError={error} onClose={()=>setDialog(null)} onScan={scan}/>)}
 {tr(dialog?.type==='scan-notes'&&<FormDialog title={t("扫描说明")} onClose={()=>setDialog(null)}><ul className="storage-scan-notes">{scanWarnings.map(message=><li key={message}>{message}</li>)}</ul><div className="dialog-actions"><Button onClick={()=>setDialog(null)}>{t("关闭")}</Button></div></FormDialog>)}
 {tr(dialog?.type==='copy'&&<FormDialog title={t("复制到当前文件夹？")} onClose={()=>!busy&&setDialog(null)}><p>{dialog.plan.names.join(', ')} · {tr(bytesText(dialog.plan.bytes))}</p><p>{t("同名文件将保留两份，不覆盖已有文件。")}</p><div className="dialog-actions"><Button disabled={busy} onClick={()=>{call('files.cancel',{id:dialog.plan.id});setDialog(null)}}>{t("取消")}</Button><Button tone="primary" disabled={busy} onClick={()=>action(async()=>{const result=await call('files.start',{id:dialog.plan.id,overwrite:false});setTransfer(result);setDialog(null);await refreshFileTransfers()})}>{t("开始复制")}</Button></div></FormDialog>)}
 {tr(dialog?.type==='recycle'&&<FormDialog title={t("AsterHub 回收区")} wide onClose={()=>setDialog(null)}>
  <div className="storage-recycle-toolbar"><label className="native-setting-check"><input type="checkbox" checked={selectableTrash.length>0&&selectedTrash.length===selectableTrash.length} ref={el=>{if(el)el.indeterminate=selectedTrash.length>0&&selectedTrash.length<selectableTrash.length}} disabled={!selectableTrash.length} onChange={selectAllRecycle}/>{t("全选")}{tr(selectedTrash.length>0&&<span className="storage-recycle-selection" aria-live="polite">{t(" · 已选 {0} 项 · {1}",[selectedTrash.length.toLocaleString(locale()),bytesText(selectedTrash.reduce((size,item)=>size+(Number.isFinite(item.bytes)?item.bytes:0),0))])}</span>)}</label><Button disabled={!selectableTrash.length||recyclingIds.size>0} onClick={()=>confirmTrash(selectableTrash,true)} icon={Trash2}>{t("清空回收区")}</Button></div>
  {deleting&&<div className="storage-recycle-progress"><div className="storage-recycle-progress-title"><span>{deleteLabel}</span>{deleteProgress!==null&&<span>{Math.round(deleteProgress)}%</span>}</div><div className="task-center-progress" role="progressbar" aria-label={deleteLabel} aria-valuemin={0} aria-valuemax={100} aria-valuenow={deleteProgress===null?undefined:Math.round(deleteProgress)} data-indeterminate={deleteProgress===null}><i style={deleteProgress===null?undefined:{width:deleteProgress+'%'}}/></div></div>}
  {recycleError&&<p className="storage-recycle-error" role="alert">{tr(recycleError)}</p>}
  <div className="storage-recycle-list">{tr(trash.map(n=><label key={n.id} className="storage-recycle-item" data-pending={recyclingIds.has(n.id)}><input type="checkbox" aria-label={tr('选择 '+n.name)} disabled={recyclingIds.has(n.id)} checked={recycleSelection.has(n.id)} onChange={()=>toggleRecycleItem(n.id)}/>{tr(n.directory?<FolderOpen size={17}/>:<File size={17}/>)}<span><strong title={n.name}>{n.name}</strong><small title={n.path}>{n.path}</small></span><small>{tr(recyclingIds.has(n.id)?'处理中':bytesText(n.bytes))}</small></label>))}{tr(!trash.length&&<p>{t("回收区为空")}</p>)}</div>
  <div className="dialog-actions"><Button onClick={()=>setDialog(null)}>{t("完成")}</Button><Button disabled={!selectedTrash.length} onClick={()=>changeTrash('restore',selectedTrash)} icon={RotateCcw}>{t("恢复所选")}</Button><Button tone="danger" disabled={!selectedTrash.length} onClick={()=>confirmTrash(selectedTrash)}>{t("删除所选")}</Button></div>
 </FormDialog>)}
 {tr(dialog?.type==='delete'&&<FormDialog title={tr(dialog.clear?'清空回收区？':'永久删除所选项目？')} onClose={()=>setDialog({type:'recycle'})}><p>{t("将从当前设备永久删除 ")}{tr(dialog.items.length)}{t(" 项。此操作无法撤销。")}</p><div className="dialog-actions"><Button onClick={()=>setDialog({type:'recycle'})}>{t("取消")}</Button><Button tone="danger" onClick={()=>changeTrash('delete',dialog.items)}>{t("永久删除")}</Button></div></FormDialog>)}
 {tr(dialog?.type==='detail'&&<FormDialog title={t("文件详情")} onClose={()=>setDialog(null)}><div className="storage-dialog-files"><strong>{dialog.item.name}</strong><span>{dialog.item.path}</span><p>{tr(bytesText(dialog.item.bytes))} · {tr(kinds[dialog.item.kind])}</p><span>{tr(new Date(dialog.item.modified).toLocaleString(locale()))}</span></div><div className="dialog-actions"><Button onClick={()=>{copy([dialog.item]);setDialog(null)}}>{t("复制")}</Button><Button onClick={()=>setDialog(null)}>{t("关闭")}</Button></div></FormDialog>)}
 </ToolNavigation>
 </section>;
}
