/* All model content is rendered as text nodes. No HTML or command links are accepted. */
const vscode = acquireVsCodeApi();
const $ = id => document.getElementById(id);
const send = (command, value) => vscode.postMessage({ command, value });
let state = {};
let editingGoal = false;
let conversationSignature = '';
function text(id, value) { $(id).textContent = value || ''; }
function visible(id, condition) { $(id).hidden = !condition; }
function element(tag, className, value) { const node = document.createElement(tag); if (className) node.className = className; if (value) node.textContent = value; return node; }
function inline(parent, value) {
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let end = 0;
  for (const match of value.matchAll(pattern)) {
    parent.append(document.createTextNode(value.slice(end, match.index)));
    parent.append(element(match[0][0] === '`' ? 'code' : 'strong', '', match[0].slice(match[0][0] === '`' ? 1 : 2, match[0][0] === '`' ? -1 : -2)));
    end = match.index + match[0].length;
  }
  parent.append(document.createTextNode(value.slice(end)));
}
function markdown(parent, value) {
  const parts = value.split(/```[^\n]*\n([\s\S]*?)(?:```|$)/g);
  parts.forEach((part, index) => {
    if (index % 2) { const pre = element('pre'); pre.append(element('code', '', part.trimEnd())); parent.append(pre); return; }
    for (const paragraph of part.trim().split(/\n\s*\n/)) {
      if (!paragraph) continue;
      if (/^(?:[-*]|\d+\.)\s/.test(paragraph)) {
        const list = element('ul');
        for (const line of paragraph.split('\n')) { const li = element('li'); inline(li, line.replace(/^(?:[-*]|\d+\.)\s/, '')); list.append(li); }
        parent.append(list);
      } else { const p = element('p'); inline(p, paragraph.replace(/^#{1,4}\s/, '')); parent.append(p); }
    }
  });
}
function render(next) {
  state = next;
  document.body.classList.toggle('tutor-busy', !!next.busy);
  document.body.classList.toggle('tutor-paused', !next.live);
  document.body.classList.toggle('reduce-motion', !!next.reduceMotion);
  $('live').querySelector('.dot').className = 'dot' + (next.live ? '' : ' paused');
  text('live-label', next.busy ? 'Thinking…' : next.live ? 'Watching' : 'Paused');
  $('live').setAttribute('aria-pressed', String(next.live));
  $('live').title = next.live ? 'Pause live help' : 'Resume live help';
  text('live-status', next.busy || next.liveStatus);
  $('ask-input').placeholder = next.file ? `What do you want to do in ${next.file}?` : 'What do you want to do?';
  $('ask-send').disabled = !!next.busy;
  text('goal-text', next.goal || 'Add your assignment or tell me what you want to learn.');
  visible('goal-form', editingGoal || !next.goal); visible('goal-text', !editingGoal && !!next.goal);
  if (!editingGoal && document.activeElement !== $('goal-input')) $('goal-input').value = next.goal || '';
  $('references').replaceChildren(...(next.references || []).map(name => {
    const item = element('div', 'reference'); item.append(element('span', '', name));
    const remove = element('button', 'quiet', '×'); remove.title = 'Remove ' + name; remove.onclick = () => send('removeContext', name); item.append(remove); return item;
  }));
  visible('settings', next.settings); text('connection-message', next.connection.message);
  visible('login', !next.connection.subscription && !next.connection.loggingIn); $('login').disabled = !next.connection.ready;
  visible('cancel-login', next.connection.loggingIn); visible('auth-form', !!next.connection.prompt); text('auth-label', next.connection.prompt);
  const models = next.connection.models || [];
  if (JSON.stringify(models) !== $('model').dataset.models) {
    $('model').replaceChildren(...models.map(model => { const option = element('option', '', model.name || model.id); option.value = model.id; return option; }));
    $('model').dataset.models = JSON.stringify(models);
  }
  if (document.activeElement !== $('model')) $('model').value = next.model;
  if (document.activeElement !== $('effort')) $('effort').value = next.effort;
  visible('welcome', !next.lesson && !next.observation && !next.history.length && !next.settings);
  visible('walkthrough', !!next.lesson);
  if (next.lesson) {
    const lesson = next.lesson; text('lesson-title', lesson.title);
    $('progress-bar').style.width = `${Math.round((lesson.index / Math.max(1, lesson.steps.length)) * 100)}%`;
    $('steps').replaceChildren(...lesson.steps.map((step, index) => {
      const row = element('li', 'step' + (index === lesson.index ? ' active' : index < lesson.index ? ' done' : ''));
      row.append(element('span', 'step-number', index < lesson.index ? '✓' : String(index + 1)));
      const content = element('div', 'step-content'); content.append(element('div', 'step-title', step.title));
      if (index === lesson.index) {
        content.append(element('p', 'next-action', step.action));
        if (step.code) content.append(element('pre', 'code', step.code));
        content.append(element('p', 'muted small', step.explanation));
      }
      row.append(content); return row;
    }));
    visible('stale', lesson.stale); text('stale', next.live ? 'Keep coding. I’ll check your change when you pause.' : 'Your code changed. Choose Check now when you’re ready.'); $('show-step').disabled = lesson.stale;
    $('check-step').disabled = !!next.busy;
    text('check-step', lesson.steps[lesson.index]?.target === 'code' ? 'Check now' : 'Show target');
    text('show-step', lesson.steps[lesson.index]?.target === 'code' ? 'Point at it' : 'Show me');
  }
  visible('observation', !!next.observation && !next.lesson);
  if (next.observation) {
    const hint = next.observation;
    text('observation-line', hint.line ? `Line ${hint.line}` : ''); text('observation-title', hint.title); text('observation-action', hint.action); text('observation-text', hint.explanation);
    visible('observation-code', !!hint.code); text('observation-code', hint.code);
  }
  visible('notice', !!next.notice); text('notice', next.notice); visible('error', !!next.error); text('error', next.error);
  const signature = JSON.stringify(next.history);
  if (signature !== conversationSignature) {
    const scroll = $('scroll-area'); const nearBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 100;
    $('conversation').replaceChildren(...next.history.filter(message => message.text).map(message => {
      const item = element('article', 'message'); item.append(element('div', 'message-role', message.role === 'user' ? 'You' : '✦ Margin'));
      const body = element('div', 'message-body'); markdown(body, message.text); item.append(body); return item;
    }));
    conversationSignature = signature; if (nearBottom) scroll.scrollTop = scroll.scrollHeight;
  }
  visible('busy', !!next.busy); text('busy-text', next.busy);
  $('send').disabled = !!next.busy; text('run', next.running ? '□ Stop run' : '▷ Run');
  $('connection-dot').className = 'dot' + (next.connection.subscription ? '' : ' paused');
  text('model-label', next.connection.subscription ? next.model + ' · Codex' : next.connection.message);
}
document.addEventListener('click', event => { const target = event.target.closest('[data-command]'); if (target && !target.disabled) send(target.dataset.command); });
$('live').onclick = () => send('live'); $('settings-toggle').onclick = () => send('settings');
$('edit-goal').onclick = () => { editingGoal = !editingGoal; render(state); if (editingGoal) $('goal-input').focus(); };
$('goal-form').onsubmit = event => { event.preventDefault(); editingGoal = false; send('goal', $('goal-input').value); };
$('ask-form').onsubmit = event => { event.preventDefault(); const question = $('ask-input').value.trim(); if (!question || state.busy) return; $('ask-input').value = ''; send('ask', question); };
$('chat-form').onsubmit = event => { event.preventDefault(); const question = $('question').value.trim(); if (!question || state.busy) return; $('question').value = ''; send('chat', question); };
$('question').onkeydown = event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); $('chat-form').requestSubmit(); } };
$('save-settings').onclick = () => vscode.postMessage({ command: 'saveSettings', model: $('model').value, effort: $('effort').value });
$('auth-form').onsubmit = event => { event.preventDefault(); send('authResponse', $('auth-value').value); $('auth-value').value = ''; };
window.addEventListener('message', event => { if (event.data.type === 'state') render(event.data); });
send('ready');
