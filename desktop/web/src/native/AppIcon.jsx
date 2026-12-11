import React from 'react';
import {AppWindow} from 'lucide-react';
import {pulseIcons} from './pulse-resources';
export function AppIcon({row,size=17}){
 const img=pulseIcons.get(row?.Path);
 return <span className="pulse-app-icon" aria-hidden="true">{img?<img width={size} height={size} alt="" src={img}/>:<AppWindow size={size}/>}</span>;
}
