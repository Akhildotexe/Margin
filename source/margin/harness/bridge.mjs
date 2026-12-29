import prompts from './prompts.cjs';
import { expiredLogin, readCodexUsage } from './usage.mjs';
import { createInterface } from 'node:readline';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createAgentSession, ModelRuntime, SessionManager, SettingsManager, DefaultResourceLoader } from '@earendil-works/pi-coding-agent';

const { promptFor, contextFor } = prompts;
const provider = 'openai-codex';
const emit = value => process.stdout.write(JSON.stringify(value) + '\n');
const appData = process.env.MARGIN_DATA_DIR || (process.platform === 'win32' ? join(process.env.APPDATA || join(homedir(), 'AppData/Roaming'), 'Margin', 'Pi') : join(homedir(), 'Library/Application Support/Margin Native'));
await mkdir(appData, { recursive: true });
const runtime = await ModelRuntime.create({ modelsPath: null, allowModelNetwork: false, signal: AbortSignal.timeout(20000) });
const sessions = new Map();
let loginController, authPrompt;
function status(id) {
  const models = runtime.getModels(provider).map(m => ({ id: m.id, name: m.name }));
  const piModels = runtime.getAvailableSnapshot().filter(m => m.provider !== provider || runtime.isUsingSubscription(provider))
    .map(({ id, name, provider }) => ({ id, name, provider }));
  emit({ id, type: 'status', piModels, subscription: runtime.isUsingSubscription(provider), configured: runtime.hasConfiguredAuth(provider), models, harness: 'Pi 0.85.1' });
}
async function handle(request) {
  const { id, type } = request;
  try {
    if (type === 'status') return status(id);
    if (type === 'abort') { const s = sessions.get(request.target); if (s) { s.controller.abort(); await s.session?.abort(); } return emit({ id, type: 'aborted' }); }
    if (type === 'cancel_login') { if (loginController?.id === id) loginController.controller.abort(); return; }
    if (type === 'auth_response') { if (authPrompt?.id === id) authPrompt.resolve(String(request.value || '')); return; }
    if (type === 'login') {
      loginController?.controller.abort();
      const controller = new AbortController();
      loginController = { id, controller };
      try {
        await runtime.login(provider, 'oauth', {
          signal: controller.signal,
          notify: event => {
            if (!controller.signal.aborted && event.type === 'auth_url') emit({ id, type: 'auth_event', event: { url: event.url } });
          },
          prompt: prompt => {
            // Pi 0.85 presents a choice before it starts OAuth. A choice is not a code entry.
            if (prompt.type === 'select' && prompt.options?.some(option => option.id === 'browser')) return Promise.resolve('browser');
            if (prompt.type !== 'manual_code') throw new Error('Unexpected login step');
            return new Promise((resolve, reject) => {
              const clear = () => {
                controller.signal.removeEventListener('abort', cancel);
                prompt.signal?.removeEventListener('abort', cancel);
                if (authPrompt?.id === id) authPrompt = undefined;
              };
              const cancel = () => { clear(); reject(new Error('Login cancelled')); };
              if (controller.signal.aborted || prompt.signal?.aborted) { cancel(); return; }
              authPrompt = { id, resolve: value => { clear(); resolve(value); } };
              controller.signal.addEventListener('abort', cancel, { once: true });
              prompt.signal?.addEventListener('abort', cancel, { once: true });
              emit({ id, type: 'auth_prompt', promptType: 'manual_code' });
            });
          },
        });
        if (!controller.signal.aborted) { emit({ id, type: 'login_complete' }); status(id); }
      } catch {
        if (!controller.signal.aborted) emit({ id, type: 'error', message: 'ChatGPT sign-in could not finish. Start a new sign-in and try again.' });
      } finally {
        if (loginController?.controller === controller) loginController = undefined;
      }
      return;
    }
    if (request.apiKey !== undefined || type === 'claude_models' || (type === 'prompt' && request.agent && request.agent !== 'chatgpt')) {
      throw new Error('Unsupported tutor provider. Open Usage to manage terminal agents.');
    }
    if (type === 'codex_usage') {
      const controller = new AbortController();
      sessions.set(id, { controller });
      const timer = setTimeout(() => controller.abort(), 18000);
      try {
        const limits = await readCodexUsage(runtime, controller.signal);
        emit({ id, type: 'profile', profile: { limits } });
      } catch (error) {
        const message = error?.issue === 'expired' ? 'Sign in again to view ChatGPT usage.' : 'ChatGPT usage is unavailable. Try refreshing or check your plan online.';
        emit({ id, type: 'error', issue: error?.issue || 'network', message });
      } finally { clearTimeout(timer); sessions.delete(id); }
      return;
    }
    if (type !== 'prompt') throw new Error('Unknown harness command.');
    const selected = request.piProvider || provider;
    if (request.piProvider && !runtime.getAvailableSnapshot().some(m => m.provider === selected && m.id === request.model)) {
      throw new Error('Pi model unavailable.');
    }
    if (selected === provider && !runtime.isUsingSubscription(provider)) throw new Error('Sign in with ChatGPT in Settings to connect your Codex subscription.');
    const model = runtime.getModel(selected, request.model || 'gpt-6-astra');
    if (!model) throw new Error('That model is not available in Pi’s Codex model catalog. Choose another model in Settings.');
    const controller = new AbortController();
    const entry = { session: null, controller }; sessions.set(id, entry);
    const timer = setTimeout(() => { controller.abort(); entry.session?.abort(); }, 120000);
    try {
      const settings = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
      const loader = new DefaultResourceLoader({ cwd: appData, agentDir: appData, settingsManager: settings, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true, systemPromptOverride: () => promptFor(request) });
      await loader.reload();
      if (controller.signal.aborted) throw new Error('Request cancelled.');
      const { session } = await createAgentSession({ cwd: appData, agentDir: appData, modelRuntime: runtime, model, tools: [], noTools: 'all', resourceLoader: loader, settingsManager: settings, sessionManager: SessionManager.inMemory(appData), thinkingLevel: request.effort || 'medium' });
      entry.session = session;
      controller.signal.addEventListener('abort', () => session.abort(), { once: true });
      let full = '', reportedError;
      session.subscribe(event => {
        if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
          const text = event.assistantMessageEvent.delta; full += text; emit({ id, type: 'delta', text });
        }
        if (event.type === 'message_end' && event.message?.role === 'assistant' && event.message.errorMessage) reportedError = event.message.errorMessage;
      });
      await session.prompt(JSON.stringify(contextFor(request)), { expandPromptTemplates: false });
      if (controller.signal.aborted) throw new Error('Request stopped.');
      if (reportedError) throw new Error(reportedError);
      if (!full.trim()) throw new Error('Pi returned no response. Check your subscription connection or try another model.');
      emit({ id, type: 'done', text: full, model: model.id });
    } finally { clearTimeout(timer); entry.session?.dispose(); sessions.delete(id); }
  } catch (error) {
    if (expiredLogin(error)) emit({ id, type: 'error', issue: 'expired', message: 'Sign in again with ChatGPT.' });
    else emit({ id, type: 'error', message: error.message || String(error) });
  }
}
createInterface({ input: process.stdin, terminal: false }).on('line', line => {
  try { const request = JSON.parse(line); void handle(request); } catch { emit({ type: 'error', message: 'Invalid harness request.' }); }
}).on('close', () => { for (const entry of sessions.values()) { entry.controller.abort(); entry.session?.abort(); } loginController?.controller.abort(); if (sessions.size) setTimeout(() => process.exit(0), 1300); else process.exit(0); });
status('startup');
