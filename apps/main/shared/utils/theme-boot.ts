import {
  ACTIVE_SITE_THEME,
  DEFAULT_READER_THEME_KEY,
  L2_ROUTE_SURFACES,
  MAIN_PREFERENCES_STORAGE_KEY,
  READER_THEME_SURFACES,
  THEME_PULL_SWITCH_STORAGE_KEY,
  THEME_PULL_SWITCH_STYLE_ID,
} from '../constants/theme.ts';

const buildCompactReaderSurfaceMap = (): Record<string, [string, 'light' | 'dark']> => {
  const map: Record<string, [string, 'light' | 'dark']> = {};
  for (const [key, surface] of Object.entries(READER_THEME_SURFACES)) {
    map[key] = [surface.background, surface.colorScheme];
  }
  return map;
};

/** 生成注入 <head> 的同步防闪烁脚本，在首帧绘制前恢复季节皮肤、L2 壳页底色与拉绳坐标。 */
export const buildThemeBootScript = (): string => {
  const readerSurfacesJson = JSON.stringify(buildCompactReaderSurfaceMap());
  const activeSiteThemeJson = JSON.stringify(ACTIVE_SITE_THEME);
  const defaultReaderKeyJson = JSON.stringify(DEFAULT_READER_THEME_KEY);
  const preferencesKeyJson = JSON.stringify(MAIN_PREFERENCES_STORAGE_KEY);
  const pullRatioKeyJson = JSON.stringify(THEME_PULL_SWITCH_STORAGE_KEY);
  const pullStyleIdJson = JSON.stringify(THEME_PULL_SWITCH_STYLE_ID);

  const mangaBgJson = JSON.stringify(L2_ROUTE_SURFACES.mangaReader.background);
  const searchRootBgJson = JSON.stringify(L2_ROUTE_SURFACES.search.background);
  const searchPageBgJson = JSON.stringify(L2_ROUTE_SURFACES.search.pageBackground);
  const contactPageBgJson = JSON.stringify(L2_ROUTE_SURFACES.contact.pageBackground);

  return [
    '(function(){try{',
    'var d=document.documentElement,ls=window.localStorage;',
    `var raw=ls.getItem(${preferencesKeyJson});`,
    'var p=raw?JSON.parse(raw):null;',
    'var ok=p&&typeof p==="object"&&!Array.isArray(p);',
    `var active=${activeSiteThemeJson};`,
    'var seasonal=!(ok&&p.siteThemeSeasonal===false);',
    'd.dataset.siteTheme=active!=="default"&&seasonal?active:"default";',
    `var ratioRaw=ls.getItem(${pullRatioKeyJson});`,
    'if(ratioRaw!==null){var r=parseFloat(ratioRaw);if(isFinite(r)&&r>=0&&r<=1){',
    'd.dataset.pullSwitchPositioned="1";',
    `var st=document.getElementById(${pullStyleIdJson});`,
    `if(!st){st=document.createElement("style");st.id=${pullStyleIdJson};document.head.appendChild(st);}`,
    'st.textContent=":root{--moelian-pull-switch-x-ratio:"+r.toFixed(4)+"}";',
    '}}',
    'var path=location.pathname.toLowerCase();',
    'var setSurface=function(rootBg,pageBg,scheme){',
    'd.style.setProperty("--moelian-root-bg",rootBg);',
    'd.style.setProperty("--moelian-page-bg",pageBg);',
    'd.style.setProperty("--moelian-color-scheme",scheme);',
    '};',
    'if(path.indexOf("/manga/chapter/")===0){',
    `setSurface(${mangaBgJson},${mangaBgJson},"dark");`,
    '}else if(path.indexOf("/novel/chapter/")===0||path==="/setting"||path==="/setting/"){',
    `var presets=${readerSurfacesJson};`,
    'var key=ok&&typeof p.readerTheme==="string"?p.readerTheme:"";',
    `var chosen=Object.prototype.hasOwnProperty.call(presets,key)?presets[key]:presets[${defaultReaderKeyJson}];`,
    'setSurface(chosen[0],chosen[0],chosen[1]);',
    '}else if(path==="/search"||path==="/search/"||path==="/shelf"||path==="/shelf/"){',
    `setSurface(${searchRootBgJson},${searchPageBgJson},"light");`,
    '}else if(path==="/contact"||path==="/contact/"){',
    `setSurface(${searchRootBgJson},${contactPageBgJson},"light");`,
    '}',
    '}catch(e){}})();',
  ].join('');
};
