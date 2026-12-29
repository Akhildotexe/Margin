// Exercise the packaged desktop app with disposable profiles, files, and an isolated Git repository.
// By default all model responses come from a local fixture. Set MARGIN_BETA_LOCAL to an on-device
// test executable (question on stdin, text on stdout) to exercise live chat without an account.
import { _electron as electron } from '@playwright/test';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, writeFile, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { packagedApp } from './packaged-app.mjs';

const mode = process.argv[2] || 'edge';
const out = resolve(process.env.MARGIN_EVIDENCE_DIR || 'artifacts/beta', mode);
const root = await realpath(await mkdtemp(join(tmpdir(), 'margin-beta-')));
const profile = join(root, 'profile');
const project = join(root, "River's Studio #7 — Café");
const file = join(project, 'main.py');
const local = process.env.MARGIN_BETA_LOCAL;
const cloud = mode === 'livechat' && process.env.MARGIN_BETA_CODEX === 'yes';
const base = 'temperature = 24\nif temperature > 20:\n    print("Lemonade")\nelse:\n    print("Hot chocolate")\n';
const wide = 'print("' + 'Coffee and tea 🍵 '.repeat(1800) + 'FINISH")\n';
const requests = [];
const bugs = [];
const log = (...args) => console.log(...args);
function check(ok, label, info = '') {
  if (!ok) bugs.push(label);
  log(ok ? 'PASS' : 'ISSUE', label, info);
}
async function until(fn, name, ms = 9000) {
  const deadline = Date.now()+ms;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await wait(60);
  }
  throw new Error('Timed out waiting for '+name);
}
const git = (...args) => execFileSync('git', args, { cwd: project, encoding:'utf8', env:{ ...process.env, HOME:root, GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:'/dev/null' } }).trim();
const server = createServer(async (req, res) => {
  try {
    res.setHeader('Content-Type','application/json');
    if (req.url === '/v1/models') return res.end(JSON.stringify({data:[{id:local ? 'On-device' : 'Practice'}]}));
    if (req.url !== '/v1/chat/completions') return res.writeHead(404).end();
    let raw = '';
    for await (const part of req) raw += part;
    const input = JSON.parse(JSON.parse(raw).messages[1].content);
    requests.push(input);
    const question = input.question || '';
    let content = 'Reply to '+question;
    if (mode === 'identity') {
      content = 'At **24 degrees**, the condition `temperature > 20` is true, so you get lemonade.\n\nTry changing 24 to **12**. Which branch will run then?';
    }
    if (mode === 'commands' && input.kind === 'guide') {
      content = JSON.stringify({title:'Find your tutor',steps:[
        {target:'accounts',title:'Check your plan',action:'Click Usage.',explanation:'See connected tutors and their limits.'},
        {target:'explorer',title:'Back to the project',action:'Click Files.',explanation:'Open your project files.'}
      ]});
    }
    if (question.startsWith('Fail')) return res.writeHead(503).end('offline');
    if (question.startsWith('Delayed')) await wait(2300);
    if (question.startsWith('Length')) content = 'Start\n\n'+('This is a lesson about testing.\n\n').repeat(24)+'End';
    if (local && mode === 'livechat') {
      const worker = spawn(local, [], { cwd: root, stdio:['pipe','pipe','ignore'] });
      worker.stdin.end(JSON.stringify({question, code:input.codeWithLineNumbers, history:input.recentConversation}));
      content = '';
      worker.stdout.on('data', c => { content+=c; });
      const [status] = await once(worker, 'exit');
      if (status) throw new Error('Local model failed');
    }
    res.end(JSON.stringify({choices:[{message:{content}}]}));
  } catch (e) { console.error(e.message);res.writeHead(500).end(); }
});
let app, p, tutor, cdp;
const key = name => p.keyboard.press(name);
const el = sel => p.locator(sel).first();
const te = sel => tutor.locator(sel).first();
const editor = () => el('.part.editor .monaco-editor:visible .view-lines');
const field = () => el('.quick-input-widget input:visible');
const row = text => p.locator('.quick-input-widget .monaco-list-row').filter({hasText:text}).first();
const tab = name => p.locator('.tab.active').filter({hasText:name}).first();
const snap = async name => { await wait(280); await p.screenshot({path:join(out,name+'.png'),timeout:6000}); };
const size = async (width,height) => { await cdp.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});await wait(520); };
async function command(name) {
  await key('Meta+Shift+p');
  await field().fill('>'+name);
  await row(name).click();
}
async function open(name) {
  await key('Meta+p');
  await field().fill(name);
  await row(name).click();
  await tab(name).waitFor();
  await editor().waitFor();
  await wait(300);
}
async function findTutor() {
  tutor = await until(async () => {
    for (const frame of p.frames()) {
      if (await frame.locator('#ask-input').count().catch(()=>0)) return frame;
    }
  }, 'Tutor', 23000);
  await te('#ask-input').waitFor();
}
async function connect() {
  if (cloud) {
    await te('#connection-message').filter({hasText:'Codex'}).waitFor({state:'attached',timeout:22000});
    return;
  }
  await te('#model-label').click();
  await row('Local model').click();
  await row('Other local server').click();
  await field().fill('http://127.0.0.1:'+server.address().port+'/v1');
  await field().press('Enter');
  await el('.quick-input-widget input[type=password]:visible').press('Enter');
  const label = local ? 'On-device' : 'Practice';
  await row(label).click();
  await p.locator('.monaco-dialog-box').getByRole('button',{name:'Use in Tutor'}).click();
  await te('#connection-message').filter({hasText:label}).waitFor({state:'attached'});
  assert.equal(await te('#agent-name').innerText(),'Margo');
}
async function ask(question, kind='chat') {
  await te('#'+kind+'-mode').click();
  await te('#ask-input').fill(question);
  await te('#ask-input').press('Enter');
  await wait(200);
}
async function settle() {
  await te('#busy').waitFor({state:'hidden',timeout:130000});
  await wait(370);
}
async function commands() {
  const pause = () => command('Pause or Resume Live Guidance');
  await pause();
  await te('#live-label').filter({hasText:'Paused'}).waitFor();
  await connect();
  await command('Set Learning Goal');
  const goal='Practice choosing a drink for each temperature';
  await field().fill(goal);
  await key('Enter');
  const attachment='Use a cutoff of 20 degrees.';
  async function attach(name, content) {
    await writeFile(join(project,name),content);
    await te('[data-command="attach"]').click();
    await field().waitFor();
    await field().fill(join(project,name));
    await field().press('Enter');
    await field().waitFor({state:'hidden'});
  }
  await attach('weather.txt',attachment);
  await te('#references').filter({hasText:'weather.txt'}).waitFor();
  await editor().click({position:{x:12,y:9}});
  await key('Meta+ArrowUp');
  await key('Meta+Shift+ArrowRight');
  await key('Meta+Alt+e');
  const explanation = await until(() => requests.find(r=>r.question?.startsWith('Explain my selected code')), 'selection explanation');
  await settle();
  assert.equal(explanation.selection,'temperature = 24');
  assert.equal(explanation.assignment,goal);
  assert.deepEqual(explanation.references,[{name:'weather.txt',text:attachment}]);
  check((await text()).includes('Reply to Explain my selected code'),'keyboard explanation includes selection, goal and reference');
  await snap('explain-selection');
  await te('#references button').click();
  await te('#references button').waitFor({state:'detached'});
  await attach('too-big.txt','a'.repeat(200001));
  await te('#notice').filter({hasText:'too large'}).waitFor();
  await ask('No references this time');
  const next = await until(() => requests.find(r=>r.question==='No references this time'),'question without references');
  assert.deepEqual(next.references,[]);
  await settle();
  check(true,'removing a reference and rejecting an oversized file exclude both from the next turn');
  await command('Ask Margo How To');
  await field().fill('Where do I see my plan?');
  await key('Enter');
  const pointer=el('.margin-control-guide:visible .margin-control-pointer:visible');
  await pointer.waitFor();
  await wait(900);
  await snap('usage-guide');
  check(!await te('#busy').isVisible() && await te('#ask-send').isEnabled() &&
    await te('.step.active').filter({hasText:'Check your plan'}).isVisible(),
    'the first control step is ready and Chat is unlocked before the first click');
  await ask('What is a plan limit?');
  await te('#conversation').filter({hasText:'Reply to What is a plan limit?'}).waitFor();
  await settle();
  check(await pointer.isVisible(),'a chat follow-up leaves the guided target active');
  const tip=await pointer.boundingBox();
  await p.mouse.click(tip.x+2,tip.y+2);
  await el('.margin-agents:visible').waitFor();
  await te('.step.active').filter({hasText:'Back to the project'}).waitFor();
  check(true,'account guidance points at Usage and advances after a real click');
  await key('Escape');
  await command('Skip the Current Step');
  await te('#walkthrough').waitFor({state:'hidden'});
  await wait(500);
  check(!await el('.margin-control-guide').isVisible(),'finishing the last step removes the guide');
  await pause();
  await te('#live-label').filter({hasText:'Live help'}).waitFor();
  check(true,'skip finishes the walkthrough and the palette resumes live help');
}
const text = () => te('#conversation').innerText();
async function identity() {
  const names = () => tutor.locator('#conversation .message-role').allTextContents();
  const reload = async (withEditor = true) => {
    // Use the desktop command so the workbench runs its normal storage and editor lifecycle.
    await Promise.all([p.waitForEvent('domcontentloaded',{timeout:18000}),command('Developer: Reload Window')]);
    await el(withEditor ? '.margin-pill' : '.margin-folder').waitFor({state:'attached',timeout:22000});
    await findTutor();
    await te('#model-label').filter({hasText:/^Model$/}).waitFor();
    assert.equal(await readFile(file,'utf8'),base);
    if (withEditor) assert.equal((await editor().innerText()).split('Lemonade').length,2);
  };
  await connect();
  await ask('I’m stuck. Why does this print lemonade?');
  await te('#conversation').filter({hasText:'Which branch'}).waitFor();
  await te('#busy').waitFor({state:'hidden'});
  await reload();
  assert.deepEqual(await names(),['You','Margo']);
  assert.equal(await te('#agent-name').innerText(),'Margo');
  assert.doesNotMatch(await te('body').innerText(), /Practice|127\.0\.0\.1|Codex|ChatGPT|Claude/);
  assert.match(await text(), /Which branch/);
  await te('#chat-mode').click();
  await snap('margo');
  await te('#clear').click();
  await te('#conversation article').waitFor({state:'detached'});
  await reload();
  assert.deepEqual(await names(),[]);
  check(true,'the most recent reply and Clear Chat both survive immediate reloads');
  // Force a renderer reset, which skips the regular desktop shutdown and storage flush.
  await command('Close All Editors');
  await el('.tab.active').waitFor({state:'detached'});
  await ask('Is there still a question in my chat?');
  await te('#conversation').filter({hasText:'Which branch'}).waitFor();
  await te('#busy').waitFor({state:'hidden'});
  await reload(false);
  assert.deepEqual(await names(),['You','Margo']);
  await te('#clear').click();
  await te('#conversation article').waitFor({state:'detached'});
  assert.equal(await te('#error').isVisible(),false);
  await p.reload();
  await findTutor();
  await te('#model-label').filter({hasText:/^Model$/}).waitFor();
  assert.deepEqual(await names(),[]);
  check(true,'cleared chat stays empty even after an abrupt renderer reset');
  // Replay the older webview payload without reading or editing any user profile.
  const saved = await te('body').evaluate(body => {
    const history = [
      {role:'user',text:'Which names are in this example?'},
      {role:'assistant',author:'ChatGPT',text:'Claude and ChatGPT.'},
      {role:'assistant',author:'Claude Code · sonnet',text:'Here is the next step.'},
      {role:'assistant',text:'Lesson complete.'}
    ];
    window.dispatchEvent(new MessageEvent('message',{data:{type:'state',agentName:'Claude Code',agent:'chatgpt',
      connection:{subscription:true},model:'gpt-test',live:true,history,references:[]}}));
    return [...body.querySelectorAll('.message')].map(row=>[row.querySelector('.message-role').textContent,row.querySelector('.message-body').textContent]);
  });
  assert.deepEqual(saved,[['You','Which names are in this example?'],['Margo','Claude and ChatGPT.'],['Margo','Here is the next step.'],['Margo','Lesson complete.']]);
  check(true,'older provider-specific and unnamed messages keep their text under Margo');
}
async function liveChat() {
  assert.ok(local || cloud, 'Choose an on-device model or explicitly opt into the connected account');
  await connect();
  await ask('Write a tiny Python program that recommends a drink on a warm day. Use temperature = 24, if and else. One code block with no imports, then one short explanation.');
  await settle();
  await snap('01-program');
  const code = await te('#conversation pre code').textContent({timeout:4000}).catch(()=> '');
  const error = await te('#error').textContent();
  log('Program',code.slice(0,450), 'Error',error.slice(0,150));
  assert.ok(code.includes('if ') && code.includes('else:'),'A Python conditional should be visible in a code block');
  await writeFile(join(out,'suggested.py'),code);
  await ask("I'm stuck. What would change if I made the temperature 12? Explain in two short sentences without code.");
  await settle();
  await snap('02-stuck');
  const answer = await tutor.locator('#conversation article .message-body').last().innerText();
  log('Follow-up',answer.slice(0,390));
  assert.equal(await tutor.locator('#conversation article').count(),4);
  if (!cloud) assert.ok(requests[1].recentConversation.some(item=>item.text.includes('temperature')));
  check(answer.length>15,'second answer follows the initial example');
}
async function edge() {
  await connect();
  await ask('Delayed change files');
  await te('#busy').waitFor();
  await open('second.py');
  await wait(2600);
  check((await text()).includes('Reply to Delayed change files'),'chat survives switching files');
  check(requests[0].activeFile==='main.py','outgoing question keeps the original active file');
  await snap('switch-file');
  await ask('Delayed edit');
  await te('#busy').waitFor();
  await editor().click({position:{x:20,y:9}});
  await key('Meta+ArrowDown');
  await p.keyboard.insertText('# Another thought');
  await key('Meta+s');
  await wait(2450);
  check((await text()).includes('Reply to Delayed edit'),'chat survives a code edit');
  await ask('Delayed look away');
  await te('#busy').waitFor();
  const win=await app.browserWindow(p);
  await win.evaluate(w=>w.minimize());
  await wait(850);
  await win.evaluate(w=>{w.restore();w.focus();});
  await win.dispose();
  await p.bringToFront();
  await wait(2000);
  check((await text()).includes('Reply to Delayed look away'),'chat survives switching away from the app');
  await ask('Delayed explicit stop');
  await te('#busy button').click();
  await wait(2500);
  check(!(await text()).includes('Reply to Delayed explicit stop'),'Stop cancels a pending request');
  await ask('Fail on purpose');
  await settle();
  check(await te('#error').isVisible(),'provider error is visible');
  await ask('Back online');
  await settle();
  check(!(await te('#error').isVisible()) && (await text()).includes('Reply to Back online'),'chat can send again after provider error');
  check(!requests.at(-1).recentConversation.some(m=>m.role==='assistant' && !m.text),'failed or cancelled replies do not leave blank messages in model context');
  await snap('retry');
  await editor().click({position:{x:20,y:9}});
  await command('Close All Editors');
  await el('.margin-folder:visible').waitFor();
  await wait(800);
  check(!((await te('#ask-input').getAttribute('placeholder')) || '').includes('second.py'),'closed file leaves the placeholder');
  await ask('No file walkthrough','guide');
  check(await te('#ask-input').inputValue()==='No file walkthrough','blocked walkthrough keeps your draft');
  await ask('Blank folder question');
  await settle();
  check((await text()).includes('Reply to Blank folder question'),'can ask a question before choosing a file',await te('#error').textContent());
  check(!requests.some(r=>r.question==='Blank folder question' && r.activeFile),'closing all files drops previous file context');
  await snap('closed-all');
  await open('big.py');
  await key('Meta+ArrowDown');
  await key('Meta+a');
  await ask('Large file question');
  await settle();
  check((await text()).includes('Reply to Large file question'),'can still chat about a large file',await te('#error').textContent());
  const large = requests.at(-1);
  check(large.activeFile==='big.py' && large.codeWithLineNumbers.includes('12000: record_11999') &&
    large.codeWithLineNumbers.length<15000 && large.selection.length<=12000 && large.excerpt?.cursorLine>=12000,
    'excerpt retains line numbers at the bottom and bounds Select All');
  await snap('large');
  await ask('Length test');
  await settle();
  const scroller=te('#scroll-area');
  await scroller.evaluate(el=>el.scrollTop=0);
  await ask('Fail after scrolling up');
  await settle();
  check(await te('#error').evaluate(el=>el.getBoundingClientRect().bottom<=document.querySelector('main').getBoundingClientRect().bottom+1),'failure is in view after a long conversation');
  await snap('error-visibility');
}
async function runProject() {
  await open("player's quiz.py");
  await key('Meta+r');
  await te('#run-label').filter({hasText:'Stop run'}).waitFor();
  const terminal = el('.part.panel .xterm:visible');
  await terminal.waitFor();
  await wait(800);
  const input = terminal.locator('textarea').first();
  await input.focus();
  for (const guess of ['9','3']) {
    await p.keyboard.type(guess);
    await key('Enter');
    await wait(350);
  }
  await te('#notice').filter({hasText:'Run complete.'}).waitFor({timeout:16000});
  check(await readFile(join(project,'finished.txt'),'utf8')==='9,3','quotes, spaces, Unicode, interactive Python stdin, successful process and working directory');
  await snap('played');
  await open('wait.py');
  await key('Meta+r');
  await until(async()=>await readFile(join(project,'running.txt'),'utf8').catch(()=>''),'waiting program');
  await te('#run').click();
  await te('#notice').filter({hasText:'Run stopped.'}).waitFor({timeout:11000});
  check(await te('#run-label').innerText()==='Run file','stop ends a running program and restores Run');
  await snap('stopped');
  await open('main.py');
  await key('Meta+r');
  await te('#notice').filter({hasText:'Run complete.'}).waitFor({timeout:12000});
  await snap('ran-again');
  check(true,'rerun after stop');
  await open('broken.py');
  await key('Meta+r');
  await te('#notice').filter({hasText:'Run failed.'}).waitFor({timeout:12000});
  await snap('failed');
  await editor().click({position:{x:18,y:10}});
  await key('Meta+a');
  await p.keyboard.insertText('print(7/2)');
  await key('Meta+r');
  await te('#notice').filter({hasText:'Run complete.'}).waitFor({timeout:12000});
  check((await readFile(join(project,'broken.py'),'utf8')).includes('7/2'),'Run saves edits and recovers after a Python runtime error');
  await snap('fixed');
}
async function stress() {
  await open('wide.py');
  const view=el('.part.editor .monaco-editor:visible');
  await editor().click({position:{x:18,y:10}});
  await key('Meta+ArrowDown');
  await key('ArrowLeft');
  await key('Meta+ArrowRight');
  await wait(400);
  await snap('wide');
  await p.keyboard.insertText('#complete');
  await key('Meta+s');
  await until(async()=> (await readFile(join(project,'wide.py'),'utf8')).includes('#complete'),'save wide line');
  check((await readFile(join(project,'wide.py'),'utf8')).trimEnd()===wide.trimEnd()+'#complete','30,000-character line edits at true end without data loss');
  await wait(220);
  await key('Meta+z');
  await wait(320);
  await key('Meta+s');
  await wait(480);
  const restored=await readFile(join(project,'wide.py'),'utf8');
  check(restored===wide,'undo restores entire line', [restored.length,wide.length,restored.slice(-26)]);
  await snap('after-undo');
  await command('Toggle Word Wrap');
  await key('Meta+ArrowUp');
  await wait(410);
  await snap('unwrapped');
  const horizontal = view.locator('.editor-scrollable > .scrollbar.horizontal').first();
  const width = await horizontal.locator('.slider').evaluate(node=>node.offsetWidth);
  log('Horizontal thumb', width);
  await command('Toggle Word Wrap');
  await open('big.py');
  const start=Date.now();
  await key('Meta+ArrowDown');
  await p.keyboard.insertText('# End of file');
  await key('Meta+s');
  await until(async()=> (await readFile(join(project,'big.py'),'utf8')).includes('# End of file'),'large source save');
  check(Date.now()-start<3000,'edit and save 12,000 lines',Date.now()-start);
  await snap('many-lines');
  await key('Meta+f');
  const find = el('.find-widget .monaco-inputbox textarea:visible, .find-widget .monaco-inputbox input:visible');
  await find.fill('record_11543');
  await wait(420);
  await key('Enter');await key('Escape');
  await wait(600);
  check((await editor().innerText()).includes('record_11543'),'Find on a large document scrolls to the match');
  await snap('found');
  await open('main.py');
  await key('Meta+Backslash');
  await wait(460);
  check(await p.locator('.part.editor .editor-group-container:visible').count()===2,'split editor');
  await snap('split');
  await key('Meta+w');
  const priorTutor = await el(".part.auxiliarybar").boundingBox();
  for (const [w,h] of [[860,520],[706,460],[540,440],[1440,900]]) {
    await size(w,h);
    await snap('size-'+w);
    const facts=await p.evaluate(()=>{
      const rect=sel=>{const r=document.querySelector(sel)?.getBoundingClientRect();return r?[r.x,r.y,r.width,r.height]:null};
      return {editor:rect('.part.editor'),bar:rect('.margin-bar'),body:[document.body.scrollWidth,document.body.scrollHeight],tutor:rect('.part.auxiliarybar')};
    });
    if(w===1440) check(facts.tutor[2]>=priorTutor.width-1,'Tutor expands again after a narrow window',[priorTutor.width,facts.tutor[2]]);
    const visible = await te('#ask-send').evaluate(button => {
      const {left,top,width,height}=button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(left+width/2,top+height/2));
    });
    check(visible,'composer send button is on screen at '+w);
    check(await te('#ask-input').evaluate(el=>el.scrollHeight<=el.clientHeight+1),'empty composer fits its placeholder at '+w);
    check(facts.editor[2]>=190 && facts.editor[0]+facts.editor[2]<=w+1,'visible code column at '+w);
  }
}
async function bootstrap() {
  await Promise.all([out,project,join(profile,'User'),join(root,'extensions')].map(d=>mkdir(d,{recursive:true})));
  await writeFile(file,mode==='livechat' ? '# My first Python project\n' : base);
  await writeFile(join(project,'second.py'),'print("Second page")\n');
  await writeFile(join(project,'wide.py'),wide);
  await writeFile(join(project,'big.py'),Array.from({length:12000},(_,i)=>'record_'+i+' = '+i+'\n').join(''));
  await writeFile(join(project,"player's quiz.py"),'from pathlib import Path\nfirst = input("Guess my number: ")\nsecond = input("Lower! Try again: ")\nassert second == "3"\nPath("finished.txt").write_text(first + "," + second)\nprint("You won!")\n');
  await writeFile(join(project,'wait.py'),'from pathlib import Path\nimport time\nPath("running.txt").write_text("ready")\ntime.sleep(60)\n');
  await writeFile(join(project,'broken.py'),'print(7/0)\n');
  if (mode==='debugger') {
    await mkdir(join(project,'.vscode'));
    await writeFile(join(project,'calculate.js'),[
      'const fs = require("node:fs");',
      'const points = 18;',
      'const bonus = 7;',
      'const total = points + bonus;',
      'fs.writeFileSync("score.txt", String(total));',''
    ].join('\n'));
    await writeFile(join(project,'.vscode/launch.json'),JSON.stringify({
      version:'0.2.0',
      configurations:[{type:'node', request:'launch', name:'Score check', runtimeExecutable:process.execPath,
        program:join(project,'calculate.js'), cwd:project, console:'internalConsole', skipFiles:['<node_internals>/**']}]
    }));
  }
  if (mode==='gitflow') {
    git('init','--quiet','--initial-branch=main');
    git('add','main.py');git('-c','user.name=Test','-c','user.email=beta@example.invalid','commit','--quiet','-m','First program');
    await writeFile(file,base+'# My change\n');
  }
  await writeFile(join(profile,'User/settings.json'),JSON.stringify({
    'workbench.colorTheme':process.env.MARGIN_TEST_THEME || 'Margin Night','workbench.tips.enabled':false,
    'window.dialogStyle':'custom','files.simpleDialog.enable':true,'window.restoreWindows':'none',
    'editor.quickSuggestions':false,'editor.accessibilitySupport':'off','telemetry.telemetryLevel':'off',
    'extensions.autoUpdate':false,'extensions.autoCheckUpdates':false,'editor.inlineSuggest.enabled':false,
    'margin.live':mode !== 'livechat','margin.thinkingEffort':'low',
    'workbench.startupEditor':'none'
  }));
  server.listen(0,'127.0.0.1');await once(server,'listening');
  app=await electron.launch({
    executablePath: join(packagedApp,'Contents/MacOS/Margin'),
    args:['--user-data-dir',profile,'--extensions-dir',join(root,'extensions'),
      '--use-mock-keychain','--skip-release-notes','--disable-updates','--disable-workspace-trust',
      '--new-window','--skip-welcome',project,file],
    env:{...process.env,HOME:root,
      PI_CODING_AGENT_DIR:cloud ? (process.env.PI_CODING_AGENT_DIR || join(process.env.HOME,'.pi','agent')) : join(root,'empty-pi')},
    timeout:25000
  });
  p=await app.firstWindow();
  p.setDefaultTimeout(9000);
  p.on('pageerror',e=>log('Page error:',e.message.slice(0,180)));
  await p.bringToFront();
  cdp=await p.context().newCDPSession(p);
  await size(1280,800);
  await el('.margin-pill').waitFor({state:'attached',timeout:22000});
  await findTutor();
  await editor().waitFor();
  await wait(950);
}
try {
  await bootstrap();
  const scenarios={edge,commands,identity,livechat:liveChat,runproject:runProject,stress,gitflow:gitFlow,fileops:fileOps,debugger:debugSession};
  await scenarios[mode]();
  assert.deepEqual(bugs,[]);
  log('PASS scenario',mode);
} catch(error) {
  if(p) await snap('failed-end-state').catch(()=>{});
  throw error;
} finally {
  server.closeAllConnections();server.close();
  if(app) await app.close().catch(()=>app.process().kill());
  await rm(root,{recursive:true,force:true,maxRetries:4});
}

async function fileOps() {
  const files = el('.explorer-folders-view');
  const entry = name => files.getByText(name,{exact:true}).first();
  const input = files.locator('input:visible').first();
  const initial='drinks.py';
  const renamed='café daily.py';
  const contents = name => readFile(join(project,name),'utf8').catch(()=>undefined);
  await entry('main.py').hover();
  await el('.explorer-folders-view .codicon-new-file, .explorer-viewlet .codicon-new-file').click();
  await input.fill(initial);
  await input.press('Enter');
  await tab(initial).waitFor();
  await editor().click({position:{x:18,y:10}});
  // Exercise paste without replacing the user's system clipboard. Inserting
  // a multi-line string as keystrokes applies Enter indentation to each line.
  await p.evaluate(source => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', source);
    document.activeElement.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
  }, base);
  await until(async()=>(await editor().innerText()).includes('chocolate'),'pasted program appears');
  await key('Meta+s');
  await until(async()=>await contents(initial)===base,'new file on disk');
  check(true,'new Python file saves to project');
  await entry(initial).click();
  await key('Enter');
  await input.fill(renamed);
  await input.press('Enter');
  await tab(renamed).waitFor();
  check(await contents(renamed)===base && await contents(initial)===undefined,'rename keeps contents and updates tab');
  await te('#chat-mode').click();
  await until(async()=> (await te('#ask-input').getAttribute('placeholder'))?.includes(renamed),'tutor follows rename');
  await snap('renamed');
  await editor().click({position:{x:22,y:10}});
  await key('Meta+ArrowDown');
  await p.keyboard.insertText('# unsaved note');
  await wait(1200);
  await Promise.all([p.waitForEvent('domcontentloaded',{timeout:18000}),command('Developer: Reload Window')]);
  await tab(renamed).waitFor({timeout:24000});
  await editor().waitFor();
  await findTutor();
  check((await editor().innerText()).includes('unsaved'),'unsaved edits recover after window reload');
  check(await contents(renamed)===base,'reload preserves saved original');
  await snap('restored');
  await editor().click({position:{x:22,y:10}});
  await key('Meta+s');
  await until(async()=>(await contents(renamed))?.includes('unsaved'),'saving recovered edit');
  await key('Meta+w');
  await tab(renamed).waitFor({state:'hidden'});
  await key('Meta+Shift+t');
  await tab(renamed).waitFor();
  check((await editor().innerText()).includes('unsaved'),'reopen closed editor keeps recovered edit');
  await writeFile(join(project,renamed), base+'# changed on disk\n');
  await until(async()=>(await editor().innerText()).includes('changed'),'external changes reach the open tab');
  check(true,'external file change reloads in editor');
}

async function debugSession() {
  await open('calculate.js');
  await editor().click({position:{x:35,y:10}});
  await key('Meta+ArrowUp');
  for(let i=0;i<3;i++) await key('ArrowDown');
  await key('F9');
  await wait(660);
  check(await el('.monaco-editor [class*="codicon-debug-breakpoint"]:visible').isVisible(),'breakpoint visible beside the line number');
  await key('F5');
  const toolbar = el('.debug-toolbar:visible');
  await toolbar.waitFor({timeout:24000});
  await toolbar.locator('.codicon-debug-continue').first().waitFor({timeout:15000});
  const score = () => readFile(join(project,'score.txt'),'utf8').catch(()=>undefined);
  check((await score())===undefined,'JavaScript pauses at a real breakpoint');
  await snap('breakpoint');
  await key('F10');
  await until(async()=> (await el('.debug-variables:visible').innerText()).includes('bonus'),'stepping updates variables');
  const variables = el('.debug-variables:visible .monaco-list');
  await variables.focus();
  await key('End');
  await until(async()=> (await variables.innerText()).includes('25'),'computed total in the variables view');
  await snap('step');
  check(await score()===undefined,'Step Over stops before the write');
  await toolbar.locator('.codicon-debug-continue').first().click();
  await until(async()=>await score()==='25','debugged program completes');
  await toolbar.waitFor({state:'hidden'});
  check(true,'Continue finishes and exits the debugger');
}

async function gitFlow() {
  const place = label=>el('.margin-bar-tab[aria-label="'+label+'"]');
  await place('Git').click();
  const match=()=>p.locator('.scm-view .monaco-list-row:visible').filter({hasText:'main.py'}).first();
  await match().waitFor({timeout:16000});
  await match().hover();
  await snap('git-changes');
  await match().locator('.codicon-add').first().click();
  await until(()=>git('diff','--name-only','--cached').includes('main.py'),'stage local edited file');
  await snap('staged');
  await match().hover();
  await match().locator('.codicon-remove').first().click();
  await until(()=>!git('diff','--name-only','--cached'),'unstage file');
  check(git('diff','--name-only')==='main.py','unstaging preserves the working change');
  await match().click();
  await el('.monaco-diff-editor:visible').waitFor();
  await snap('diff');
  await key('Meta+w');
  await place('Extensions').click();
  const input=el('.extensions-viewlet .suggest-input-container textarea, .extensions-viewlet textarea');
  await input.waitFor();
  await input.focus();
  await key('Meta+a');
  await p.keyboard.insertText('@builtin');
  await el('.extensions-viewlet .monaco-list-row:visible').waitFor({timeout:15000});
  await snap('extensions');
  check(await p.locator('.extensions-viewlet .monaco-list-row:visible').count()>0,'installed extension browser');
  await place('Files').click();
  await open('main.py');
  await p.getByRole('button',{name:'Show or hide the terminal'}).click();
  await el('.part.panel .xterm:visible').waitFor();
  await snap('shell');
  const term=el('.part.panel .xterm:visible textarea');
  await term.focus();
  await p.keyboard.type("printf 'hello' > terminal.txt");
  await key('Enter');
  await until(async()=> (await readFile(join(project,'terminal.txt'),'utf8').catch(()=>''))==='hello','terminal output');
  check(true,'terminal executes in the project');
  await p.getByRole('button',{name:'Show or hide the terminal'}).click();
  await el('.part.panel .xterm:visible').waitFor({state:'hidden'});
  await el('.explorer-folders-view').getByText('terminal.txt').first().waitFor();
  await snap('file-watch');
}
