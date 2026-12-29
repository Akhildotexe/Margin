/* All model content is rendered as text nodes. No HTML or command links are accepted. */
const vscode = acquireVsCodeApi();
const $ = id => document.getElementById(id);
const runShortcut = $('run').querySelector('kbd').textContent;
const assistantName = $('agent-name').textContent;
const send = (command, value) => vscode.postMessage({ command, value, agent: state.agent });
let state = {};
let editingGoal = false;
let toolsOpen = false;
let chatMode = false;
let conversationSignature = '';
let stepsSignature = '';
function text(id, value) { if ($(id).textContent !== (value || '')) $(id).textContent = value || ''; }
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
const keywords = 'def|class|return|if|elif|else|for|while|in|not|and|or|is|import|from|as|try|except|finally|with|lambda|pass|break|continue|None|True|False|function|const|let|var|new|async|await|export|default|switch|case|throw|catch|typeof|instanceof|null|undefined|true|false|this|void|int|float|double|char|bool|string|public|private|static|struct|enum|interface|type|extends|implements|func|guard|self|nil|using|namespace|auto|print';
/** A small colourer for teaching snippets. It marks comments, strings, numbers, keywords and calls and leaves the rest alone. */
function highlight(parent, code, language) {
  const hash = /^(py|python|sh|bash|zsh|shell|rb|ruby|ya?ml|toml|r)$/i.test(language) || (!language && !/^\s*#include|\/\/|;\s*$/m.test(code));
  const comment = hash ? '#.*$' : '\\/\\/.*$|\\/\\*[\\s\\S]*?\\*\\/';
  const pattern = new RegExp(`(${comment})|("(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'|\`(?:\\\\.|[^\`\\\\])*\`)|\\b(\\d+(?:\\.\\d+)?)\\b|\\b(${keywords})\\b|\\b([A-Za-z_]\\w*)(?=\\s*\\()`, 'gm');
  const names = ['tok-c', 'tok-s', 'tok-n', 'tok-k', 'tok-f'];
  let last = 0;
  for (const match of code.matchAll(pattern)) {
    if (match.index > last) parent.append(document.createTextNode(code.slice(last, match.index)));
    parent.append(element('span', names[match.slice(1).findIndex(group => group !== undefined)], match[0]));
    last = match.index + match[0].length;
  }
  if (last < code.length) parent.append(document.createTextNode(code.slice(last)));
}
/** Code in an answer: a rounded card with the language, a copy button and coloured code. */
function codeBlock(code, language) {
  const block = element('div', 'code-block'), head = element('div', 'code-head'), copy = element('button', 'code-copy quiet', 'Copy');
  copy.type = 'button';
  copy.addEventListener('click', () => { navigator.clipboard.writeText(code).then(() => { copy.textContent = 'Copied'; copy.classList.add('copied'); setTimeout(() => { copy.textContent = 'Copy'; copy.classList.remove('copied'); }, 1400); }, () => { }); });
  head.append(element('span', 'code-lang', (language || 'code').toLowerCase()), copy);
  const pre = element('pre'), body = element('code');
  highlight(body, code, language);
  pre.append(body); block.append(head, pre);
  return block;
}
function markdown(parent, value) {
  const parts = value.split(/```([^\n]*)\n([\s\S]*?)(?:```|$)/g);
  parts.forEach((part, index) => {
    if (index % 3 === 1) return;
    if (index % 3 === 2) { parent.append(codeBlock(part.trimEnd(), parts[index - 1].trim())); return; }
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
// Keystrokes update only the current example and note. Keep the lesson, selection and scroll in place.
function renderTyping(feedback) {
  const note = !state.settings && feedback?.note;
  visible('typing-note', !!note);
  visible('live-status', !note);
  renderWelcome();
  if (note) {
    $('typing-note').className = note.kind;
    text('typing-line', `Line ${note.line}`);
    text('typing-source', note.source || (note.kind === 'problem' ? 'Diagnostic' : 'Local hint'));
    text('typing-message', note.detail || note.message);
    visible('typing-example', !!note.example);
    text('typing-example', note.example);
  }
  const example = state.lesson ? $('steps').querySelector('.step.active pre') : $('observation-code');
  if (!example) return;
  const code = (state.lesson?.steps[state.lesson.index]?.code || state.observation?.code || '').trim().replace(/\r\n/g, '\n');
  const matched = Math.min(feedback?.matched || 0, code.length);
  example.classList.toggle('matched', !!matched && matched === code.length);
  if (!matched && !example.querySelector('.typed')) return;
  example.replaceChildren(element('span', 'typed', code.slice(0, matched)), document.createTextNode(code.slice(matched)));
  if (state.lesson?.stale && matched && matched === code.length) {
    text('stale', 'Matches the example. The step still needs a review.');
  } else if (state.lesson?.stale) {
    text('stale', staleMessage(state));
  }
}
function staleMessage(next) {
  if (!next.live || !next.connection.subscription) return 'Your code changed. Choose Check now when you’re ready.';
  if (next.lesson.steps[next.lesson.index]?.check === 'run') return 'Run this version with ' + runShortcut + ' to check the result.';
  return 'Keep coding. I’ll check your change when you pause.';
}
function inSession() {
  return !!(state.starter || state.lesson || state.observation || state.history?.length || state.busy);
}
function renderTools() {
  const compact = inSession() && (!state.running || !!state.starter);
  visible('tools-toggle', compact);
  visible('tools', !compact || toolsOpen || editingGoal);
  $('tools-toggle').setAttribute('aria-expanded', String(toolsOpen || editingGoal));
  visible('clear', !!state.history?.length);
  text('goal-label', state.goal ? 'Edit goal' : 'Set a goal');
  $('edit-goal').setAttribute('aria-expanded', String(editingGoal));
  visible('goal-form', editingGoal);
  visible('saved-goal', !editingGoal && !state.starter && !!state.goal);
  visible('guide-file', !state.goal);
  text('goal-text', state.goal);
}
function renderWelcome() {
  visible('welcome', !state.feedback?.note && !inSession() && !editingGoal && !state.goal);
}
function setMode(chat) {
  chatMode = chat;
  $('guide-mode').setAttribute('aria-pressed', String(!chat));
  $('chat-mode').setAttribute('aria-pressed', String(chat));
  text('prompt-label', chat ? 'Ask ' + assistantName : 'Describe what you want to do');
  const action = chat ? 'Send message' : 'Start walkthrough';
  $('ask-send').title = action + ' (Enter)';
  $('ask-send').setAttribute('aria-label', action);
  const file = state.file && state.file.length <= 24 ? state.file : 'your code';
  $('ask-input').placeholder = chat ? (state.file ? `Ask about ${file}…` : 'Ask a question…') : 'Walk me through…';
}
function editGoal(open) {
  editingGoal = open;
  if (open) $('goal-input').value = state.goal || '';
  renderTools();
  renderWelcome();
  $(open ? 'goal-input' : 'edit-goal').focus();
}
function render(next) {
  const openingSettings = next.settings && !state.settings;
  const signature = JSON.stringify(next.history);
  const scroll = $('scroll-area');
  const startedChat = next.chatting && !state.chatting;
  const nearEnd = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= 16;
  const followChat = !next.settings && (startedChat || (nearEnd && (
    (signature !== conversationSignature && next.history.length && (!next.lesson || next.chatting || state.chatting)) ||
    (next.error && next.error !== state.error) || (next.notice && next.notice !== state.notice))));
  $('agent-select').classList.toggle('linked', !!next.connection.subscription);
  $('agent-select').setAttribute('aria-label', assistantName + (next.connection.subscription ? ', connected. Manage providers and usage' : '. Connect a provider'));
  if (next.starter && !state.starter) chatMode = next.starter.style === 'build';
  visible('first-step', !!next.starter && !next.lesson && !next.observation && !next.busy && !next.history?.length);
  if (next.starter) {
    text('starter-heading', next.starter.style === 'build' ? 'Ready to try' : 'Your first step');
    text('starter-goal', next.goal);
    text('starter-next', next.trusted ? next.starter.next :
      'Review the code in ' + next.file + ' before running it. Only trust this folder if you know where its code came from.');
    text('starter-run', next.running ? 'Stop' : !next.trusted ? 'Review folder' : next.language === 'html' ? 'Open in browser' : 'Run ' + next.file);
  }
  state = next;
  document.body.classList.toggle('tutor-busy', !!next.busy);
  document.body.classList.toggle('tutor-paused', !next.live);
  document.body.classList.toggle('reduce-motion', !!next.reduceMotion);
  $('live').querySelector('.dot').className = 'dot' + (next.live ? '' : ' paused');
  text('live-label', next.busy ? 'Thinking…' : next.live ? 'Live help' : 'Paused');
  $('live').setAttribute('aria-pressed', String(next.live));
  $('live').title = next.live ? 'Pause live help' : 'Resume live help';
  text('live-status', next.busy || next.liveStatus);
  setMode(chatMode);
  $('ask-send').disabled = !!next.busy;
  renderTools();
  $('references').replaceChildren(...(next.references || []).map(name => {
    const item = element('div', 'reference'); item.append(element('span', '', name));
    const remove = element('button', 'quiet', '×'); remove.title = 'Remove ' + name; remove.onclick = () => send('removeContext', name); item.append(remove); return item;
  }));
  visible('settings', next.settings);
  // Show the actual routing details in Connection, separate from the speaker.
  text('connection-message', next.connection.subscription ? (next.tutorLabel || 'Codex · ' + next.model) : next.connection.message);
  const codex = next.agent === 'chatgpt';
  for (const id of ['reconnect', 'model', 'model-title', 'effort-label', 'effort']) visible(id, codex);
  visible('login', codex && !next.connection.subscription && !next.connection.loggingIn); $('login').disabled = !next.connection.ready;
  const models = next.connection.models || [];
  if (JSON.stringify(models) !== $('model').dataset.models) {
    $('model').replaceChildren(...models.map(model => { const option = element('option', '', model.name || model.id); option.value = model.id; return option; }));
    $('model').dataset.models = JSON.stringify(models);
  }
  if (openingSettings || !$('model').value || next.agent !== 'chatgpt') $('model').value = next.model;
  if (openingSettings) {
    $('effort').value = next.effort;
    $('typing-hints').checked = !!next.typingHints;
    $('follow-cursor').checked = !!next.followCursor;
    $('review-delay').value = String(next.pauseSeconds);
  }
  visible('workspace', !next.settings);
  visible('composer', !next.settings);
  if (openingSettings) scroll.scrollTop = 0;
  visible('walkthrough', !!next.lesson);
  if (next.lesson) {
    const lesson = next.lesson; text('lesson-title', lesson.title);
    $('progress-bar').style.width = `${Math.round((lesson.index / Math.max(1, lesson.steps.length)) * 100)}%`;
    // Keep the reader's scroll anchor and text selection during status updates.
    const signature = JSON.stringify([lesson.index, lesson.steps]);
    if (stepsSignature !== signature) {
      stepsSignature = signature;
      $('steps').replaceChildren(...lesson.steps.map((step, index) => {
        const row = element('li', 'step' + (index === lesson.index ? ' active' : index < lesson.index ? ' done' : ''));
        row.append(element('span', 'step-number', index < lesson.index ? '✓' : String(index + 1)));
        const content = element('div', 'step-content'); content.append(element('div', 'step-title', step.title));
        if (index === lesson.index) {
          content.append(element('p', 'next-action', step.action));
          if (step.code) { const sample = element('pre', 'code'); highlight(sample, step.code, ''); content.append(sample); }
          content.append(element('p', 'muted small', step.explanation));
        }
        row.append(content); return row;
      }));
    }
    visible('stale', lesson.stale); text('stale', staleMessage(next)); $('show-step').disabled = lesson.stale;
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
  if (signature !== conversationSignature) {
    $('conversation').replaceChildren(...next.history.filter(message => message.text).map(message => {
      // Older sessions saved a provider in author. The role identifies the
      // speaker across model changes, including for those restored replies.
      const item = element('article', 'message');
      const user = message.role === 'user';
      item.append(element('div', user ? 'message-role' : 'message-role assistant', user ? 'You' : assistantName));
      const body = element('div', 'message-body'); markdown(body, message.text); item.append(body); return item;
    }));
    conversationSignature = signature;
  }
  visible('busy', !!next.busy); text('busy-text', next.busy);
  text('run-label', next.running ? 'Stop run' : 'Run file');
  $('run').title = next.running ? 'Stop run' : 'Run current file (' + runShortcut + ')';
  text('model-label', next.connection.subscription ? 'Model' : 'Choose model');
  visible('model-label', !next.settings);
  renderTyping(next.feedback);
  if (followChat) scroll.scrollTop = scroll.scrollHeight;
}
document.addEventListener('click', event => { const target = event.target.closest('[data-command]'); if (target && !target.disabled) send(target.dataset.command); });
$('live').onclick = () => send('live');
$('tools-toggle').onclick = () => {
  toolsOpen = !(toolsOpen || editingGoal);
  if (!toolsOpen) editingGoal = false;
  renderTools();
  if (toolsOpen) $('tools').scrollIntoView({ block: 'nearest' });
};
$('edit-goal').onclick = () => editGoal(!editingGoal);
$('cancel-goal').onclick = () => editGoal(false);
$('goal-input').onkeydown = event => { if (event.key === 'Escape') editGoal(false); };
$('goal-form').onsubmit = event => {
  event.preventDefault();
  const goal = $('goal-input').value.trim();
  editingGoal = false;
  send('goal', goal);
  $('edit-goal').focus();
};
$('more').ontoggle = () => { if ($('more').open) $('more').scrollIntoView({ block: 'nearest' }); };
$('guide-mode').onclick = () => { setMode(false); $('ask-input').focus(); };
$('chat-mode').onclick = () => { setMode(true); $('ask-input').focus(); };
$('ask-form').onsubmit = event => {
  event.preventDefault();
  const question = $('ask-input').value.trim();
  if (!question || state.busy) return;
  if (!state.connection?.subscription) { send('chooseTutor'); return; }
  if (!chatMode && state.guideUnavailable) {
    text('error', state.guideUnavailable);
    visible('error', true);
    $('error').scrollIntoView({ block: 'nearest' });
    return;
  }
  $('ask-input').value = '';
  toolsOpen = false;
  send(chatMode ? 'chat' : 'ask', question);
};
$('ask-input').onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $('ask-form').requestSubmit();
  }
};
$('save-settings').onclick = () => {
  if ($('review-delay').reportValidity()) vscode.postMessage({ command: 'saveSettings', agent: state.agent, model: $('model').value, effort: $('effort').value,
    typingHints: $('typing-hints').checked, followCursor: $('follow-cursor').checked, pauseSeconds: $('review-delay').valueAsNumber });
};

window.addEventListener('message', event => {
  if (event.data.type === 'state') render(event.data);
  if (event.data.type === 'typing') { state.feedback = event.data.feedback; renderTyping(state.feedback); }
});
send('ready');
