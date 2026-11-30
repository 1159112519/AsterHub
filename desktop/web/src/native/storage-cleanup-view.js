function pathKey(path, local){
 if(typeof path!=='string'||!path)return null;
 const windows=local||/^\/[a-z]:\//i.test(path);
 return (windows?path.replaceAll('\\','/').replace(/\/{2,}/g,'/').toLowerCase():path).replace(/\/+$/,'');
}
const within=(path,ancestor)=>path===ancestor||path.startsWith(ancestor+'/');

// Ignore sibling prefixes and preserve the case of POSIX path segments.
export function cleanupPathsOverlap(left,right,local,descendantOnly=false){
 const a=pathKey(left,local),b=pathKey(right,local);
 return a!==null&&b!==null&&(within(a,b)||!descendantOnly&&within(b,a));
}

function movedBelow(path,items,local){
 const descendants=items.filter(item=>item.path&&cleanupPathsOverlap(item.path,path,local,true));
 const unique=new Map(descendants.map(item=>[pathKey(item.path,local),item]));
 return [...unique.values()].filter(item=>![...unique.values()].some(other=>other!==item&&other.directory&&cleanupPathsOverlap(item.path,other.path,local,true)));
}
export function pruneMovedNode(node,items,local){
 if(!node?.directory||!items.length)return node;
 const bytes=movedBelow(node.path,items,local).reduce((sum,item)=>sum+(item.bytes||0),0);
 return bytes?{...node,bytes:Math.max(0,node.bytes-bytes)}:node;
}
export function pruneMovedItems(page,items,local,ids){
 if(!page||(!items.length&&!ids?.size))return page;
 let removedCount=0,removedBytes=0;
 const next=[];
 for(const child of page.items){
  const removed=ids?.has(child.id)||items.some(item=>item.path&&cleanupPathsOverlap(child.path,item.path,local,true)&&(item.directory||cleanupPathsOverlap(item.path,child.path,local,true)));
  if(removed){removedCount++;removedBytes+=child.bytes;continue;}
  const resized=pruneMovedNode(child,items,local);
  removedBytes+=child.bytes-resized.bytes;
  next.push(resized);
 }
 const node=pruneMovedNode(page.node,items,local),crumbs=page.crumbs?.map(crumb=>pruneMovedNode(crumb,items,local));
 return removedCount||removedBytes||node!==page.node||crumbs?.some((crumb,i)=>crumb!==page.crumbs[i])?{...page,node,crumbs,items:next,total:Math.max(0,page.total-removedCount),bytes:Math.max(0,page.bytes-removedBytes)}:page;
}

const cardElements=container=>[...container.querySelectorAll(':scope > [data-tile]')];
const geometry=card=>[card.style.left,card.style.top,card.style.width,card.style.height].join(' ');
export function captureStorageTiles(container){
 return new Map(cardElements(container).map(card=>[card.dataset.tile,{rect:card.getBoundingClientRect(),base:geometry(card),opacity:Number(getComputedStyle(card).opacity)}]));
}

// Pack once. Use measured card bounds for interrupted moves and reflow their
// actual boxes so that labels and icons never get stretched by a scale transform.
export function animateStorageTiles(container,{rects,delay=0},running){
 const cards=cardElements(container);
 if(cards.length===rects.size&&cards.every(card=>rects.get(card.dataset.tile)?.base===geometry(card)))return [];
 for(const animation of running)animation.cancel();
 running.clear();
 const targets=cards.map(card=>card.getBoundingClientRect());
 const animations=[],moves=[];
 cards.forEach((card,index)=>{
  const previous=rects.get(card.dataset.tile),target=targets[index];
  if(!target.width||!target.height)return;
  if(!previous){
   animations.push(card.animate([{opacity:0},{opacity:1}],{duration:125,delay:delay+175,easing:'ease-out',fill:'backwards'}));return;
  }
  const {rect,opacity}=previous,dx=rect.left-target.left,dy=rect.top-target.top;
  const moving=Math.abs(dx)+Math.abs(dy)+Math.abs(rect.width-target.width)+Math.abs(rect.height-target.height)>=.75||opacity<=.99;
  moves.push({card,rect,target,opacity,moving,frames:[]});
 });
 const mix=(a,b,k)=>a+(b-a)*k;
 const axis=(a,b,key,center)=>{
  const distance=Math.abs(a[center]-b[center]),budget=2*Math.max(0,distance-1),size=a[key]+b[key];
  if(size<=budget||!a.moving&&!b.moving)return;
  if(a.moving&&b.moving){const fit=budget/size;a[key]=Math.max(1,a[key]*fit);b[key]=Math.max(1,b[key]*fit);}
  else if(a.moving)a[key]=Math.max(1,budget-b[key]);
  else b[key]=Math.max(1,budget-a[key]);
 };
 // Sample a path once, then let the browser play it. Reserve the crossing
 // space on the axis that requires the least shrink, keeping still cards fixed.
 for(let step=0;step<=8;step++){
  const k=step/8;
  const shape=moves.map(({rect,target,moving})=>({moving,
   x:mix(rect.left+rect.width/2,target.left+target.width/2,k),
   y:mix(rect.top+rect.height/2,target.top+target.height/2,k),
   w:mix(rect.width,target.width,target.width<rect.width?1-(1-k)**2:k**2),
   h:mix(rect.height,target.height,target.height<rect.height?1-(1-k)**2:k**2)
  }));
  if(step&&step<8)for(let i=0;i<shape.length;i++)for(let j=0;j<i;j++){
   const a=shape[i],b=shape[j];
   const x=2*Math.abs(a.x-b.x)/(a.w+b.w),y=2*Math.abs(a.y-b.y)/(a.h+b.h);
   if(x<1&&y<1){if(x>=y)axis(a,b,'w','x');else axis(a,b,'h','y');}
  }
  moves.forEach(({moving,target,frames,opacity},i)=>{
   if(!moving)return;
   const {x,y,w,h}=shape[i];
   const visibility=step&&step<8?Math.min(1,Math.min(w,h)/24):1;
   frames.push({offset:k,width:w+'px',height:h+'px',transform:`translate(${x-w/2-target.left}px,${y-h/2-target.top}px)`,opacity:visibility*mix(opacity,1,k)});
  });
 }
 const timing={duration:265,delay,easing:'cubic-bezier(.22,.75,.25,1)',fill:'backwards'};
 for(const {card,frames} of moves)if(frames.length){
  animations.push(card.animate(frames,timing));
  const kind=card.querySelector('.storage-tile-kind');
  if(kind&&frames.some(frame=>parseFloat(frame.height)<154)){
   animations.push(kind.animate(frames.map(({offset,height})=>({offset,opacity:Math.min(1,Math.max(0,(parseFloat(height)-137)/17))})),timing));
  }
 }
 return animations;
}
