import React from 'react';
import {t,useLocale} from '../i18n/index.js';
export function SettingsNavigation({children}){
 useLocale();
 return <nav className="settings-navigation" aria-label={t("设置分类")}>{children}</nav>;
}
