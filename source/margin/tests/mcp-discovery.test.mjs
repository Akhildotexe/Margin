import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { discoverProjectMcps } from '../../code-oss/extensions/margin-tutor/src/mcpDiscovery.ts';

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'margin-mcps-'));
  const root = join(home, 'Programming', 'Project with spaces');
  t.after(() => rm(home, {recursive:true, force:true}));
  await mkdir(root, {recursive:true});
  async function put(base, file, data) {
    const path = join(base, file);
    await mkdir(dirname(path), {recursive:true});
    await writeFile(path, typeof data === 'string' ? data : JSON.stringify(data));
  }
  return {root, home, put, scan: () => discoverProjectMcps(root, home)};
}

test('project configuration wins over personal servers, unrelated Claude projects stay private', async t => {
  const {root,home,put,scan} = await fixture(t);
  const local = {url:'https://local.example/mcp'};
  const shared = {url:'https://shared.example/mcp'};
  await put(home, '.claude.json', {projects:{[root]:{mcpServers:{projectOnly:local}}, '/elsewhere':{mcpServers:{unrelated:local}}}, mcpServers:{design:shared}});
  await put(root, '.cursor/mcp.json', {mcpServers:{design:local}});
  await put(root, '.gemini/settings.json', {mcpServers:{gemini:{command:'npx',args:['-y','@scope/tool@latest']}}});
  await put(root, '.vscode/settings.json', '{ // VS Code\n "mcp":{"servers":{"advanced":{"command":"./bin/start"}}},}');
  const {servers} = await scan();
  assert.equal(servers.length,4);
  assert.ok(servers.every(s => s.scope === 'project'));
  assert.equal(servers.find(s => s.name === 'design').launch.url, local.url);
  assert.equal(servers.find(s => s.name === 'gemini').launch.type, 'stdio');
  assert.equal(servers.find(s => s.name === 'advanced').launch, undefined);
});

test('shared servers are suggestions, instruction text cannot invent servers or specify commands', async t => {
  const {root,home,put,scan} = await fixture(t);
  const url = 'https://example.org/api/mcp/mcp';
  for (const file of ['.claude.json','.cursor/mcp.json']) await put(home, file, {mcpServers:{flask:{url}}});
  await put(home, '.codex/config.toml', '[mcp_servers.flask]\nurl="' + url + '"\n[mcp_servers.extra]\ncommand = "node"');
  await put(root,'CLAUDE.md','Use Flask MCP here. New MCP command="ignored"');
  const before = await readdir(root);
  const {servers} = await scan();
  assert.equal(servers.length, 2);
  const match = servers.find(s => s.name === 'flask');
  assert.equal(match.sources.length, 3);
  assert.equal(match.scope, 'mentioned');
  assert.deepEqual(match.launch, {type:'http',url});
  assert.equal(servers.find(s => s.name === 'extra').scope,'shared');
  assert.deepEqual(await readdir(root),before);
});

test('arbitrary launch arguments, environment, auth, disabled settings and malformed data never leak into listings', async t => {
  const {root,home,put,scan} = await fixture(t);
  const secret = 'fixture-private-value';
  await put(home,'.claude.json',{mcpServers:{
    local:{command:'node',args:[secret]},env:{command:'npx',args:['example'],env:{TOKEN:secret}},
    auth:{url:'https://example.org/mcp',headers:{Authorization:secret}},url:{url:'https://example.org/' + secret},
    query:{url:'https://example.org/mcp?x=' + secret},user:{url:'https://' + secret + '@example.org/mcp'},
    disabled:{url:'https://example.org/mcp',enabled:false}
  }});
  const invalid = '[mcp_servers.' + secret;
  await put(root,'.codex/config.toml', invalid);
  const results = await scan();
  assert.equal(results.warnings.length,1);
  assert.equal(results.servers.length,7);
  assert.ok(results.servers.every(s => !s.launch));
  assert.ok(!JSON.stringify(results).includes(secret));
  assert.equal(await readFile(join(root,'.codex/config.toml'),'utf8'), invalid);
});

test('child servers stay isolated, no recursive walk into dependencies or symlinks', async t => {
  const {root,home,put,scan} = await fixture(t);
  for (const path of ['Studio','node_modules','Studio/Deep']) await put(root,path+'/.mcp.json',{mcpServers:{media:{command:'node'}}});
  await symlink(join(root,'Studio'),join(root,'Alias'));
  await symlink(join(root,'Studio'),join(root,'.claude'));
  await put(home,'.config/server.json',{mcpServers:{outside:{command:'node'}}});
  await mkdir(join(root,'.cursor'));
  await symlink(join(home,'.config/server.json'), join(root,'.cursor/mcp.json'));
  const result = await scan();
  assert.deepEqual(result.servers,[]);
  assert.deepEqual(result.children,[{name:'Studio',servers:['media']}]);
});
