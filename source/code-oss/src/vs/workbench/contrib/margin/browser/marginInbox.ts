/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append, clearNode } from '../../../../base/browser/dom.js';
import { RunOnceScheduler } from '../../../../base/common/async.js';
import { Disposable, DisposableStore } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IMarkerService } from '../../../../platform/markers/common/markers.js';
import { MarginConnection } from './marginWelcome.js';
import { MarginPopover } from './marginPopover.js';

type Kind = 'account' | 'run' | 'problems' | 'tutor';
interface Entry { title: string; detail: string; action: string; command: string; icon: string; urgent?: boolean }
export interface RunStatus { state: 'cancelled' | 'started' | 'finished' | 'failed' | 'unsaved' | 'missing' | 'unsupported' | 'restricted'; file?: string; exitCode?: number }
const heading = localize('inbox.title', "Notifications");

/** A live list of things the learner can act on. Repeated diagnostics update one row, and fixes remove it. */
export class MarginInbox extends Disposable {
	readonly root = $<HTMLButtonElement>('button.margin-bar-button.margin-bar-bell', { type: 'button', title: heading });
	private readonly panel = $('div.margin-surface.margin-inbox', { 'aria-label': heading });
	private readonly popover: MarginPopover;
	private readonly badge = $('span.margin-inbox-count', { 'aria-hidden': 'true' });
	private readonly entries = new Map<Kind, Entry>();
	private readonly unread = new Set<Kind>();
	private readonly rows = $('div.margin-inbox-rows');
	private readonly actions = this._register(new DisposableStore());
	private readonly announcement = $('span.margin-inbox-announce', { role: 'status', 'aria-live': 'polite' });
	private readonly read = $<HTMLButtonElement>('button.mx-quiet', { type: 'button' });

	constructor(host: HTMLElement, private readonly commands: ICommandService, markers: IMarkerService) {
		super();
		append(this.root, $('span.codicon.codicon-bell'));
		append(this.root, this.badge);
		append(this.root, this.announcement);
		this.popover = this._register(new MarginPopover(host, this.root, this.panel));
		const header = append(this.panel, $('div.margin-inbox-header'));
		append(header, $('strong')).textContent = heading;
		append(header, this.read);
		this.read.textContent = localize('inbox.read', "Mark all read");
		const close = append(header, $<HTMLButtonElement>('button.codicon.codicon-close', { type: 'button', 'aria-label': localize('inbox.close', "Close notifications") }));
		append(this.panel, this.rows);
		const all = append(this.panel, $<HTMLButtonElement>('button.mx-quiet.margin-inbox-all', { type: 'button' }));
		all.textContent = localize('inbox.all', "Editor notifications");
		append(all, $('span.codicon.codicon-chevron-right'));
		this._register(addDisposableListener(all, 'click', () => this.run('notifications.showList')));
		this._register(addDisposableListener(this.root, 'click', () => this.toggle()));
		this._register(addDisposableListener(close, 'click', () => this.popover.hide(true)));
		this._register(addDisposableListener(this.read, 'click', () => { this.unread.clear(); this.render(); this.panel.focus(); }));
		const refresh = () => {
			const { errors, warnings } = markers.getStatistics();
			this.set('problems', errors || warnings ? {
				title: errors ? localize('inbox.errors', "Code needs attention") : localize('inbox.warnings', "Code warnings"),
				detail: [
					errors === 1 ? localize('inbox.oneError', "1 error") : errors ? localize('inbox.errorCount', "{0} errors", errors) : '',
					warnings === 1 ? localize('inbox.oneWarning', "1 warning") : warnings ? localize('inbox.warningCount', "{0} warnings", warnings) : ''
				].filter(Boolean).join(' · '),
				action: localize('inbox.problems', "Show problems"), command: 'workbench.action.problems.focus', icon: errors ? 'error' : 'warning', urgent: errors > 0
			} : undefined);
		};
		const delayed = this._register(new RunOnceScheduler(refresh, 550));
		this._register(markers.onMarkerChanged(() => delayed.schedule()));
		refresh();
		this.render();
	}

	toggle(): void {
		if (this.popover.visible) { this.popover.hide(true); }
		else { this.render(); this.popover.show(); }
	}

	private run(command: string): void {
		this.popover.hide(true);
		void this.commands.executeCommand(command).then(undefined, () => undefined);
	}

	connection(state: MarginConnection, claude = false): void {
		if (state.subscription || state.loggingIn) { this.set('account', undefined); return; }
		if (!state.ready && !state.issue) { return; }
		if (claude) {
			this.set('account', {
				title: state.issue === 'expired' ? localize('inbox.claudeExpired', "Claude needs a new key") : localize('inbox.claude', "Claude is disconnected"),
				detail: localize('inbox.claudeHint', "Connect Claude or switch to ChatGPT. Your local hints still work."),
				action: localize('inbox.agents', "Agents & usage"), command: 'margin.agents', icon: 'account', urgent: !!state.issue
			});
			return;
		}
		const lost = state.issue === 'unavailable';
		this.set('account', {
			title: lost ? localize('inbox.offline', "Tutor is disconnected") : state.issue === 'expired' ? localize('inbox.expired', "Your ChatGPT session ended")
				: state.issue ? localize('inbox.authFailed', "Sign-in didn’t finish") : localize('inbox.login', "ChatGPT is signed out"),
			detail: localize('inbox.account.detail', "Local hints still work. Connect for lessons and reviews."),
			action: lost ? localize('inbox.fix', "Reconnect") : localize('inbox.signIn', "Sign in"),
			command: 'margin.connect', icon: 'account', urgent: !!state.issue
		});
	}

	tutorIssue(kind?: 'network' | 'plan' | 'model' | 'other', claude = false): void {
		this.set('tutor', kind ? {
			title: localize('inbox.tutor', "Tutor couldn’t reply"),
			detail: kind === 'plan' && claude ? localize('inbox.api', "Check Claude API usage and billing, then try again.")
				: kind === 'plan' ? localize('inbox.usage', "Check your ChatGPT plan or usage limit, then try again.")
				: kind === 'network' ? localize('inbox.network', "Check your internet connection and try again.")
				: kind === 'model' ? localize('inbox.model', "Choose an available model in Tutor settings.") : localize('inbox.try', "Check Tutor settings, then try your question again."),
			action: kind === 'plan' ? localize('inbox.check', "View usage") : localize('inbox.tutorSettings', "Tutor settings"),
			command: kind === 'plan' ? 'margin.agents' : 'margin.settings', icon: 'sparkle', urgent: true
		} : undefined);
	}

	runStatus(status: RunStatus): void {
		if (status?.state === 'restricted') {
			this.set('run', {
				title: localize('inbox.restricted', "Running code is off"),
				detail: localize('inbox.trust', "This folder is in Restricted Mode. Only trust it if you know where the code came from."),
				action: localize('inbox.reviewTrust', "Review workspace trust"), command: 'workbench.trust.manage', icon: 'shield', urgent: true
			});
			return;
		}
		if (!status || !['failed', 'unsaved', 'missing', 'unsupported'].includes(status.state)) { this.set('run', undefined); return; }
		const file = typeof status.file === 'string' ? status.file.slice(0, 100) : '';
		const failed = status.state === 'failed';
		this.set('run', {
			title: failed ? localize('inbox.failed', "{0} couldn’t run", file || localize('inbox.program', "Your program")) : localize('inbox.norun', "Run didn’t start"),
			detail: status.state === 'missing' ? localize('inbox.noFile', "Open a source file to run it.")
				: status.state === 'unsaved' ? localize('inbox.save', "Save your file, then try again.")
				: status.state === 'unsupported' ? localize('inbox.task', "This file needs a run task. Choose a task for this project.")
				: status.exitCode === 127 ? localize('inbox.noRuntime', "A command is missing. Check the terminal for the tool you need to install.")
				: status.exitCode === 126 ? localize('inbox.permission', "The system couldn’t start a command. Look in the terminal for the reason.")
				: typeof status.exitCode === 'number' ? localize('inbox.code', "Exit code {0}. The terminal shows what went wrong.", status.exitCode)
				: localize('inbox.noStart', "Check the terminal and make sure your language tools are installed."),
			action: failed ? localize('inbox.terminal', "Show terminal") : status.state === 'missing' ? localize('inbox.open', "Open file") : status.state === 'unsupported' ? localize('inbox.chooseTask', "Choose task") : localize('inbox.saveFile', "Save file"),
			command: failed ? 'workbench.action.terminal.focus' : status.state === 'missing' ? 'workbench.action.files.openFile' : status.state === 'unsupported' ? 'workbench.action.tasks.runTask' : 'workbench.action.files.save',
			icon: 'terminal', urgent: true
		});
	}

	private set(kind: Kind, entry?: Entry): void {
		const previous = this.entries.get(kind);
		if (previous?.detail === entry?.detail && previous?.title === entry?.title) { return; }
		if (entry) {
			this.entries.set(kind, entry);
			this.unread.add(kind);
			if (entry.urgent) { this.announcement.textContent = entry.title; }
		} else {
			this.entries.delete(kind);
			this.unread.delete(kind);
		}
		this.render();
	}

	private render(): void {
		const focus = this.rows.ownerDocument.activeElement?.closest<HTMLElement>('[data-inbox]')?.dataset.inbox;
		this.badge.hidden = !this.unread.size;
		this.badge.textContent = String(this.unread.size);
		this.root.classList.toggle('urgent', [...this.unread].some(k => this.entries.get(k)?.urgent));
		this.root.setAttribute('aria-label', this.unread.size ? localize('inbox.count', "Notifications, {0} unread", this.unread.size) : heading);
		this.read.hidden = !this.unread.size;
		this.actions.clear();
		clearNode(this.rows);
		if (!this.entries.size) {
			const empty = append(this.rows, $('div.margin-inbox-empty'));
			append(empty, $('span.codicon.codicon-check'));
			append(empty, $('p')).textContent = localize('inbox.clear', "You’re all caught up.");
		}
		for (const [kind, entry] of [...this.entries].sort((a, b) => Number(!!b[1].urgent) - Number(!!a[1].urgent))) {
			const row = append(this.rows, $('div.margin-inbox-row'));
			row.classList.toggle('urgent', !!entry.urgent);
			row.classList.toggle('unread', this.unread.has(kind));
			append(row, $('span.codicon.codicon-' + entry.icon));
			const copy = append(row, $('div'));
			append(copy, $('strong')).textContent = entry.title;
			append(copy, $('p')).textContent = entry.detail;
			const action = append(copy, $<HTMLButtonElement>('button', { type: 'button' }));
			action.textContent = entry.action;
			action.dataset.inbox = kind;
			this.actions.add(addDisposableListener(action, 'click', () => { this.unread.delete(kind); this.run(entry.command); this.render(); }));
			if (focus === kind) { action.focus({ preventScroll: true }); }
		}
	}
}
