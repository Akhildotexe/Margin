/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append, clearNode, getWindow } from '../../../../base/browser/dom.js';
import { Disposable, DisposableStore, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { AgentLimits, resetTime, usageValue, UsageWindow } from './marginAgentUsage.js';
import { MarginPopover } from './marginPopover.js';
import { MarginConnection } from './marginWelcome.js';
import './marginAgents.css';

interface Provider { linked: boolean; checking: boolean; error?: string; limits?: AgentLimits }
interface BrowserLogin { linked?: boolean; pending?: boolean; error?: string }
interface TutorModel { id: string; name: string; source: string; active: boolean }
interface LocalProvider extends BrowserLogin { id: string; name: string; installed: boolean; running: boolean }
export interface AgentStatus {
	local?: LocalProvider[];
	models?: TutorModel[];
	tutorLabel?: string;
	claudeModel?: string;
	ready: boolean;
	terminal?: BrowserLogin & { running: boolean; starting: boolean; limits?: AgentLimits; error?: string };
	chatgpt: Provider & { connection: MarginConnection };
}
const title = localize('agents.title', "Usage");
const preference = 'margin.usage.used';

export class MarginAgents extends Disposable {
	readonly root = $<HTMLButtonElement>('button.margin-bar-button.margin-bar-agents', { type: 'button', 'aria-label': title, 'aria-haspopup': 'dialog', 'aria-expanded': 'false' });
	private readonly panel = $('div.margin-surface.margin-agents', { 'aria-label': title });
	private readonly popup = this._register(new MutableDisposable<MarginPopover>());
	private readonly controls = this._register(new DisposableStore());
	private readonly ticker = this._register(new MutableDisposable());
	private readonly label = append(this.root, $('span.margin-bar-text'));
	private used: boolean;
	private provider = 'all';
	private managing = false;
	private readonly enabled = new Set<string>();
	private failed = false;
	private refreshing = false;
	private state?: AgentStatus;

	constructor(private readonly host: HTMLElement, private readonly commands: ICommandService, private readonly storage: IStorageService) {
		super();
		for (const id of storage.get('margin.usage.providers', StorageScope.PROFILE, 'claude').split(',')) {
			if (id) { this.enabled.add(id); }
		}
		this.used = storage.getBoolean(preference, StorageScope.PROFILE, false);
		this.root.prepend($('span.codicon.codicon-dashboard', { 'aria-hidden': 'true' }));
		this._register(addDisposableListener(this.root, 'click', () => this.toggle()));
		this.updateLabel();
	}

	update(state: AgentStatus): void {
		if (!state?.chatgpt?.connection) { return; }
		this.state = state; this.failed = false;
		this.updateLabel();
		if (this.popup.value?.visible) {
			this.render();
			if (this.refreshing && state.ready) { this.refreshing = false; this.run('margin.refreshAgents', false); }
		}
	}

	private updateLabel(): void {
		const state = this.state;
		const first = state?.chatgpt.limits?.windows[0];
		const value = first && usageValue(first, this.used, Date.now());
		this.label.textContent = localize('agents.usage', "Usage");
		this.root.classList.toggle('low', !!value?.low);
		this.root.title = value && first ? localize('agents.summary', "{0} · {1} · {2} {3}", title, first.label, value.text, this.used ? localize('agents.used', "used") : localize('agents.left', "left")) : title;
	}
	private run(command: string, ...args: unknown[]): void {
		void this.commands.executeCommand(command, ...args).catch(() => {
			this.failed = true;
			if (this.popup.value?.visible) { this.render(); }
		});
	}

	toggle(): void {
		if (this.popup.value?.visible) { this.popup.value.hide(true); return; }
		const anchor = this.host.querySelector<HTMLButtonElement>('.margin-start .ms-agents') ?? this.root;
		this.popup.value = new MarginPopover(this.host, anchor, this.panel);
		this.failed = false; this.managing = false; this.provider = 'all'; this.render();
		this.popup.value.show();
		const win = getWindow(this.host);
		const clock = win.setInterval(() => {
			if (!this.popup.value?.visible) { this.ticker.clear(); return; }
			this.updateLabel(); this.render();
		}, 30000);
		this.ticker.value = toDisposable(() => win.clearInterval(clock));
		this.reload(false);
	}

	private reload(force: boolean): void {
		this.failed = false;
		this.refreshing = !this.state?.ready;
		if (this.state?.ready) { this.run('margin.refreshAgents', force); return; }
		void this.commands.executeCommand<AgentStatus>('margin.agentStatus').then(value => {
			if (value) { this.update(value); }
			else { this.failed = true; this.render(); }
		}, () => { this.failed = true; this.render(); });
	}

	private button(host: HTMLElement, id: string, text: string, action: () => void, icon?: string, quiet = false): HTMLButtonElement {
		const button = append(host, $<HTMLButtonElement>('button', { type: 'button', 'aria-label': text }));
		button.dataset.action = id;
		if (icon) { append(button, $('span.codicon.codicon-' + icon, { 'aria-hidden': 'true' })); }
		if (!quiet) { append(button, $('span')).textContent = text; }
		else { button.classList.add('ma-icon'); button.title = text; }
		this.controls.add(addDisposableListener(button, 'click', action));
		return button;
	}

	private render(): void {
		const focused = this.panel.ownerDocument.activeElement as HTMLElement | null;
		const restore = focused && this.panel.contains(focused) ? focused.dataset.action : undefined;
		const scroll = this.panel.scrollTop;
		this.controls.clear(); clearNode(this.panel);
		const state = this.state;
		const header = append(this.panel, $('div.ma-header'));
		append(header, $('h2')).textContent = this.managing ? localize('agents.providers', "Providers") : title;
		append(header, $('span.ma-environment', {}, $('span.codicon.codicon-device-desktop', { 'aria-hidden': 'true' }),
			$('span', {}, localize('agents.env', "This computer"))));
		const manage = this.button(header, 'manage', this.managing ? localize('agents.done', "Done") : localize('agents.add', "Add provider"), () => {
			this.managing = !this.managing; this.provider = 'all'; this.render(); this.panel.scrollTop = 0;
		}, this.managing ? 'check' : 'add');
		manage.classList.add('ma-manage');
		const refreshing = !!state?.chatgpt.checking;
		const refresh = this.button(header, 'refresh', localize('agents.refresh', "Refresh usage and connections"), () => this.reload(true), 'refresh', true);
		refresh.disabled = refreshing;
		refresh.classList.toggle('ma-spinning', refreshing);
		this.button(header, 'close', localize('agents.close', "Close usage"), () => this.popup.value?.hide(true), 'close', true);
		const local = state?.local ?? [];
		if (this.managing) {
			this.catalog(local);
		} else {
			this.usage(state, local.filter(item => this.enabled.has(item.id)));
		}
		if (restore && this.popup.value?.visible) {
			const match = Array.from(this.panel.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('button, select')).find(b => !b.disabled && b.dataset.action === restore);
			(match ?? this.panel).focus({ preventScroll: true });
		}
		this.panel.scrollTop = scroll;
	}

	private providerMark(parent: HTMLElement, id: string): void {
		const mark = append(parent, $('div.ma-mark', { 'aria-hidden': 'true' }));
		if (id === 'codex') {
			mark.classList.add('ma-codex');
			return;
		}
		const icon = id === 'custom' ? 'server' : id === 'claude' ? 'claude' : id === 'gemini' ? 'google-gemini' : id === 'copilot' ? 'copilot' : id === 'antigravity' ? 'sparkle' : 'terminal';
		append(mark, $('span.codicon.codicon-' + icon));
	}

	private providerRow(id: string, name: string, description: string): HTMLElement {
		const section = append(this.panel, $('section.ma-agent.ma-provider', { 'aria-label': name }));
		section.classList.add(id);
		const row = append(section, $('div.ma-top'));
		this.providerMark(row, id);
		const details = append(row, $('div.ma-detail'));
		append(details, $('h3')).textContent = name;
		append(details, $('p')).textContent = description;
		return row;
	}

	private catalog(local: LocalProvider[]): void {
		append(this.panel, $('p.ma-help')).textContent = localize('agents.pick', "Choose a tutor model or connect an agent on this computer.");
		const choices = append(this.panel, $('div.ma-choices'));
		for (const [id, icon, name, hint] of [
			['local', 'device-desktop', localize('agents.localModel', "Local model"), "Ollama · LM Studio"],
			['pi', 'layers', 'Pi', localize('agents.piModel', "Your models")],
			['custom', 'server', localize('agents.custom', "Custom"), localize('agents.compatible', "Provider API")]
		]) {
			const add = this.button(choices, 'add-' + id, name, () => {
				this.popup.value?.hide();
				this.run('margin.addTutorModel', id);
			}, icon);
			append(add, $('small')).textContent = hint;
		}
		this.savedModels(true);
		const codex = this.providerRow('codex', 'Codex', localize('agents.codexPlan', "ChatGPT subscription"));
		append(codex, $('span.ma-active')).textContent = localize('agents.included', "Built in");
		const claude = { id: 'claude', name: 'Claude Code', installed: !!this.state?.terminal };
		for (const item of [claude, ...local]) {
			const added = this.enabled.has(item.id);
			const row = this.providerRow(item.id, item.name, item.installed ? (this.supportsLogin(item.id) ? localize('agents.browser', "Browser sign-in") : localize('agents.found', "Installed · Terminal")) : localize('agents.setupNeeded', "Setup required"));
			const label = added ? localize('agents.remove', "Remove") : localize('agents.addOne', "Add");
			const action = this.button(row, 'toggle-' + item.id, label, () => {
				if (added) { this.enabled.delete(item.id); } else { this.enabled.add(item.id); }
				this.storage.store('margin.usage.providers', Array.from(this.enabled).join(','), StorageScope.PROFILE, StorageTarget.MACHINE);
				this.render();
			}, added ? 'remove' : 'add');
			action.setAttribute('aria-label', label + ' ' + item.name);
			if (!added) { action.classList.add('ma-use'); }
		}
	}

	private savedModels(managing: boolean): void {
		for (const model of this.state?.models ?? []) {
			if (!managing && this.provider !== 'all' && this.provider !== model.id) { continue; }
			const row = this.providerRow('custom', model.name, model.source);
			if (managing) {
				this.button(row, 'remove-' + model.id, localize('agents.remove', "Remove"), () => {
					this.popup.value?.hide(); this.run('margin.removeTutorModel', model.id);
				}, 'remove');
			} else if (model.active) {
				append(row, $('span.ma-active', {}, $('span.codicon.codicon-check'), $('span', {}, localize('agents.inUse', "In use"))));
			} else {
				this.button(row, 'use-' + model.id, localize('agents.useModel', "Use in Tutor"), () => {
					this.popup.value?.hide(); this.run('margin.useTutorModel', model.id);
				}).classList.add('ma-use');
			}
		}
	}

	private supportsLogin(id: string): boolean {
		return ['claude', 'antigravity', 'copilot'].includes(id);
	}

	private login(row: HTMLElement, id: string, name: string, login: BrowserLogin): void {
		if (login.linked) {
			append(row, $('span.ma-active', {}, $('span.codicon.codicon-check'), $('span', {}, localize('agents.active', "Connected"))));
		} else {
			const label = login.pending ? localize('agents.cancel', "Cancel") : localize('agents.link', "Connect");
			const action = this.button(row, 'connect-' + id, label, () => this.run(login.pending ? 'margin.cancelAgentLogin' : 'margin.loginAgent', id));
			action.classList.add('ma-use');
			action.setAttribute('aria-label', label + ' ' + name);
		}
		if (login.error) { append(row.parentElement!, $('p.ma-error', { role: 'status' })).textContent = login.error; }
	}

	private usage(state: AgentStatus | undefined, local: LocalProvider[]): void {
		const pick = this.button(this.panel, 'pick-tutor', localize('agents.chooseTutor', "Margo"), () => {
			this.popup.value?.hide(); this.run('margin.chooseTutor');
		}, 'sparkle');
		pick.classList.add('ma-tutor');
		const name = state?.tutorLabel || localize('agents.pickTutor', "Choose a model");
		append(pick, $('strong')).textContent = name;
		append(pick, $('span.codicon.codicon-chevron-down', { 'aria-hidden': 'true' }));
		pick.setAttribute('aria-label', localize('agents.tutorSelection', "Choose Margo’s model, current selection {0}", name));
		const sub = append(this.panel, $('div.ma-sub'));
		const filter = append(sub, $('div.ma-filter'));
		const select = append(filter, $<HTMLSelectElement>('select', { 'aria-label': localize('agents.filter', "Filter providers") }));
		select.dataset.action = 'providers';
		for (const [id, label] of [['all', localize('agents.all', "All providers")], ['codex', 'Codex'], ...((this.enabled.has('claude') || state?.claudeModel) ? [['claude', 'Claude Code']] : []), ...local.map(item => [item.id, item.name]), ...(state?.models ?? []).map(item => [item.id, item.name])]) {
			append(select, $('option', { value: id })).textContent = label;
		}
		select.value = this.provider;
		append(filter, $('span.codicon.codicon-chevron-down', { 'aria-hidden': 'true' }));
		this.controls.add(addDisposableListener(select, 'change', () => { this.provider = select.value; this.render(); }));
		const direction = append(sub, $('div.ma-direction', { role: 'group', 'aria-label': localize('agents.display', "Show usage as") }));
		for (const used of [false, true]) {
			const option = this.button(direction, used ? 'used' : 'remaining', used ? localize('agents.usedTitle', "Used") : localize('agents.remaining', "Remaining"), () => {
				this.used = used;
				this.storage.store(preference, used, StorageScope.PROFILE, StorageTarget.USER);
				this.updateLabel(); this.render();
			});
			option.setAttribute('aria-pressed', String(used === this.used));
		}
		const showCodex = this.provider === 'all' || this.provider === 'codex';
		if (showCodex && (this.failed || state?.chatgpt.connection.issue === 'unavailable')) {
			append(this.panel, $('p.ma-error', { role: 'status' })).textContent = localize('agents.failed', "Couldn’t reach the tutor. Your files are still available.");
			this.button(this.panel, 'restart', localize('agents.retry', "Reconnect tutor"), () => { this.run('margin.reconnectTutor'); this.reload(false); }, 'debug-restart');
		} else if (showCodex && !state?.ready) {
			append(this.panel, $('p.ma-loading', { role: 'status' })).textContent = localize('agents.starting', "Checking your connections…");
		} else if (state && showCodex) {
			this.codex(state.chatgpt);
		}
		this.savedModels(false);
		if (state && (this.enabled.has('claude') || state.claudeModel) && (this.provider === 'all' || this.provider === 'claude')) { this.terminal(state.terminal); }
		for (const item of local) {
			if (this.provider !== 'all' && this.provider !== item.id) { continue; }
			const browser = item.installed && this.supportsLogin(item.id);
			const row = this.providerRow(item.id, item.name, browser ? this.loginHint(item) : item.running ? localize('agents.running', "Running in Terminal")
				: item.installed ? localize('agents.local', "Sign in and check usage in Terminal") : localize('agents.missing', "Not detected on this computer"));
			if (item.installed) {
				if (browser) { this.login(row, item.id, item.name, item); }
				const host = browser ? append(row.parentElement!, $('div.ma-links')) : row;
				const label = item.running ? localize('agents.show', "Show") : localize('agents.open', "Open");
				const action = this.button(host, 'open-' + item.id, browser ? localize('agents.terminalAction', "Open terminal") : label, () => { this.popup.value?.hide(); this.run('margin.openAgentTerminal', item.id); });
				action.classList.add('ma-use'); action.setAttribute('aria-label', label + ' ' + item.name);
			} else {
				this.button(row, 'setup-' + item.id, localize('agents.setup', "Set up"), () => this.run('margin.agentLink', item.id), 'link-external').classList.add('ma-use');
			}
		}
	}

	private loginHint(login: BrowserLogin): string {
		return login.pending ? localize('agents.continue', "Finish in your browser…") : login.linked ? localize('agents.signed', "Signed in on this computer") : localize('agents.browser', "Browser sign-in");
	}

	private terminal(session: AgentStatus['terminal']): void {
		const section = append(this.panel, $('section.ma-agent.claude.ma-terminal', { 'aria-label': 'Claude Code' }));
		const top = append(section, $('div.ma-top'));
		this.providerMark(top, 'claude');
		const details = append(top, $('div.ma-detail'));
		append(details, $('h3')).textContent = 'Claude Code';
		if (!session) {
			append(details, $('p')).textContent = localize('agents.missing', "Not detected on this computer");
			this.button(top, 'setup', localize('agents.setup', "Set up"), () => this.run('margin.agentLink', 'setup'), 'link-external').classList.add('ma-use');
			return;
		}
		const model = this.state?.claudeModel;
		append(details, $('p')).textContent = model && session.linked ? localize('agents.claudeInUse', "{0} · In use", model) : this.loginHint(session);
		if (session.linked) {
			this.button(top, 'use-claude', model ? localize('agents.change', "Change model") : localize('agents.useModel', "Use in Tutor"), () => {
				this.popup.value?.hide(); this.run('margin.useTutorModel', 'claude');
			}).classList.add('ma-use');
			if (session.error) { append(section, $('p.ma-error')).textContent = session.error; }
		} else { this.login(top, 'claude', 'Claude Code', session); }
		if (session.limits?.windows.length) {
			const box = append(section, $('div.ma-windows'));
			for (const window of session.limits.windows) { this.meter(box, window, Date.now()); }
		} else if (session.running) {
			append(section, $('p.ma-info', { role: 'status' })).textContent = localize('agents.fromTerminal', "Limits appear after a reply. Type /usage in Terminal for details.");
		}
		const links = append(section, $('div.ma-links'));
		const open = this.button(links, 'terminal', session.running ? localize('agents.showT', "Show terminal") : localize('agents.terminalAction', "Open terminal"), () => {
			this.popup.value?.hide(); this.run('margin.openAgentTerminal');
		}, 'terminal');
		open.disabled = session.starting || !!session.pending;
		open.setAttribute('aria-label', session.running ? localize('agents.showTerminal', "Show Claude Code") : localize('agents.launchTerminal', "Open Claude Code"));
		this.button(links, 'plan', localize('agents.claudePlan', "Claude plan usage"), () => this.run('margin.agentLink', 'claude'), 'link-external');
	}

	private codex(info: AgentStatus['chatgpt']): void {
		const section = append(this.panel, $('section.ma-agent.chatgpt', { 'aria-label': 'Codex' }));
		const top = append(section, $('div.ma-top'));
		this.providerMark(top, 'codex');
		const details = append(top, $('div.ma-detail'));
		append(details, $('h3')).textContent = 'Codex';
		const limits = info.limits;
		const plan = limits?.plan;
		append(details, $('p')).textContent = plan ? 'ChatGPT ' + plan[0].toUpperCase() + plan.slice(1) : localize('agents.sub', "ChatGPT subscription");
		if (info.linked) {
			append(top, $('span.ma-active', {}, $('span.codicon.codicon-check'), $('span', {}, localize('agents.active', "Connected"))));
		} else {
			const action = info.connection.issue === 'expired' ? localize('agents.replace', "Reconnect") : localize('agents.link', "Connect");
			const button = this.button(top, 'use-chatgpt', action, () => { this.popup.value?.hide(); this.run('margin.connect'); });
			button.classList.add('ma-use');
			button.setAttribute('aria-label', action + ' ChatGPT');
			button.disabled = info.checking || !!info.connection.loggingIn;
		}
		if (info.error) { append(section, $('p.ma-error', { role: 'status' })).textContent = info.error; }
		if (info.linked && limits?.windows.length) {
			const box = append(section, $('div.ma-windows'));
			const now = Date.now();
			for (const window of limits.windows) { this.meter(box, window, now); }
			const stamp = new Date(limits.updatedAt);
			const update = append(section, $('p.ma-update'));
			update.textContent = localize('agents.checked', "Checked at {0}", stamp.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }));
			update.title = stamp.toLocaleString();
			if (limits.credits) { update.textContent += localize('agents.credits', " · {0} credits", limits.credits); }
		} else if (!info.error && (info.linked || info.checking)) {
			append(section, $('p.ma-info', { role: 'status' })).textContent = info.checking ? localize('agents.loading', "Checking limits…")
				: localize('agents.empty', "No limits reported. You can check your usage online.");
		}
		if (limits?.blocked) { append(section, $('p.ma-error')).textContent = localize('agents.blocked', "A usage limit was reached. Check your plan before trying again."); }
		const links = append(section, $('div.ma-links'));
		if (this.state?.claudeModel || this.state?.models?.some(m => m.active)) {
			this.button(links, 'use-codex', localize('agents.restore', "Switch to Codex"), () => {
				this.popup.value?.hide(); this.run('margin.useTutorModel', 'codex');
			}, 'arrow-swap');
		}
		this.button(links, 'chatgpt', localize('agents.web', "Codex plan usage"), () => this.run('margin.agentLink', 'chatgpt'), 'link-external');
	}

	private meter(box: HTMLElement, window: UsageWindow, now: number): void {
		const line = append(box, $('div.ma-meter'));
		const top = append(line, $('div.ma-row'));
		append(top, $('strong')).textContent = window.label;
		const value = usageValue(window, this.used, now);
		const when = resetTime(window.resetsAt, now);
		const reset = append(top, $('span.ma-reset'));
		if (window.resetsAt) { reset.title = new Date(window.resetsAt).toLocaleString(); }
		if (!value) {
			reset.textContent = when === 'elapsed' ? localize('agents.elapsed', "Reset passed · update pending") : localize('agents.unavailable', "Unavailable");
			return;
		}
		if (when) { reset.textContent = localize('agents.resets', "Resets in {0}", when); }
		const pct = append(top, $('strong.ma-pct'));
		pct.textContent = value.text;
		if (value.amount !== undefined && window.limit) {
			pct.title = value.amount.toLocaleString() + ' / ' + window.limit.toLocaleString();
			if (!when) { reset.textContent = pct.title; }
		}
		const bar = append(line, $('div.ma-track', { role: 'meter', 'aria-label': window.label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(value.pct),
			'aria-valuetext': this.used ? localize('agents.percentUsed', "{0} used", value.text) : localize('agents.percentLeft', "{0} remaining", value.text) }));
		bar.classList.toggle('ma-low', value.low);
		append(bar, $('div')).style.width = value.pct + '%';
	}
}
