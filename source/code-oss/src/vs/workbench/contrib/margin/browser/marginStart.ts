/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append, getWindow } from '../../../../base/browser/dom.js';
import { Disposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { projectIdeas } from './marginIdeas.js';
import { MarginConnection } from './marginWelcome.js';
import { prepare, layout } from './pretext/pretext.js';
import './marginSurface.css';
import './marginStart.css';

interface Preview { id: string; folder: string; parent: string; defaultParent: boolean; file: string; language: string; intro: string }
interface Creation { error?: string; created?: boolean }

const languages = { python: 'Python', javascript: 'JavaScript', typescript: 'TypeScript', html: 'HTML', java: 'Java', swift: 'Swift', cpp: 'C++', c: 'C', go: 'Go', ruby: 'Ruby', rust: 'Rust' };

/** A fresh window and the project menu share the same two-step flow. No model or write is needed for the preview. */
export class MarginStart extends Disposable {
	private readonly root = $('div.margin-surface.margin-start', { role: 'dialog', 'aria-labelledby': 'margin-start-title' });
	private readonly heading = $('h1#margin-start-title');
	private readonly compose = $('div.ms-compose');
	private readonly setup = $('div.ms-setup');
	private readonly description = $('p#ms-description');
	private readonly idea = $<HTMLTextAreaElement>('textarea', {
		rows: 2, maxlength: 4000, 'aria-label': localize('start.idea', "What would you like to learn or build?"),
		placeholder: localize('start.placeholder', "Describe an app, game or website you want to build…")
	});
	private readonly name = $<HTMLInputElement>('input#ms-name', { maxlength: 80, spellcheck: 'false', autocomplete: 'off' });
	private readonly language = $<HTMLSelectElement>('select#ms-language');
	private readonly file = $('span.ms-file');
	private readonly path = $('span.ms-path');
	private readonly error = $('p.ms-error', { role: 'alert' });
	private readonly summary = $('p.ms-summary', { role: 'status' });
	private readonly account: HTMLButtonElement;
	private readonly proceed: HTMLButtonElement;
	private readonly create: HTMLButtonElement;
	private readonly location: HTMLButtonElement;
	private draft?: Preview;
	private style: 'tutor' | 'build' = 'tutor';
	private busy = false;
	private created = false;
	private selectedTutor?: { label: string; token: string };
	private readonly title = localize('start.title', "What do you want to work on today?");

	constructor(host: HTMLElement, private readonly commands: ICommandService, storage: IStorageService, dismiss: () => void) {
		super();
		const previous = host.ownerDocument.activeElement;
		const header = append(this.root, $('div.ms-header'));
		append(header, $('div.ms-brand', {}, $('span.margin-icon.margin-icon-dart'), $('strong', {}, 'Margin')));
		this.button(header, 'ms-agents', 'dashboard', localize('start.agents', "Usage"), () => this.run('margin.agents'));
		this.account = this.button(header, 'ms-account', 'sparkle', localize('start.model', "Choose model"), () => void this.chooseModel());
		this.button(header, 'ms-close', 'arrow-right', localize('start.editor', "Open editor"), dismiss);

		const main = append(this.root, $('div.ms-main'));
		const sheet = append(main, $('div.ms-sheet'));
		const mark = append(sheet, $('div.ms-orbit', { 'aria-hidden': 'true' }, $('i'), $('span'), $('b')));
		// The star follows the pointer just a few pixels. Motion settings live in CSS.
		const win = getWindow(host);
		this._register(addDisposableListener(main, 'pointermove', e => {
			if (e.pointerType !== 'mouse') { return; }
			const x = Math.round((e.clientX / win.innerWidth - .5) * 14);
			const y = Math.round((e.clientY / win.innerHeight - .5) * 10);
			mark.style.setProperty('--ms-offset', `${x}px ${y}px`);
		}));
		this._register(addDisposableListener(main, 'pointerleave', () => mark.style.removeProperty('--ms-offset')));
		append(sheet, this.heading).textContent = this.title;
		append(sheet, this.compose);
		const box = append(this.compose, $('div.ms-box'));
		append(box, this.idea);
		const actions = append(box, $('div.ms-actions'));
		const modes = append(actions, $('div.ms-modes', { role: 'group', 'aria-label': localize('start.mode', "Starting mode") }));
		const tutor = this.button(modes, 'ms-tutor', 'mortar-board', localize('start.tutor', "Tutor"), () => choose('tutor'));
		const build = this.button(modes, 'ms-build', 'tools', localize('start.build', "Build"), () => choose('build'));
		const choose = (style: 'tutor' | 'build') => {
			this.style = style;
			tutor.setAttribute('aria-pressed', String(style === 'tutor'));
			build.setAttribute('aria-pressed', String(style === 'build'));
			this.description.textContent = style === 'tutor' ? localize('start.lesson', "Write the code with hints from Margo") : localize('start.starter', "Start with code you can run and edit");
		};
		tutor.title = localize('start.tutorTip', "Practice one step at a time with hints.");
		build.title = localize('start.buildTip', "Run a working starter project and customize it.");
		this.description.setAttribute('aria-live', 'polite');
		choose('tutor');
		append(actions, this.description);
		this.proceed = this.button(actions, 'ms-next mx-primary', 'arrow-up', localize('start.next', "Continue"), () => void this.plan());
		this.proceed.disabled = true;
		this._register(addDisposableListener(this.idea, 'input', () => { this.proceed.disabled = !this.idea.value.trim() || this.busy; }));
		this._register(addDisposableListener(this.idea, 'keydown', e => {
			if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); void this.plan(); }
		}));
		const suggestions = append(this.compose, $('div.ms-suggestions', { role: 'group', 'aria-label': localize('start.suggestions', "Project ideas") }));
		const key = 'margin.start.ideaTurn';
		let ideas: ReturnType<typeof projectIdeas>;
		const examples = ['globe', 'game', 'dashboard'].map((icon, i) =>
			this.button(suggestions, 'ms-example', icon, '', () => {
				choose('build');
				this.idea.value = ideas[i].prompt;
				this.proceed.disabled = false;
				this.idea.focus();
			}));
		const more = this.button(suggestions, 'ms-more mx-quiet', 'refresh', localize('start.more', "More ideas"), () => rotate(true));
		more.title = localize('start.rotate', "Show three new project ideas");
		const announce = append(this.compose, $('div.ms-announcement', { role: 'status', 'aria-atomic': 'true' }));
		const rotate = (animate: boolean) => {
			const saved = storage.getNumber(key, StorageScope.PROFILE, 0);
			const turn = Number.isSafeInteger(saved) && saved >= 0 ? saved : 0;
			ideas = projectIdeas(turn);
			storage.store(key, turn + 1, StorageScope.PROFILE, StorageTarget.MACHINE);
			examples.forEach((button, i) => {
				const { label, prompt } = ideas[i];
				button.querySelector('.ms-label')!.textContent = label;
				button.setAttribute('aria-label', label);
				button.title = prompt;
				if (animate && !host.classList.contains('monaco-reduce-motion') && !win.matchMedia('(prefers-reduced-motion: reduce)').matches) {
					button.animate([{ opacity: .25, transform: 'translateY(5px)' }, { opacity: 1, transform: 'translateY(0)' }],
						{ duration: 200, delay: i * 35, easing: 'ease-out', fill: 'backwards' });
				}
			});
			if (animate) { announce.textContent = ideas.map(idea => idea.label).join(', '); }
		};
		rotate(false);
		const existing = append(this.compose, $('div.ms-existing'));
		this.button(existing, 'mx-quiet', 'folder-opened', localize('start.open', "Open folder"), () => this.run('workbench.action.files.openFolder'));
		this.button(existing, 'mx-quiet', 'history', localize('start.recent', "Recent projects"), () => this.run('workbench.action.openRecent'));

		append(sheet, this.setup).hidden = true;
		append(this.setup, this.summary);
		const form = append(this.setup, $('div.ms-form'));
		const fields = append(form, $('div.ms-fields'));
		const name = append(fields, $('div'));
		append(name, $('label', { for: 'ms-name' }, localize('start.folder', "New folder name")));
		append(name, this.name);
		const language = append(fields, $('div'));
		append(language, $('label', { for: 'ms-language' }, localize('start.language', "Language")));
		append(language, this.language);
		append(language, $('span.codicon.codicon-chevron-down', { 'aria-hidden': 'true' }));
		for (const [value, label] of Object.entries(languages)) { append(this.language, $('option', { value }, label)); }
		this._register(addDisposableListener(this.language, 'change', () => void this.plan(this.language.value)));
		this._register(addDisposableListener(this.name, 'input', () => { this.error.textContent = ''; this.create.disabled = !this.name.value.trim(); }));
		this._register(addDisposableListener(this.name, 'keydown', e => {
			if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); void this.open(); }
		}));
		const destination = append(form, $('div.ms-destination'));
		append(destination, $('span.codicon.codicon-folder-opened', { 'aria-hidden': 'true' }));
		const details = append(destination, $('div'));
		append(details, $('span', {}, localize('start.location', "Create inside")));
		append(details, this.path);
		this.location = this.button(destination, 'ms-change', '', localize('start.change', "Change…"), () => void this.chooseLocation());
		const footer = append(form, $('div.ms-footer'));
		this.button(footer, 'ms-back', 'arrow-left', localize('start.back', "Back"), () => this.back());
		append(footer, this.file);
		this.create = this.button(footer, 'ms-create mx-primary', 'arrow-right', localize('start.create', "Create project"), () => void this.open());
		append(sheet, this.error);
		append(host, this.root);

		const measure = () => {
			const width = sheet.clientWidth;
			const lines = layout(prepare(this.title, '600 36px system-ui'), width || 1, 43).lineCount;
			this.heading.classList.toggle('compact', lines > 1);
		};
		const observer = new ResizeObserver(measure);
		observer.observe(sheet); measure();
		this._register(addDisposableListener(this.root, 'keydown', e => {
			if (!e.metaKey && !e.ctrlKey) { e.stopPropagation(); }
			if (e.key === 'Escape' && !e.isComposing) {
				e.preventDefault();
				if (this.setup.hidden) { dismiss(); } else { this.back(); }
			}
			if (e.key === 'Tab') {
				const stops = Array.from(this.root.querySelectorAll<HTMLElement>('button:enabled, input:enabled, select:enabled, textarea:enabled')).filter(item => item.getClientRects().length);
				if (e.shiftKey && e.target === stops[0]) { e.preventDefault(); stops.at(-1)?.focus(); }
				else if (!e.shiftKey && e.target === stops.at(-1)) { e.preventDefault(); stops[0]?.focus(); }
			}
		}));
		this._register(toDisposable(() => {
			observer.disconnect();
			const restore = this.root.contains(host.ownerDocument.activeElement);
			this.root.remove();
			if (restore && previous instanceof HTMLElement && previous.isConnected) { previous.focus({ preventScroll: true }); }
		}));
		this.idea.focus();
	}

	private button(parent: HTMLElement, classes: string, icon: string, label: string, action: () => void): HTMLButtonElement {
		const button = append(parent, $<HTMLButtonElement>('button', { type: 'button', 'aria-label': label }));
		button.className = classes;
		if (icon) { append(button, $('span.codicon.codicon-' + icon, { 'aria-hidden': 'true' })); }
		append(button, $('span.ms-label', {}, label));
		this._register(addDisposableListener(button, 'click', () => { if (!this.busy) { action(); } }));
		return button;
	}

	private run(id: string): void {
		void this.commands.executeCommand(id).catch(() => { this.error.textContent = localize('start.actionError', "That didn’t open. Try again in a moment."); });
	}

	private async chooseModel(): Promise<void> {
		try {
			const selection = await this.commands.executeCommand<{ label: string; token: string } | undefined>('margin.chooseProjectTutor');
			if (selection) {
				this.selectedTutor = selection;
				this.setConnection({});
			}
		} catch { this.error.textContent = localize('start.selectError', "Couldn’t open the model picker. Try again."); }
	}

	setConnection(state: MarginConnection): void {
		const connected = !!this.selectedTutor || !!state.subscription || !!state.tutorLabel;
		const label = connected ? 'Margo' : localize('start.model', "Choose model");
		this.account.title = localize('start.changeModel', "Choose Margo’s model for the new project");
		this.account.lastElementChild!.textContent = label;
		this.account.setAttribute('aria-label', connected ? this.account.title : label);
		this.account.classList.toggle('linked', connected);
	}

	private setBusy(busy: boolean): void {
		this.busy = busy;
		this.root.setAttribute('aria-busy', String(busy));
		this.idea.readOnly = busy;
		this.proceed.disabled = busy || !this.idea.value.trim();
		this.create.disabled = busy || !this.name.value.trim();
		this.location.disabled = this.name.disabled = this.language.disabled = busy || this.created;
	}

	private async plan(language?: string): Promise<void> {
		if (this.busy || !this.idea.value.trim()) { return; }
		this.setBusy(true); this.error.textContent = '';
		try {
			const plan = await this.commands.executeCommand<Preview>('margin.planProject', this.idea.value, this.style, language);
			if (!plan || !this.root.isConnected) { return; }
			if (!language || this.name.value === this.draft?.folder) { this.name.value = plan.folder; }
			this.draft = plan;
			this.summary.textContent = plan.intro;
			this.file.textContent = localize('start.file', "Starts with {0}", plan.file);
			this.path.title = plan.parent;
			this.path.textContent = plan.defaultParent ? localize('start.home', "Home › Margin Projects") : plan.parent;
			this.language.value = plan.language;
			this.heading.textContent = localize('start.where', "Where should your project go?");
			this.compose.hidden = true; this.setup.hidden = false;
			this.root.classList.add('choosing');
		} catch {
			this.error.textContent = localize('start.unavailable', "Project setup isn’t ready. Try again or open a folder.");
			if (this.draft) { this.language.value = this.draft.language; }
		} finally { this.setBusy(false); }
		if (this.draft) {
			if (language) { this.language.focus(); } else { this.name.focus(); this.name.select(); }
		}
	}

	private async chooseLocation(): Promise<void> {
		if (!this.draft) { return; }
		this.setBusy(true);
		try {
			const path = await this.commands.executeCommand<string | undefined>('margin.chooseProjectLocation', this.draft.id);
			if (path) { this.path.textContent = this.path.title = path; this.error.textContent = ''; }
		} catch { this.error.textContent = localize('start.couldNotChoose', "Couldn’t open the folder picker. Try again."); }
		finally { this.setBusy(false); this.location.focus(); }
	}

	private back(): void {
		if (this.busy) { return; }
		this.created = false; this.draft = undefined; this.error.textContent = '';
		this.compose.hidden = false; this.setup.hidden = true;
		this.root.classList.remove('choosing');
		this.heading.textContent = this.title;
		this.create.lastElementChild!.textContent = localize('start.create', "Create project");
		this.create.setAttribute('aria-label', this.create.lastElementChild!.textContent!);
		this.setBusy(false); this.idea.focus();
	}

	private async open(): Promise<void> {
		if (this.busy || !this.draft || !this.name.value.trim()) { return; }
		this.setBusy(true); this.error.textContent = '';
		this.create.lastElementChild!.textContent = localize('start.opening', "Opening…");
		try {
			const result = await this.commands.executeCommand<Creation>('margin.createProject', this.draft.id, this.name.value, this.selectedTutor?.token);
			this.created = !!result?.created;
			if (result?.error) { this.error.textContent = result.error; }
			else if (this.created) {
				// An editor with unsaved changes may cancel the requested window switch.
				await new Promise<void>(resolve => getWindow(this.root).setTimeout(resolve, 1500));
			}
		} catch {
			if (this.root.isConnected) { this.error.textContent = localize('start.failed', "Couldn’t open the project. Check your location and try again."); }
		} finally {
			this.create.lastElementChild!.textContent = this.created ? localize('start.reopen', "Open project") : localize('start.create', "Create project");
			this.create.setAttribute('aria-label', this.create.lastElementChild!.textContent!);
			this.setBusy(false);
			if (this.error.textContent) { this.name.focus(); }
		}
	}
}
