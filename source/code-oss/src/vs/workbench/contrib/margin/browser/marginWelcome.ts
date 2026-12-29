/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import './marginWelcome.css';
import { $, addDisposableListener, append, EventType } from '../../../../base/browser/dom.js';
import { isMacintosh } from '../../../../base/common/platform.js';
import { RunOnceScheduler } from '../../../../base/common/async.js';
import { Disposable, DisposableStore, toDisposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { IAccessibilityService } from '../../../../platform/accessibility/common/accessibility.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';

/** What the tutor reports about its AI sign-in. */
export interface MarginConnection { tutorLabel?: string; ready?: boolean; subscription?: boolean; loggingIn?: boolean; prompt?: string; message?: string; canReopen?: boolean; issue?: 'expired' | 'failed' | 'unavailable'; tutorIssue?: 'network' | 'plan' | 'model' | 'other' }

const settle = 'cubic-bezier(.22, .9, .32, 1)';
const spring = 'cubic-bezier(.3, 1.4, .5, 1)';

/** The first screen a new learner sees: a name, a link to their AI, and a way in. Three small steps. */
export class MarginWelcome extends Disposable {
	private readonly root = $('div.margin-welcome');
	private readonly card = append(this.root, $('div.margin-welcome-card'));
	private readonly mark = append(this.card, $('div.margin-welcome-mark'));
	private readonly dart = append(this.mark, $('span.margin-welcome-dart'));
	private readonly stage = append(this.card, $('div.margin-welcome-stage'));
	private readonly dots = append(this.card, $('div.margin-welcome-dots'));
	private readonly controls = this._register(new DisposableStore());
	private readonly advance = this._register(new RunOnceScheduler(() => { if (this.step === 1) { this.show(2); } }, 1200));
	private current?: HTMLElement;
	private step = 0;
	private connection: MarginConnection = {};
	private notice = '';
	private refresh?: () => void;
	private closing = false;

	constructor(
		container: HTMLElement,
		private name: string,
		private readonly commands: ICommandService,
		private readonly accessibility: IAccessibilityService,
		private readonly done: (name: string) => void,
	) {
		super();
		this.root.setAttribute('role', 'dialog');
		this.root.setAttribute('aria-modal', 'true');
		this.root.setAttribute('aria-label', localize('margin.welcome.label', "Welcome to Margin"));
		this.mark.setAttribute('aria-hidden', 'true');
		this.dots.setAttribute('aria-hidden', 'true');
		for (let index = 0; index < 3; index++) { append(this.dots, $('span')); }
		container.appendChild(this.root);
		this._register(toDisposable(() => this.root.remove()));
		this._register(addDisposableListener(this.root, EventType.MOUSE_MOVE, event => this.lean(event)));
		this._register(addDisposableListener(this.root, EventType.KEY_DOWN, event => this.onKey(event)));
		if (!this.still) {
			this.root.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
			this.card.animate([{ opacity: 0, transform: 'scale(.86) translateY(18px)' }, { opacity: 1, transform: 'scale(1.02)', offset: .7 }, { opacity: 1, transform: 'none' }], { duration: 460, easing: settle });
			// The buddy flies in on an arc and lands on the card.
			this.mark.animate([{ opacity: 0, transform: 'translate(-150px, 120px) rotate(-50deg) scale(.5)' }, { opacity: 1, transform: 'translate(-40px, -26px) rotate(-14deg) scale(1.12)', offset: .62 }, { opacity: 1, transform: 'none' }], { duration: 640, delay: 140, easing: settle, fill: 'backwards' });
		}
		this.show(0);
	}

	/** The tutor's sign-in state changed. A fresh link is celebrated, then the learner moves on. */
	setConnection(connection: MarginConnection): void {
		const linked = !this.connection.subscription && !!connection.subscription;
		this.connection = connection;
		this.refresh?.();
		if (linked && this.step === 1) {
			if (!this.still) { this.dart.animate([{ transform: 'none' }, { transform: 'scale(1.3) rotate(-12deg)', offset: .4 }, { transform: 'none' }], { duration: 480, easing: spring }); }
			this.advance.schedule();
		}
	}

	private get still(): boolean { return this.accessibility.isMotionReduced(); }

	/** The buddy leans toward the mouse, the way it follows the cursor in the editor. */
	private lean(event: MouseEvent): void {
		if (this.still) { return; }
		const box = this.mark.getBoundingClientRect();
		const dx = event.clientX - (box.left + box.width / 2), dy = event.clientY - (box.top + box.height / 2);
		const reach = Math.hypot(dx, dy) || 1, pull = Math.min(9, reach / 26);
		this.mark.style.setProperty('--margin-lean-x', `${(dx / reach * pull).toFixed(1)}px`);
		this.mark.style.setProperty('--margin-lean-y', `${(dy / reach * pull).toFixed(1)}px`);
		this.mark.style.setProperty('--margin-lean-turn', `${Math.max(-11, Math.min(11, dx / 36)).toFixed(1)}deg`);
	}

	private onKey(event: KeyboardEvent): void {
		// Nothing typed here should reach the editor or its shortcuts behind the card.
		event.stopPropagation();
		if (event.key === 'Escape') { event.preventDefault(); this.close(); return; }
		if (event.key !== 'Tab') { return; }
		const stops = Array.from(this.card.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button')).filter(node => !node.disabled && node.offsetParent !== null && !node.closest('.leaving'));
		const index = stops.indexOf(this.root.ownerDocument.activeElement as HTMLInputElement);
		event.preventDefault();
		stops[(index + (event.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
	}

	private show(step: number, direction = 1): void {
		this.advance.cancel();
		this.controls.clear();
		this.refresh = undefined;
		this.step = step;
		const previous = this.current;
		const next = this.current = $('div.margin-welcome-step');
		if (step === 0) { this.hello(next); } else if (step === 1) { this.connect(next); } else { this.ready(next); }
		append(this.stage, next);
		this.mark.classList.toggle('linked', step === 2 && !!this.connection.subscription);
		Array.from(this.dots.children).forEach((dot, index) => { dot.classList.toggle('active', index === step); dot.classList.toggle('done', index < step); });
		if (this.still) {
			previous?.remove();
		} else {
			if (previous) {
				previous.classList.add('leaving');
				const leaving = previous.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${-22 * direction}px)` }], { duration: 150, easing: 'ease-in', fill: 'forwards' });
				leaving.onfinish = leaving.oncancel = () => previous.remove();
			}
			// Each line arrives a beat after the one above it.
			Array.from(next.children).forEach((child, index) => child.animate([{ opacity: 0, transform: `translate(${16 * direction}px, 6px)` }, { opacity: 1, transform: 'none' }], { duration: 340, delay: (previous ? 110 : 300) + index * 50, easing: settle, fill: 'backwards' }));
			if (previous) { this.dart.animate([{ transform: 'none' }, { transform: `translateY(-8px) rotate(${12 * direction}deg) scale(1.1)`, offset: .45 }, { transform: 'none' }], { duration: 440, easing: spring }); }
		}
		next.querySelector<HTMLElement>('input, button.primary')?.focus();
	}

	private hello(step: HTMLElement): void {
		append(step, $('h2')).textContent = localize('margin.welcome.hello', "Hi, I’m Margo.");
		append(step, $('p')).textContent = localize('margin.welcome.helloBody', "I’m your AI tutor in Margin. I can explain your code and guide you one step at a time.");
		const field = append(step, $('label.margin-welcome-field'));
		append(field, $('span')).textContent = localize('margin.welcome.nameLabel', "What should I call you?");
		const input = append(field, $<HTMLInputElement>('input'));
		input.type = 'text'; input.maxLength = 40; input.value = this.name; input.autocomplete = 'off'; input.spellcheck = false;
		input.placeholder = localize('margin.welcome.namePlaceholder', "Your name");
		append(step, $('p.margin-welcome-fine')).textContent = localize('margin.welcome.nameNote', "Kept on this computer. Margin has no online account yet.");
		const next = () => { this.name = input.value.trim(); this.show(1); };
		this.button(append(step, $('div.margin-welcome-actions')), localize('margin.welcome.continue', "Continue"), 'primary', next);
		this.controls.add(addDisposableListener(input, EventType.KEY_DOWN, event => { if (event.key === 'Enter') { next(); } }));
	}

	private connect(step: HTMLElement): void {
		append(step, $('h2')).textContent = this.name ? localize('margin.welcome.meet', "Nice to meet you, {0}.", this.name) : localize('margin.welcome.meetPlain', "Nice to meet you.");
		append(step, $('p')).textContent = localize('margin.welcome.connectBody', "Choose a provider for my replies. Local hints also work offline.");
		const list = append(step, $('div.margin-welcome-providers'));
		const chatgpt = this.provider(list, 'ChatGPT', 'openai', localize('margin.welcome.chatgpt', "Use Codex with your plan"));
		const claude = this.provider(list, 'Claude Code', 'claude', localize('margin.welcome.claude', "Sign in through your browser"));
		claude.querySelector<HTMLElement>('.margin-welcome-provider-state')!.textContent = localize('margin.welcome.options', "Options");
		this.controls.add(addDisposableListener(claude, EventType.CLICK, () => this.close(() => void this.run('margin.useTutorModel', 'claude'))));
		const other = this.provider(list, localize('margin.welcome.other', "Other models"), 'server', localize('margin.welcome.local', "Local, Pi or a provider API"));
		this.controls.add(addDisposableListener(other, EventType.CLICK, () => this.close(() => void this.run('margin.chooseTutor'))));
		other.querySelector<HTMLElement>('.margin-welcome-provider-state')!.textContent = localize('margin.welcome.choose', "Choose");
		const state = chatgpt.querySelector<HTMLElement>('.margin-welcome-provider-state')!;
		const status = append(step, $('p.margin-welcome-status'));
		status.setAttribute('role', 'status');
		const row = append(step, $('div.margin-welcome-actions'));
		this.button(row, localize('margin.welcome.back', "Back"), 'quiet', () => this.show(0, -1));
		const skip = this.button(row, localize('margin.welcome.skip', "Skip for Now"), 'quiet', () => this.show(2));
		const proceed = this.button(row, localize('margin.welcome.continue', "Continue"), 'primary', () => this.show(2));
		this.controls.add(addDisposableListener(chatgpt, EventType.CLICK, () => {
			if (this.connection.subscription) { return; }
			this.notice = '';
			void this.run('margin.connect');
		}));
		this.refresh = () => {
			const { subscription, loggingIn, message } = this.connection;
			chatgpt.classList.toggle('connected', !!subscription);
			chatgpt.classList.toggle('busy', !!loggingIn && !subscription);
			state.textContent = subscription ? localize('margin.welcome.connected', "Connected") : loggingIn ? localize('margin.welcome.cancel', "Cancel") : localize('margin.welcome.connect', "Connect");
			status.textContent = subscription ? localize('margin.welcome.linked', "ChatGPT is linked.") : loggingIn ? (message || localize('margin.welcome.browser', "Finish sign-in in your browser.")) : this.notice;
			skip.hidden = !!subscription;
			proceed.hidden = !subscription;
		};
		this.refresh();
	}

	private ready(step: HTMLElement): void {
		append(step, $('h2')).textContent = localize('margin.welcome.ready', "You're all set.");
		append(step, $('p')).textContent = localize('margin.welcome.readyBody', "Start typing and I'll follow along. Press {0} any time to ask how to do something.", isMacintosh ? '⌥⌘J' : 'Ctrl+Alt+J');
		if (!this.connection.subscription) { append(step, $('p.margin-welcome-fine')).textContent = localize('margin.welcome.later', "You can connect later from Usage."); }
		const row = append(step, $('div.margin-welcome-actions'));
		this.button(row, localize('margin.welcome.back', "Back"), 'quiet', () => this.show(1, -1));
		this.button(row, localize('margin.welcome.start', "Start Coding"), 'quiet', () => this.close());
		this.button(row, localize('margin.welcome.tour', "Show Me Around"), 'primary', () => this.close(() => void this.commands.executeCommand('margin.tour').then(undefined, () => { /* The tour is optional. */ })));
	}

	private button(parent: HTMLElement, label: string, kind: 'primary' | 'quiet', run: () => void): HTMLButtonElement {
		const button = append(parent, $<HTMLButtonElement>(`button.margin-welcome-button.${kind}`));
		button.type = 'button';
		button.textContent = label;
		this.controls.add(addDisposableListener(button, EventType.CLICK, run));
		return button;
	}

	private provider(parent: HTMLElement, name: string, badge: string, detail: string): HTMLButtonElement {
		const button = append(parent, $<HTMLButtonElement>('button.margin-welcome-provider'));
		button.type = 'button';
		append(button, $('span.margin-welcome-provider-badge', { 'aria-hidden': 'true' }, $('span.codicon.codicon-' + badge)));
		const text = append(button, $('span.margin-welcome-provider-text'));
		append(text, $('strong')).textContent = name;
		append(text, $('small')).textContent = detail;
		append(button, $('span.margin-welcome-provider-state'));
		return button;
	}

	private async run(id: string, ...args: unknown[]): Promise<void> {
		try {
			await this.commands.executeCommand(id, ...args);
		} catch {
			this.notice = localize('margin.welcome.starting', "Margin is still starting. Try again in a moment.");
			this.refresh?.();
		}
	}

	private close(then?: () => void): void {
		if (this.closing) { return; }
		this.closing = true;
		const finish = () => { this.done(this.name); then?.(); };
		if (this.still) { finish(); return; }
		this.card.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.94) translateY(10px)' }], { duration: 180, easing: 'ease-in', fill: 'forwards' });
		const fading = this.root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 230, easing: 'ease-in', fill: 'forwards' });
		fading.onfinish = fading.oncancel = finish;
	}
}
