import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { join, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]), out=resolve(process.argv[3]);
const {planProject}=await import(pathToFileURL(join(root,'extensions/margin-tutor/src/starter.ts')));
const colors=JSON.parse(await readFile(join(root,'extensions/theme-defaults/themes/margin-night.json'),'utf8')).colors;
const ext=JSON.parse(await readFile(join(root,'extensions/margin-tutor/package.json'),'utf8')).contributes;
const css=Object.entries(colors).map(([k,v])=>'--vscode-'+k.replaceAll('.','-')+':'+v+';').join('');
await build({bundle:true,nodePaths:[join(import.meta.dirname,'node_modules')],loader:{'.png':'dataurl','.ttf':'dataurl'},platform:'browser',outdir:out,stdin:{resolveDir:join(root,'src/vs/workbench/contrib/margin/browser'),contents:`
import '@vscode/codicons/dist/codicon.css';
import './margin.css';
import './marginIcons.css';
import './marginSurface.css';
import {MarginSettings} from './marginSettings.ts';
const event=()=>({dispose(){}});
const values=window.values;
const cfg={getValue:key=>values[key],inspect:()=>({}),onDidChangeConfiguration:event,updateValue:async(key,v)=>{values[key]=v;}};
const preferences=new MarginSettings(document.body,cfg,{executeCommand:async()=>{}},{getWorkbenchState:()=>1,onDidChangeWorkbenchState:event},{onDidChangeTrust:event,isWorkspaceTrusted:()=>true},()=>preferences.dispose());
`}});
const browser=await chromium.launch(process.platform==='win32'?{channel:'msedge'}:{executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try {
const page=await browser.newPage({viewport:{width:1280,height:780}});
page.on('pageerror',e=>console.error(e.message));
await page.exposeFunction('setupProject',(...args)=>({...planProject(...args),defaultParent:true,parent:'Margin Projects',id:'preview'}));
await page.setContent('<!doctype html><style>body{background:var(--vscode-editor-background);height:100vh;margin:0;font:13px Segoe UI, system-ui;--vscode-font-family:"Segoe UI",system-ui;'+css+'}</style><body class="monaco-workbench windows vs-dark"></body>');
await page.evaluate(data=>{window.values=data;},{'editor.scrollbar.verticalScrollbarSize':14,'editor.minimap.size':'proportional','editor.wordWrap':'off','editor.tabSize':4,'editor.lineNumbers':'on','editor.smoothScrolling':true,'workbench.margin.showActivityMeters':true,'editor.bracketPairColorization.enabled':true,...Object.fromEntries(Object.entries(ext.configuration.properties||{}).map(([k,s])=>[k,s.default])),...ext.configurationDefaults});
await page.addStyleTag({path:join(out,'stdin.css')});
await page.addScriptTag({path:join(out,'stdin.js')});
page.setDefaultTimeout(4500);
const check=async name=>{
 await page.waitForTimeout(480);
 assert.ok(await page.locator('.margin-settings').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await page.screenshot({path:join(out,name+'.png')});
};
await page.locator('.margin-settings').waitFor();
await check('appearance');
await page.getByRole('button',{name:'Editor',exact:true}).click();
await check('editor');
await page.getByRole('button',{name:'Tutor',exact:true}).click();
await check('tutor');
} finally { await browser.close(); }
