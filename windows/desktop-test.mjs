// Run the shipped Electron binary against a private, disposable project and loopback model.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { execFileSync, spawnSync } from 'node:child_process';

const [engine, installation, out] = process.argv.slice(2);
const { _electron } = createRequire(join(engine,'package.json'))('@playwright/test');
const root = await mkdtemp(join(tmpdir(), 'margin-ui-'));
const project = join(root, "River's Studio & Café");
const runtime = join(installation,'resources/app/extensions/margin-tutor/resources/Runtime');
const file = join(project, 'main.py');
const source = [
  'from pathlib import Path', '', 'def recommend(temperature):',
  '    if temperature >= 24:', '        return "Lemonade"',
  '    elif temperature >= 15:', '        return "Iced tea"',
  '    else:', '        return "Hot chocolate"', '',
  'for day in [12, 18, 25]:', '    print(day, recommend(day))', '',
  'Path("result.txt").write_text(recommend(25))', ''
].join('\n');
await mkdir(project);
await writeFile(file,source);
await writeFile(join(project,'notes.py'),Array.from({length:1200},(_,i)=>'value_'+i+' = '+i).join('\n')+'\n# '+ '0123456789'.repeat(500));
await writeFile(join(project,'.mcp.json'),JSON.stringify({mcpServers:{weather:{command:'node',args:['weather.js']}}}));
execFileSync('git',['init','--quiet'], {cwd:project});
const answer = 'Try changing 25 to 14. Which branch runs now? Python checks each condition in order and stops at the first match.';
let received = false;
const server = createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');
  if (req.url === '/v1/models') return res.end(JSON.stringify({data:[{id:'Practice'}]}));
  let body=''; for await (const chunk of req) body+=chunk;
  if (body.includes('stuck')) received=true;
  res.end(JSON.stringify({choices:[{message:{content:answer}}]}));
});
server.listen(0,'127.0.0.1'); await once(server,'listening');
let app, page, failures = 0;
const first = selector => page.locator(selector).first();
const snap = async name => {
  await wait(600);
  await page.screenshot({path:join(out, name+'.png'),timeout:8000});
};
async function check(name, fn) {
  try { await fn(); console.log('PASS',name); }
  catch(error) {
    failures++;
    console.error('FAIL', name, String(error).slice(0,600));
    if(page) await snap('diagnostic-'+name).catch(()=>{});
  }
}
async function launch(home) {
  const profile=join(root, home?'fresh':'workspace');
  await mkdir(join(profile,'User'),{recursive:true});
  await writeFile(join(profile,'User','settings.json'),JSON.stringify({
    'workbench.tips.enabled':false, 'window.dialogStyle':'custom','window.restoreWindows':'none',
    'extensions.autoCheckUpdates':false, 'extensions.autoUpdate':false, 'telemetry.telemetryLevel':'off',
    'margin.live':false, 'editor.accessibilitySupport':'off'
  }));
  app=await _electron.launch({
    executablePath:join(installation,'Margin.exe'),
    args:['--user-data-dir',profile,'--extensions-dir',join(root,'extensions'),'--new-window',
      '--disable-updates','--skip-release-notes','--disable-workspace-trust','--disable-gpu',
      ...(home ? [] : ['--skip-welcome',project,file])],
    env:{...process.env,PI_CODING_AGENT_DIR:join(root,'empty-pi')},timeout:45000
  });
  page=await app.firstWindow({timeout:30000});
  page.setDefaultTimeout(13000);
  await page.bringToFront();
  await app.evaluate(({BrowserWindow})=>{const win=BrowserWindow.getAllWindows()[0];win.unmaximize();win.setBounds({x:0,y:0,width:1360,height:850});});
  await first('.margin-bar').waitFor({state:'attached', timeout:40000});
  await wait(1600);
}
async function close(){
  if(app) await app.close().catch(()=>app.process().kill());
  app=page=undefined;
}
try {
  await check('oauth',async()=>{
    const url='https://auth.openai.com/oauth/authorize?response_type=code&state=demo&client_id=test&code_challenge=test&code_challenge_method=S256&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback';
    const validate=input=>spawnSync(join(runtime,'MarginDesktop.exe'),['check-signin'],{input,timeout:8000}).status;
    assert.equal(validate(url),0);
    for (const bad of [url+'&state=dup',url.replace('localhost','example.org'),url.replace('auth.openai.com','example.org')]) assert.equal(validate(bad),1);
  });
  await check('start',async()=>{
    await launch(true);
    await first('.margin-start textarea').waitFor();
    await snap('01-start');
    await first('.margin-start textarea').fill('Build a Python game where I guess a secret number');
    await first('.ms-next').click();
    await first('#ms-name').waitFor();
    await snap('02-project');
    assert.match(await first('#ms-name').inputValue(),/guess/);
  });
  await close();
  await check('editor',async()=>{
    await launch(false);
    await first('.part.editor .view-lines').filter({hasText:'recommend'}).waitFor({timeout:30000});
    await first('.margin-pill').waitFor({state:'attached'});
    await snap('03-editor');
    const right=await first('.margin-bar-settings').boundingBox();
    assert.ok(right && right.x+right.width <= (await page.evaluate(()=>window.innerWidth))-125,'caption buttons overlap toolbar');
  });
  await check('tutor',async()=>{
    let frame;
    for(let n=0;n<60 && !frame;n++){
      for(const f of page.frames()) if(await f.locator('#ask-input').count().catch(()=>0)) {frame=f;break;}
      if(!frame) await wait(300);
    }
    assert.ok(frame,'Tutor did not load');
    await frame.locator('#model-label').click();
    const row=text=>page.locator('.quick-input-widget .monaco-list-row').filter({hasText:text}).first();
    await row('Local model').click();
    await row('Other local server').click();
    const field=first('.quick-input-widget input:visible');
    await field.fill('http://127.0.0.1:'+server.address().port+'/v1');
    await field.press('Enter');
    await first('.quick-input-widget input[type=password]:visible').press('Enter');
    await row('Practice').click();
    await page.locator('.monaco-dialog-box').getByRole('button',{name:'Use in Tutor'}).click();
    await frame.locator('#connection-message').filter({hasText:'Practice'}).waitFor({state:'attached'});
    await frame.locator('#chat-mode').click();
    await frame.locator('#ask-input').fill("I'm stuck. How does Python choose a branch?");
    await frame.locator('#ask-input').press('Enter');
    await frame.locator('#conversation').filter({hasText:'changing 25'}).waitFor();
    assert.ok(received);
    await snap('04-margo');
  });
  await page.keyboard.press('Escape');
  await check('run',async()=>{
    await first('.part.editor .view-lines').click();
    await page.keyboard.press('Control+Alt+r');
    await first('.part.panel .xterm:visible').waitFor();
    for(let i=0;i<50;i++){
      if(await readFile(join(project,'result.txt'),'utf8').catch(()=>null)==='Lemonade') break;
      await wait(300);
    }
    assert.equal(await readFile(join(project,'result.txt'),'utf8'),'Lemonade');
    await wait(650); await snap('05-run');
  });
  await check('market',async()=>{
    await first('.margin-bar-mcp').click();
    await first('.margin-mcp').waitFor();
    await wait(950); await snap('06-market');
    await first('.margin-mcp').filter({hasText:'weather'}).waitFor();
  });
  await page.keyboard.press('Escape');
  await check('preferences',async()=>{
    await first('.margin-bar-settings').click();
    await first('dialog.margin-settings').waitFor();
    await snap('07-settings'); await page.keyboard.press('Escape');
  });
  await check('long-file',async()=>{
    await page.keyboard.press('Control+p');
    await first('.quick-input-widget input:visible').fill('notes.py');
    await page.locator('.quick-input-widget .monaco-list-row').filter({hasText:'notes.py'}).first().click();
    await first('.tab.active').filter({hasText:'notes.py'}).waitFor();
    const contents = page.locator('.part.editor .view-lines:visible').filter({hasText:'value_0'}).first();
    await contents.waitFor();
    await contents.click();
    await page.keyboard.press('Control+End');
    await page.locator('.view-lines:visible').filter({hasText:'0123456789'}).first().waitFor();
    await snap('08-long-file');
  });
} finally {
  await close(); server.closeAllConnections();server.close();
  await rm(root,{recursive:true,force:true,maxRetries:5}).catch(()=>{});
}
assert.equal(failures,0,'Windows desktop checks failed');
