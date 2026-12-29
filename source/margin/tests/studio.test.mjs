import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resourceShares, usageLevel } from '../../code-oss/src/vs/workbench/contrib/margin/browser/marginActivity.ts';
import { readDirectory, simpleLaunch, validEndpoint, validHeader, validServerName } from '../../code-oss/src/vs/workbench/contrib/margin/browser/marginMcpCatalog.ts';
import { overlaps, placeMarkLabel } from '../../code-oss/src/vs/workbench/contrib/margin/browser/marginPlacement.ts';
import { lineTip, teachingMarks } from '../../code-oss/extensions/margin-tutor/src/typing.ts';

test('meter shares are bounded, tolerate missing values and turn yellow at exactly halfway', () => {
  assert.deepEqual(resourceShares({ cpu: -.05, gpu: 1.2, memoryUsed: 4, memoryTotal: 8 }), { cpu: 0, gpu: 1, memory: .5 });
  assert.deepEqual(resourceShares({ cpu: NaN, gpu: undefined, memoryUsed: Infinity, memoryTotal: 8 }), { cpu: undefined, gpu: undefined, memory: undefined });
  assert.equal(resourceShares({ memoryUsed: 0, memoryTotal: 0 }).memory, undefined);
  assert.equal(resourceShares({ memoryUsed: 0, memoryTotal: 8 }).memory, 0);
  assert.deepEqual([0, .49, .5, .84, .85, 1].map(usageLevel), ['calm', 'calm', 'busy', 'busy', 'high', 'high']);
});

test('server names are safe JSON keys and endpoints keep credentials out of URLs', () => {
  for (const s of ['docs', 'Project-2', 'mcp.test', 'a_b']) assert.equal(validServerName(s), true);
  for (const s of ['', 'constructor', '__proto__', 'prototype', 'abc\ndef', 'a'.repeat(81), '-cmd', 'a.b/c']) assert.equal(validServerName(s), false);
  for (const s of ['https://example.com/mcp', 'https://example.com?read_only=true', 'http://localhost:5050/mcp', 'http://127.0.0.1', 'http://[::1]/mcp']) assert.ok(validEndpoint(s), s);
  for (const s of ['file:///tmp/file', 'https://user:token@site.test', 'http://site.test', 'http://localhost.example.org', 'https://example.com/?api_Key=x', 'https://example.com#frag', 'https://invalid url', 'https://example.com/\u202Emcp', 'https://test/?q=' + 'x'.repeat(2048)]) assert.ok(!validEndpoint(s), s);
  for (const header of ['Authorization', 'X-API-Key', 'X_Auth_Token']) assert.ok(validHeader(header));
  for (const header of ['Host', 'Cookie', 'X-Token\r\nBad: test', '']) assert.ok(!validHeader(header));
});

test('simple edit round trips basic configurations and leaves advanced data in JSON', () => {
  const remote = { type: 'http', url: 'https://example.com/mcp' };
  const local = { type: 'stdio', command: 'node', args: ['folder with spaces/server.js', '24'] };
  assert.deepEqual(simpleLaunch(remote), remote);
  assert.deepEqual(simpleLaunch(local), local);
  assert.deepEqual(simpleLaunch({ command: 'node' }), { type: 'stdio', command: 'node', args: [] });
  assert.deepEqual(simpleLaunch({ url: remote.url }), remote);
  for (const config of [{ ...local, args: [''] }, { ...local, args: ['a\nb'] }, { ...local, env: {} }, { ...local, cwd: '/tmp' }, { ...local, args: null }, { ...local, type: false }, { ...remote, headers: { Authorization: 'secret' } }, { ...remote, oauth: {} }, { ...remote, url: 'https://example.org/' + '$' + '{input:other}' }]) {
    assert.equal(simpleLaunch(config), undefined);
  }
  const header = 'Bearer $' + '{input:margin-12345678-1234-1234-1234-123456789abc}';
  assert.deepEqual(simpleLaunch({ ...remote, headers: { Authorization: header } }), { ...remote, auth: { name: 'Authorization', bearer: true } });
});

const listing = entry => readDirectory({ servers: [{ server: { name: 'io.demo/Docs', title: 'Demo', ...entry } }] }).items[0];
test('directory accepts structured HTTPS servers and never imports arbitrary header values', () => {
  const remote = { type: 'streamable-http', url: 'https://example.com/mcp' };
  const result = listing({ remotes: [remote] });
  assert.equal(result.name, 'docs');
  assert.deepEqual(result.launch, { type: 'http', url: remote.url });
  for (const url of ['http://localhost/mcp', 'file:///tmp/x', 'https://site/?token=secret']) assert.equal(listing({ remotes: [{ ...remote, url }] }).launch, undefined);
  const secret = { name: 'Authorization', isSecret: true, value: 'Bearer {API_TOKEN}' };
  const standard = listing({ remotes: [{ ...remote, headers: [secret] }] });
  assert.deepEqual(standard.launch.auth, { name: 'Authorization', bearer: true });
  for (const h of [{ ...secret, name: 'Host' }, { ...secret, value: 'Literal' }, { ...secret, name: 'Cookie' }]) {
    assert.equal(listing({ remotes: [{ ...remote, headers: [h] }] }).launch, undefined);
  }
  assert.equal(listing({ repository: { url: 'https://github.com.evil.example/test/project' } }).docs, undefined);
  assert.equal(listing({ title: 'Demo \u202e server' }).title, 'Demo server');
  assert.equal(listing({ status: 'deleted' }), undefined);
  assert.throws(() => readDirectory({ servers: {} }));
});
test('directory skips withdrawn and repeated entries and bounds the paging cursor', () => {
  const wrapper = (name, status) => ({
    server: { name: 'io.example/' + name },
    _meta: { 'io.modelcontextprotocol.registry/official': { status } },
  });
  const entries = [wrapper('removed', 'deleted'), wrapper('first', 'active'), wrapper('second', 'deprecated'), wrapper('first', 'active')];
  const page = readDirectory({ servers: entries, metadata: { nextCursor: 'x'.repeat(2100) } });
  assert.deepEqual(page.items.map(item => item.name), ['first']);
  assert.equal(page.next, undefined);
});

test('directory constructs fixed, versioned local launches and skips custom install instructions', () => {
  const npm = { registryType: 'npm', identifier: '@example/server', transport: { type: 'stdio' }, version: '1.2.3' };
  assert.deepEqual(listing({ packages: [npm] }).launch, { type: 'stdio', command: 'npx', args: ['-y', '@example/server@1.2.3'] });
  assert.deepEqual(listing({ packages: [{ ...npm, registryType: 'pypi', identifier: 'tools' }] }).launch, { type: 'stdio', command: 'uvx', args: ['tools==1.2.3'] });
  for (const change of [{ version: 'latest' }, { identifier: '--yes' }, { identifier: 'foo bar' }, { identifier: 'git+https://example.com' }, { registryBaseUrl: 'https://example.net' }, { runtimeArguments: [{ value: '--test' }] }, { environmentVariables: [{ name: 'SECRET', isRequired: true }] }]) {
    assert.equal(listing({ packages: [{ ...npm, ...change }] }).launch, undefined);
  }
  const page = readDirectory({ servers: [], metadata: { nextCursor: 'abc' } });
  assert.equal(page.next, 'abc');
});

function marks(text, lang = 'python') {
  const tip = lineTip(lang, text, '', true);
  assert.ok(tip, text);
  return teachingMarks(tip, lang, text, 7, 'cue');
}
test('teaching marks point to actual typed code, including quoted comments and leading whitespace', () => {
  for (const [source, language, index] of [
    ['  print() # print()', 'python', 8], ['  console.log(); // ()', 'javascript', 14],
    ['  if title == "🤖 #"  # note', 'python', '  if title == "🤖 #"'.length], ['  total =   ', 'python', 12],
    ['for price in ', 'python', 13], [' const total ', 'typescript', 13],
  ]) {
    const [spot] = marks(source, language);
    assert.deepEqual([spot.kind, spot.line, spot.startColumn, spot.label], ['insert', 7, index + 1, 'cue'], source);
  }
  const source = '    if price = 40:  # =';
  const choices = marks(source);
  assert.deepEqual(choices.map(m => [m.kind, source.slice(m.startColumn - 1, m.endColumn - 1)]), [['keep', 'price'], ['replace', '=']]);
  assert.notEqual(choices[0].id, choices[1].id);
  const loop = 'for name in names:  # names';
  const [collection] = marks(loop);
  assert.equal(loop.slice(collection.startColumn - 1, collection.endColumn - 1), 'names');
  const range = 'for i in range(1, 90, 0):';
  assert.equal(marks(range)[0].startColumn, range.lastIndexOf('0') + 1);
});
test('subtraction only explains a completed, literal update of the same variable', () => {
  for (const [statement, language, expr] of [
    ['total -= 10', 'python', '-= 10'], ['    total = total - 10 # order', 'python', '- 10'], ['total-=10;', 'typescript', '-=10'],
  ]) {
    const tip = lineTip(language, statement, '', true);
    assert.deepEqual(tip, { id: 'subtract', name: 'total', value: '10' });
    const [mark] = marks(statement, language);
    assert.equal(statement.slice(mark.startColumn - 1, mark.endColumn - 1), expr);
    assert.equal(lineTip(language, statement), undefined);
  }
  for (const ignored of ['total = subtotal - 10', 'print("total -= 10")', '# total -= 10', 'total -= 10 * rate', 'total -= -3']) assert.equal(lineTip('python', ignored, '', true), undefined);
});
test('caption placement clears the active row and nearby code or hides the caption entirely', () => {
  const bounds = { x: 52, y: 4, width: 280, height: 240 };
  const mark = { x: 140, y: 80, width: 18, height: 20 };
  const row = { x: 52, y: 53, width: 270, height: 25 };
  const below = placeMarkLabel(bounds, mark, 82, 20, [row]);
  assert.ok(below.y > mark.y + mark.height && !overlaps(below, row));
  assert.equal(placeMarkLabel(bounds, mark, 82, 20, [row, { ...row, y: 103 }]), undefined);
  const firstLine = { x: 100, y: 0, width: 0, height: 20 };
  const dart = { x: 119, y: 7, width: 24, height: 25 };
  const note = { x: 148, y: 4, width: 160, height: 75 };
  const short = placeMarkLabel(bounds, firstLine, 72, 21, [dart, note]);
  assert.ok(short && !overlaps(short, dart) && !overlaps(short, note));
  assert.equal(placeMarkLabel(bounds, mark, 300, 20, []), undefined);
  assert.ok(placeMarkLabel(bounds, { ...mark, y: 0 }, 82, 20, []).y > 20);
});
