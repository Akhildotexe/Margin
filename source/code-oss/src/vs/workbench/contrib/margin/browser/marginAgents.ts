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
export interface AgentStatus {
	active: 'chatgpt' | 'claude'; ready: boolean; busy: boolean; live: boolean;
	terminal?: { running: boolean; starting: boolean; limits?: AgentLimits; error?: string };
	chatgpt: Provider & { connection: MarginConnection };
	claude: Provider & { invalid: boolean; problem?: MarginConnection['tutorIssue']; usageModel?: string; models: number };
}
const title = localize('agents.title', "Agents & usage");
const preference = 'margin.usage.used';

export class MarginAgents extends Disposable {
	readonly root = $<HTMLButtonElement>('button.margin-bar-button.margin-bar-agents', { type: 'button', 'aria-label': title, 'aria-haspopup': 'dialog', 'aria-expanded': 'false' });
	private readonly panel = $('div.margin-surface.margin-agents', { 'aria-label': title });
	private readonly popup = this._register(new MutableDisposable<MarginPopover>());
	private readonly controls = this._register(new DisposableStore());
	private readonly ticker = this._register(new MutableDisposable());
	private readonly label = append(this.root, $('span.margin-bar-text'));
	private used: boolean;
	private failed = false;
	private refreshing = false;
	private state?: AgentStatus;

	constructor(private readonly host: HTMLElement, private readonly commands: ICommandService, private readonly storage: IStorageService) {
		super();
		this.used = storage.getBoolean(preference, StorageScope.PROFILE, false);
		this.root.prepend($('span.codicon.codicon-dashboard', { 'aria-hidden': 'true' }));
		this._register(addDisposableListener(this.root, 'click', () => this.toggle()));
		this.updateLabel();
	}

	get activeClaude(): boolean { return this.state?.active === 'claude'; }

	update(state: AgentStatus): void {
		if (!state?.chatgpt || !state.claude || !['chatgpt', 'claude'].includes(state.active)) { return; }
		this.state = state; this.failed = false;
		this.updateLabel();
		if (this.popup.value?.visible) {
			this.render();
			if (this.refreshing && state.ready) { this.refreshing = false; this.run('margin.refreshAgents', false); }
		}
	}

	private updateLabel(): void {
		const state = this.state;
		const first = state?.[state.active].limits?.windows[0];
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
		this.failed = false; this.render();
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
		append(header, $('h2')).textContent = title;
		const refreshing = !!(state?.chatgpt.checking || state?.claude.checking);
		const refresh = this.button(header, 'refresh', localize('agents.refresh', "Refresh usage and connections"), () => this.reload(true), 'refresh', true);
		refresh.disabled = !!state?.busy || refreshing;
		refresh.classList.toggle('ma-spinning', refreshing);
		this.button(header, 'close', localize('agents.close', "Close agents and usage"), () => this.popup.value?.hide(true), 'close', true);
		const sub = append(this.panel, $('div.ma-sub'));
		append(sub, $('span')).textContent = localize('agents.limits', "Usage limits");
		const direction = append(sub, $('div.ma-direction', { role: 'group', 'aria-label': localize('agents.display', "Show usage as") }));
		for (const used of [false, true]) {
			const option = this.button(direction, used ? 'used' : 'remaining', used ? localize('agents.usedTitle', "Used") : localize('agents.remaining', "Remaining"), () => {
				this.used = used;
				this.storage.store(preference, used, StorageScope.PROFILE, StorageTarget.USER);
				this.updateLabel(); this.render();
			});
			option.setAttribute('aria-pressed', String(used === this.used));
		}
		if (this.failed || state?.chatgpt.connection.issue === 'unavailable') {
			append(this.panel, $('p.ma-error', { role: 'status' })).textContent = localize('agents.failed', "Couldn’t reach the tutor. Your files are still available.");
			this.button(this.panel, 'restart', localize('agents.retry', "Reconnect tutor"), () => { this.run('margin.reconnectTutor'); this.reload(false); }, 'debug-restart');
		} else if (!state?.ready) {
			append(this.panel, $('p.ma-loading', { role: 'status' })).textContent = localize('agents.starting', "Checking your connections…");
		} else {
			this.provider('chatgpt', state);
			if (state.terminal) { this.terminal(state.terminal); }
			this.provider('claude', state);
			append(this.panel, $('p.ma-help')).textContent = localize('agents.help', "Your Tutor choice is saved for this project. Each agent keeps its own conversation.");
		}
		if (restore && this.popup.value?.visible) {
			const match = Array.from(this.panel.querySelectorAll<HTMLButtonElement>('button')).find(b => !b.disabled && b.dataset.action === restore);
			(match ?? this.panel).focus({ preventScroll: true });
		}
		this.panel.scrollTop = scroll;
	}

	private terminal(session: NonNullable<AgentStatus['terminal']>): void {
		const section = append(this.panel, $('section.ma-agent.claude.ma-terminal', { 'aria-label': 'Claude Code' }));
		const top = append(section, $('div.ma-top'));
		append(top, $('div.ma-mark', { 'aria-hidden': 'true' }, $('span.codicon.codicon-terminal')));
		const details = append(top, $('div.ma-detail'));
		append(details, $('h3')).textContent = 'Claude Code';
		append(details, $('p')).textContent = session.running ? localize('agents.inTerminal', "Running in Terminal") : localize('agents.yourPlan', "Your plan · in Terminal");
		const open = this.button(top, 'terminal', session.running ? localize('agents.show', "Show") : localize('agents.open', "Open"), () => {
			this.popup.value?.hide();
			this.run('margin.openAgentTerminal');
		});
		open.disabled = session.starting;
		open.setAttribute('aria-label', session.running ? localize('agents.showTerminal', "Show Claude Code") : localize('agents.launchTerminal', "Open Claude Code"));
		open.classList.add('ma-use');
		if (session.error) { append(section, $('p.ma-error')).textContent = session.error; }
		if (session.limits?.windows.length) {
			const box = append(section, $('div.ma-windows'));
			for (const window of session.limits.windows) { this.meter(box, window, Date.now()); }
		} else if (session.running) {
			append(section, $('p.ma-info', { role: 'status' })).textContent = localize('agents.fromTerminal', "After a reply, plan limits appear here if Claude Code shares them. Use /usage in Terminal for details.");
		}
		const links = append(section, $('div.ma-links'));
		this.button(links, 'plan', localize('agents.claudePlan', "Claude plan usage"), () => this.run('margin.agentLink', 'claude'), 'link-external');
	}

	private provider(id: AgentStatus['active'], state: AgentStatus): void {
		const info = state[id];
		const claude = id === 'claude';
		const active = state.active === id;
		const usable = info.linked && (!claude || (!state.claude.invalid && !!state.claude.models));
		const name = claude ? 'Claude' : 'ChatGPT';
		const section = append(this.panel, $('section.ma-agent.' + id, { 'aria-label': claude ? 'Claude API' : name }));
		section.classList.toggle('selected', active && usable);
		const top = append(section, $('div.ma-top'));
		append(top, $('div.ma-mark', { 'aria-hidden': 'true' }, $('span.codicon.codicon-' + (claude ? 'sparkle' : 'comment-discussion'))));
		const details = append(top, $('div.ma-detail'));
		append(details, $('h3')).textContent = claude ? 'Claude API' : name;
		const plan = info.limits?.plan;
		append(details, $('p')).textContent = claude ? localize('agents.billed', "Tutor · billed separately")
			: plan ? 'Codex · ' + plan[0].toUpperCase() + plan.slice(1) : localize('agents.sub', "Codex subscription");
		if (usable && active) {
			append(top, $('span.ma-active', {}, $('span.codicon.codicon-check'), $('span', {}, localize('agents.active', "In use"))));
		} else {
			const action = usable ? localize('agents.use', "Use {0}", name) : info.linked || (!claude && state.chatgpt.connection.issue === 'expired') ? localize('agents.replace', "Reconnect") : localize('agents.link', "Connect");
			const button = this.button(top, 'use-' + id, action, () => {
				if (usable) { this.run('margin.selectAgent', id); }
				else {
					this.popup.value?.hide();
					this.run(claude ? 'margin.connectClaude' : 'margin.connect');
				}
			});
			button.classList.add('ma-use');
			button.setAttribute('aria-label', usable ? action : action + ' ' + name);
			button.disabled = state.busy || (!usable && info.checking);
		}
		const limits = info.limits;
		const now = Date.now();
		if (info.error) { append(section, $('p.ma-error', { role: 'status' })).textContent = info.error; }
		if (usable && limits?.windows.length) {
			const box = append(section, $('div.ma-windows'));
			for (const window of limits.windows) { this.meter(box, window, now); }
			const stamp = new Date(limits.updatedAt);
			const update = append(section, $('p.ma-update'));
			const time = stamp.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
			update.textContent = claude ? localize('agents.asOf', "Last response at {0}", time) : localize('agents.checked', "Checked at {0}", time);
			if (claude && state.claude.usageModel) { update.textContent += ' · ' + state.claude.usageModel; }
			update.title = stamp.toLocaleString();
			if (limits.credits) { update.textContent += localize('agents.credits', " · {0} credits", limits.credits); }
		} else if (!info.error && (usable || info.checking)) {
			append(section, $('p.ma-info', { role: 'status' })).textContent = info.checking ? localize('agents.loading', "Checking limits…")
				: claude ? localize('agents.after', "API limits appear here when Claude reports them with a reply.")
				: localize('agents.empty', "No limits reported. You can check your usage online.");
		}
		if (limits?.blocked) { append(section, $('p.ma-error')).textContent = localize('agents.blocked', "A usage limit was reached. Check your plan before trying again."); }
		const links = append(section, $('div.ma-links'));
		const link = (key: string, text: string) => this.button(links, key, text, () => this.run('margin.agentLink', key), 'link-external');
		if (claude) {
			if (!state.terminal) { link('claude', localize('agents.claudePlan', "Claude plan usage")); }
			link(info.linked ? 'api' : 'keys', info.linked ? localize('agents.api', "API limits") : localize('agents.keys', "Get API key"));
			if (info.linked) {
				this.button(links, 'remove', localize('agents.disconnect', "Disconnect Claude"), () => {
					this.popup.value?.hide(); this.run('margin.disconnectClaude');
				}, 'plug', true);
			}
			if (active && usable) {
				const toggle = this.button(section, 'live', localize('agents.live', "Automatic reviews"), () => {
					if (!state.live) { this.popup.value?.hide(); }
					this.run('margin.liveClaude', !state.live);
				});
				toggle.classList.add('ma-live'); toggle.setAttribute('role', 'switch'); toggle.setAttribute('aria-checked', String(state.live));
				append(toggle, $('span.ma-switch', { 'aria-hidden': 'true' }));
			}
		} else {
			link('chatgpt', localize('agents.web', "Codex plan usage"));
		}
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
