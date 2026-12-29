// Runs inside the packaged Code-OSS extension host, against real language services.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode');

async function until(check, description) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${description}`);
}

exports.run = async () => {
  const tutor = vscode.extensions.getExtension('margin.margin-tutor');
  assert.ok(tutor, 'Tutor must ship with the app');
  await tutor.activate();
  assert.equal(vscode.workspace.getConfiguration('basedpyright').get('importStrategy'), 'useBundled');
  await vscode.commands.executeCommand('margin.openLab');
  const document = await until(() => {
    const doc = vscode.window.activeTextEditor?.document;
    return doc?.fileName.endsWith('yo.py') ? doc : undefined;
  }, 'the real lab document');
  assert.equal(document.uri.scheme, 'file', 'Lab must be a regular runnable file');
  assert.equal(vscode.workspace.getWorkspaceFolder(document.uri)?.uri.scheme, 'file');
  const diagnostics = await until(() => {
    const items = vscode.languages.getDiagnostics(document.uri);
    return items.some(item => /indented block/i.test(item.message)) ? items : undefined;
  }, 'the Python indentation diagnostic');
  const commands = await vscode.commands.getCommands(true);
  for (const command of ['margin.guide', 'margin.run', 'margin.internal.annotate', 'margin.internal.pointAt', 'margin.internal.typing']) {
    assert.ok(commands.includes(command), `Missing command: ${command}`);
  }
  const feedback = { uri: document.uri.toString(), version: document.version, note: { kind: 'tip', line: 5, message: 'Test hint' } };
  for (const change of [{ uri: 'file:///different.py' }, { version: document.version - 1 }, { note: { ...feedback.note, line: 0 } },
    { note: { ...feedback.note, message: 3 } }, { note: { ...feedback.note, detail: true } }, { note: { ...feedback.note, kind: 'unknown' } }]) {
    assert.equal(await vscode.commands.executeCommand('margin.internal.typing', { ...feedback, ...change }), false);
  }
  assert.equal(await vscode.commands.executeCommand('margin.internal.typing', feedback), true);
  await vscode.commands.executeCommand('margin.internal.typing', { uri: feedback.uri, version: feedback.version });
  const config = vscode.workspace.getConfiguration('margin');
  assert.equal(config.inspect('pauseSeconds').defaultValue, 1.2);
  assert.equal(config.inspect('typingHints').defaultValue, true);
  assert.equal(config.inspect('followCursor').defaultValue, true);
  const result = { labScheme: document.uri.scheme, language: document.languageId,
    diagnostics: diagnostics.map(item => ({ line: item.range.start.line + 1, message: item.message, source: item.source })),
    coreTutorCommandsPresent: true, typingGuard: 'passed', localHintsDefault: true, reviewDelayDefault: 1.2 };
  await fs.writeFile(path.join(process.env.MARGIN_TEST_OUTPUT, 'workbench-integration.json'), JSON.stringify(result, null, 2));
  console.log('MARGIN_WORKBENCH_PASS ' + JSON.stringify(result));
};
