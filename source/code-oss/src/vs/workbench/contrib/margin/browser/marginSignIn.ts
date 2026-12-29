/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append } from '../../../../base/browser/dom.js';
import { Disposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { MarginConnection } from './marginWelcome.js';
import './marginSurface.css';

/** The extension owns the OAuth attempt. The renderer never receives its URL or stored credentials. */
export class MarginSignIn extends Disposable {
	private readonly dialog = $<HTMLDialogElement>('dialog.margin-surface.margin-signin', { 'aria-labelledby': 'margin-signin-title', 'aria-describedby': 'margin-signin-detail' });
	private readonly mark = $('span.margin-signin-mark');
	private readonly title = $('h2#margin-signin-title');
	private readonly detail = $('p#margin-signin-detail', { role: 'status' });
	private readonly fallback = $<HTMLDetailsElement>('details');
	private readonly answer = $<HTMLInputElement>('input', { type: 'password', autocomplete: 'off', spellcheck: 'false' });
	private readonly primary = $<HTMLButtonElement>('button.mx-primary', { type: 'button' });
	private readonly cancel = $<HTMLButtonElement>('button.mx-quiet', { type: 'button' });
	private state: MarginConnection = {};

	constructor(host: HTMLElement, private readonly commands: ICommandService, dismiss: () => void) {
		super();
		append(host, this.dialog);
		const close = append(this.dialog, $<HTMLButtonElement>('button.mx-close.codicon.codicon-close', { type: 'button', 'aria-label': localize('signIn.close', "Close sign-in") }));
		append(this.dialog, this.mark);
		append(this.dialog, this.title);
		append(this.dialog, this.detail);
		append(this.dialog, this.primary);
		append(this.dialog, this.cancel);
		append(this.dialog, this.fallback);
		append(this.fallback, $('summary')).textContent = localize('signIn.stuck', "Already signed in? Finish here");
		const label = append(this.fallback, $('label'));
		append(label, $('span')).textContent = localize('signIn.paste', "If your browser couldn’t return to Margin, paste the return URL or code here.");
		append(label, this.answer);
		const submit = append(this.fallback, $<HTMLButtonElement>('button.mx-primary', { type: 'button' }));
		submit.textContent = localize('signIn.finish', "Finish sign-in");
		const finish = () => {
			if (this.state.prompt && this.answer.value.trim()) {
				void this.run('margin.submitSignIn', this.answer.value.trim());
				this.answer.value = '';
			}
		};
		const done = () => {
			if (this.state.loggingIn) { void this.commands.executeCommand('margin.cancelSignIn').then(undefined, () => undefined); }
			dismiss();
		};
		this._register(addDisposableListener(this.primary, 'click', () => {
			if (this.state.subscription) { dismiss(); return; }
			this.primary.disabled = true;
			void this.run(!this.state.ready ? 'margin.reconnectTutor' : this.state.loggingIn ? 'margin.reopenSignIn' : 'margin.signIn');
		}));
		this._register(addDisposableListener(close, 'click', done));
		this._register(addDisposableListener(this.cancel, 'click', done));
		this._register(addDisposableListener(submit, 'click', finish));
		this._register(addDisposableListener(this.dialog, 'keydown', e => {
			e.stopPropagation();
			if (e.key === 'Enter' && !e.isComposing && e.target === this.answer) { e.preventDefault(); finish(); }
			if (e.key === 'Escape') { e.preventDefault(); done(); }
		}));
		this._register(addDisposableListener(this.dialog, 'cancel', e => { e.preventDefault(); done(); }));
		this._register(toDisposable(() => { this.answer.value = ''; this.dialog.close(); this.dialog.remove(); }));
		this.dialog.showModal();
	}

	private async run(command: string, ...args: string[]): Promise<void> {
		try { await this.commands.executeCommand(command, ...args); }
		catch { this.setConnection({ issue: 'unavailable' }); }
	}

	setConnection(state: MarginConnection): void {
		if (!this.dialog.open) { return; }
		const { subscription, ready, issue, loggingIn, message, canReopen, prompt } = state;
		const focus = !this.state.ready && ready || !this.state.subscription && subscription;
		this.state = state;
		const unavailable = issue === 'unavailable';
		this.mark.className = 'margin-signin-mark codicon codicon-' + (subscription ? 'check' : loggingIn ? 'link-external' : issue ? 'refresh' : 'sparkle');
		this.dialog.classList.toggle('connected', !!subscription);
		this.dialog.classList.toggle('pending', !!loggingIn);
		this.title.textContent = subscription ? localize('signIn.done', "ChatGPT is connected")
			: loggingIn ? localize('signIn.browser', "Continue in your browser")
			: issue === 'expired' ? localize('signIn.expired', "Sign in again")
			: unavailable ? localize('signIn.offline', "Tutor is disconnected")
			: issue ? localize('signIn.retry', "Let’s try that again")
			: localize('signIn.title', "Connect ChatGPT");
		this.detail.textContent = subscription ? localize('signIn.ready', "You can ask questions and get step-by-step help with your code.")
			: loggingIn && message ? message
			: unavailable ? localize('signIn.restart', "Reconnect the tutor, then sign in. You can keep coding while you’re offline.")
			: issue && message ? message
			: localize('signIn.detail', "Use your ChatGPT plan for code reviews and guided lessons. You can use local hints without signing in.");
		this.primary.textContent = subscription ? localize('signIn.return', "Back to Margin")
			: loggingIn ? localize('signIn.reopen', "Open browser again")
			: unavailable ? localize('signIn.reconnect', "Reconnect tutor")
			: !ready ? localize('signIn.starting', "Starting tutor…")
			: localize('signIn.start', "Continue with ChatGPT");
		this.primary.disabled = loggingIn ? !canReopen : !ready && !unavailable;
		this.cancel.textContent = loggingIn ? localize('signIn.cancel', "Cancel sign-in") : localize('signIn.later', "Keep using local hints");
		this.cancel.hidden = !!subscription;
		this.fallback.hidden = !loggingIn || !prompt;
		if (this.fallback.hidden) { this.fallback.open = false; this.answer.value = ''; }
		if (focus) { this.primary.focus(); }
	}
}
