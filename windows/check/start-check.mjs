import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { join, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]), out=resolve(process.argv[3]);
const {planProject}=await import(pathToFileURL(join(root,'extensions/margin-tutor/src/starter.ts')));
const colors=JSON.parse(await readFile(join(root,'extensions/theme-defaults/themes/margin-night.json'),'utf8')).colors;
const css=Object.entries(colors).map(([k,v])=>'--vscode-'+k.replaceAll('.','-')+':'+v+';').join('');
await build({bundle:true,nodePaths:[join(import.meta.dirname,'node_modules')],loader:{'.png':'dataurl','.ttf':'dataurl'},platform:'browser',outdir:out,stdin:{resolveDir:join(root,'src/vs/workbench/contrib/margin/browser'),contents:`
import '@vscode/codicons/dist/codicon.css';
import './margin.css';
import {MarginAgents} from './marginAgents.ts';
import './marginIcons.css';
import {MarginStart} from './marginStart.ts';
const storage={getNumber:()=>2,getBoolean:()=>false,get:()=> 'claude',store:()=>{}};
const commands={async executeCommand(key,...args){
 if (key==='margin.agents') return agents.toggle();
 if (key==='margin.planProject') return window.setupProject(...args);
}};
const agents=new MarginAgents(document.body,commands,storage);
agents.update({ready:true,chatgpt:{connection:{},linked:false,checking:false},local:[]});
new MarginStart(document.body,commands,storage,()=>{});
`}});
const browser=await chromium.launch(process.platform==='win32'?{channel:'msedge'}:{executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try {
const page=await browser.newPage({viewport:{width:1280,height:780}});
page.on('pageerror',e=>console.error(e.message));
await page.exposeFunction('setupProject',(...args)=>({...planProject(...args),defaultParent:true,parent:'Margin Projects',id:'preview'}));
await page.setContent('<!doctype html><style>body{height:100vh;margin:0;font:13px Segoe UI, system-ui;--vscode-font-family:"Segoe UI",system-ui;'+css+'}</style><body class="monaco-workbench windows vs-dark"></body>');
await page.addStyleTag({path:join(out,'stdin.css')});
await page.addScriptTag({path:join(out,'stdin.js')});
page.setDefaultTimeout(4500);
const check=async name=>{
 await page.waitForTimeout(900);
 assert.ok(await page.locator('.margin-start').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await page.screenshot({path:join(out,name+'.png')});
};
await page.locator('.margin-start textarea').waitFor();
await page.locator('.ms-agents').click();
await page.locator('.ma-manage').waitFor();
await check('usage');
await page.locator('.ma-manage').click();
await check('add');
await page.keyboard.press('Escape');
await page.locator('.margin-agents').waitFor({state:'detached'});
await page.setViewportSize({width:940,height:680});
await page.locator('.ms-agents').click();
await page.locator('.ma-manage').waitFor();
assert.ok(await page.locator('.margin-agents').evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
await check('compact-usage');
} finally { await browser.close(); }
