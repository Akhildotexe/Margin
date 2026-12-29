import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
const child = spawn(process.execPath, [new URL('./bridge.mjs', import.meta.url).pathname], { stdio: ['pipe', 'pipe', 'inherit'] });
const timer = setTimeout(() => { child.kill(); console.error('Harness timed out'); process.exitCode = 1; }, 125000);
let sent = false;
createInterface({input:child.stdout}).on('line',line=>{
 const event=JSON.parse(line);
 if(event.type==='status'&&!sent){ sent=true; console.log('Pi subscription configured:',event.subscription); child.stdin.write(JSON.stringify({id:'smoke',type:'prompt',model:'gpt-5.6-sol',effort:'low',kind:'chat',filename:'Hello.swift',language:'Swift',code:'let values = [1, 2, 3]\nprint(values.reduce(0, +))',question:'In one short sentence, explain what this Swift program prints. Do not use tools.'})+'\n'); }
 if(event.type==='delta') process.stdout.write(event.text);
 if(event.type==='done'){console.log('\nPASS live Pi/Codex subscription response');clearTimeout(timer);child.stdin.end();}
 if(event.type==='error'){console.error('PI ERROR:',event.message);clearTimeout(timer);child.stdin.end();process.exitCode=1;}
});
