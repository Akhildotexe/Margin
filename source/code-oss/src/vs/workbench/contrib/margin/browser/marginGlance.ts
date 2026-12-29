/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append, EventType } from '../../../../base/browser/dom.js';
import { mainWindow } from '../../../../base/browser/window.js';
import { Disposable, DisposableStore, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { getCodeEditor } from '../../../../editor/browser/editorBrowser.js';
import { ILanguageService } from '../../../../editor/common/languages/language.js';
import { localize } from '../../../../nls.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { IMarkerService } from '../../../../platform/markers/common/markers.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { IWorkbenchLayoutService, Parts } from '../../../services/layout/browser/layoutService.js';

/**
 * A small floating chip in the corner of the editor that stands in for the status bar:
 * problems, the cursor position and the language. It steps aside when the status bar is shown.
 */
export class MarginGlance extends Disposable {
	private readonly root = $('div.margin-glance');
	private readonly problems: HTMLButtonElement;
	private readonly errors = $('span');
	private readonly warnings = $('span');
	private readonly position: HTMLButtonElement;
	private readonly language: HTMLButtonElement;
	private readonly editor = this._register(new MutableDisposable<DisposableStore>());

	constructor(
		private readonly layout: IWorkbenchLayoutService,
		private readonly editors: IEditorService,
		private readonly markers: IMarkerService,
		private readonly languages: ILanguageService,
		private readonly commands: ICommandService,
		private readonly hover: IHoverService,
	) {
		super();
		this.problems = this.button('margin-glance-problems', localize('margin.glance.problems', "Show problems"), 'workbench.actions.view.problems');
		append(this.problems, $('span.margin-glance-dot.error'), this.errors, $('span.margin-glance-dot.warning'), this.warnings);
		this.position = this.button('margin-glance-position', localize('margin.glance.goToLine', "Go to a line"), 'workbench.action.gotoLine');
		this.language = this.button('margin-glance-language', localize('margin.glance.language', "Change the language"), 'workbench.action.editor.changeLanguageMode');
		const host = layout.getContainer(mainWindow, Parts.EDITOR_PART);
		if (!host) { return; }
		append(host, this.root);
		this._register(toDisposable(() => this.root.remove()));
		this._register(markers.onMarkerChanged(() => this.count()));
		this._register(editors.onDidActiveEditorChange(() => this.attach()));
		this._register(layout.onDidChangePartVisibility(() => this.place()));
		this.count();
		this.attach();
		this.place();
	}

	private button(name: string, title: string, command: string): HTMLButtonElement {
		const node = append(this.root, $<HTMLButtonElement>(`button.${name}`));
		node.type = 'button';
		this._register(this.hover.setupDelayedHover(node, { content: title }));
		node.setAttribute('aria-label', title);
		this._register(addDisposableListener(node, EventType.CLICK, () => { this.commands.executeCommand(command).then(undefined, () => undefined); }));
		return node;
	}

	private place(): void {
		this.root.classList.toggle('off', this.layout.isVisible(Parts.STATUSBAR_PART, mainWindow));
	}

	private count(): void {
		const { errors, warnings } = this.markers.getStatistics();
		this.errors.textContent = String(errors);
		this.warnings.textContent = String(warnings);
		this.problems.classList.toggle('shown', errors + warnings > 0);
	}

	private attach(): void {
		const editor = getCodeEditor(this.editors.activeTextEditorControl);
		this.root.classList.toggle('empty', !editor);
		this.editor.clear();
		if (!editor) { return; }
		const store = new DisposableStore();
		this.editor.value = store;
		const update = () => {
			const at = editor.getPosition();
			const model = editor.getModel();
			this.position.textContent = at ? localize('margin.glance.position', "Ln {0}, Col {1}", at.lineNumber, at.column) : '';
			this.language.textContent = model ? this.languages.getLanguageName(model.getLanguageId()) ?? model.getLanguageId() : '';
		};
		store.add(editor.onDidChangeCursorPosition(update));
		store.add(editor.onDidChangeModel(update));
		store.add(editor.onDidChangeModelLanguage(update));
		update();
	}
}
