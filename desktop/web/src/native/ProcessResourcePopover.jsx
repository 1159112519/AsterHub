import React,{useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {X} from 'lucide-react';
import {IconButton} from '../components';
import {t,useLocale} from '../i18n/index.js';
import {useDismissableLayer} from '../foundation/overlay';
export function ProcessResourcePopover({anchor,title,onClose,children,preferredWidth=450,className=''}){useLocale();
 const panel=useRef(null),source=useRef(anchor),[position,setPosition]=useState(null);source.current=anchor;
 const close=restore=>{onClose();if(restore&&anchor?.isConnected)anchor.focus({preventScroll:true});};
 useDismissableLayer({refs:[panel,source],onDismiss:reason=>close(reason==='escape')});
 useLayoutEffect(()=>{if(!anchor?.isConnected){onClose();return;}
  function place(){const rect=anchor.getBoundingClientRect(),node=panel.current;if(!node)return;const width=Math.min(preferredWidth,innerWidth-32),height=Math.min(node.offsetHeight,innerHeight-96),gap=12;let left=rect.left-width-gap;if(left<16)left=Math.min(innerWidth-width-16,rect.right+gap);const top=Math.max(76,Math.min(rect.top,innerHeight-height-20));setPosition(old=>old&&old.left===left&&old.top===top&&old.width===width?old:{left,top,width});}
  place();const observer=new ResizeObserver(place);observer.observe(panel.current);window.addEventListener('resize',place);window.addEventListener('scroll',place,true);return()=>{observer.disconnect();window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true);};
 },[anchor]);
 return createPortal(<aside ref={panel} role="dialog" aria-modal="false" aria-label={title} className={"process-resource-popover "+className} style={{...position,visibility:position?'visible':'hidden'}}><header><h2>{title}</h2><IconButton icon={X} label={t('关闭进程详情')} onClick={()=>close(true)}/></header><div className="process-resource-popover-body">{children}</div></aside>,document.body);
}
