/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { RunOnceScheduler } from '../../../../base/common/async.js';
import { mainWindow } from '../../../../base/browser/window.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { DEFAULT_EDITOR_MIN_DIMENSIONS } from '../../../browser/parts/editor/editor.js';
import { IWorkbenchLayoutService, Parts } from '../../../services/layout/browser/layoutService.js';
import './marginEditorLayout.css';

/** Give the editor the spare width. Use the grid's sashes so panels remain
 * manually resizable, and never resize a view in response to a sash drag. */
export class MarginEditorLayout extends Disposable {
	private readonly fitted = new Map<Parts, { preferred: number; applied: number }>();

	constructor(private readonly layout: IWorkbenchLayoutService) {
		super();
		const fit = this._register(new RunOnceScheduler(() => this.fit(), 0));
		let width = layout.mainContainerDimension.width;
		this._register(layout.onDidLayoutMainContainer(size => {
			if (size.width !== width) { width = size.width; fit.schedule(); }
		}));
		this._register(layout.onDidChangePartVisibility(event => {
			if (event.visible && event.source !== 'resize' && (event.partId === Parts.SIDEBAR_PART || event.partId === Parts.AUXILIARYBAR_PART || event.partId === Parts.EDITOR_PART)) {
				fit.schedule();
			}
		}));
		void layout.whenRestored.then(() => { if (!this._store.isDisposed) { fit.schedule(); } });
	}

	private fit(): void {
		const width = this.layout.mainContainerDimension.width;
		if (!width || !this.layout.isVisible(Parts.EDITOR_PART, mainWindow) || this.layout.isAuxiliaryBarMaximized() || this.layout.isPanelMaximized()) { return; }
		// At the editor minimum the grid also shrinks its neighbours. Remember
		// that allocation without treating it as a user's new sash position.
		const compressed = this.layout.getSize(Parts.EDITOR_PART).width <= DEFAULT_EDITOR_MIN_DIMENSIONS.width;
		this.fitSide(Parts.SIDEBAR_PART, Math.max(172, Math.min(248, Math.round(width * 0.18))), compressed);
		this.fitSide(Parts.AUXILIARYBAR_PART, Math.max(248, Math.min(310, Math.round(width * 0.22))), compressed);
	}

	private fitSide(part: Parts.SIDEBAR_PART | Parts.AUXILIARYBAR_PART, limit: number, compressed: boolean): void {
		if (!this.layout.isVisible(part)) { return; }
		const size = this.layout.getSize(part);
		if (!size.width) { return; }
		const previous = this.fitted.get(part);
		const preferred = compressed ? previous?.preferred ?? Math.max(size.width, limit)
			: previous?.applied === size.width ? previous.preferred : size.width;
		const width = Math.min(compressed ? size.width : preferred, limit);
		if (width !== size.width) { this.layout.setSize(part, { ...size, width }); }
		this.fitted.set(part, { preferred, applied: this.layout.getSize(part).width });
	}
}
