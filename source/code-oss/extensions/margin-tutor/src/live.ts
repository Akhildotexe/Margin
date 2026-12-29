/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export interface LiveContext {
	live: boolean;
	focused: boolean;
	connected: boolean;
	goal: string;
	busy: boolean;
	uri: string;
	version: number;
	code: string;
	diagnostics: string;
	lesson?: { uri: string; code: string; index: number; target: string; check: string };
	run?: { uri: string; documentVersion: number; finishedAt?: string };
}

/** Decides from evidence whether the next automatic request should review or check. */
export function liveAction(context: LiveContext): 'review' | 'check' | undefined {
	if (!context.live || !context.focused || !context.connected || !context.goal.trim() || context.busy || !context.uri) { return; }
	const lesson = context.lesson;
	if (!lesson) { return 'review'; }
	if (lesson.uri !== context.uri || lesson.target !== 'code') { return; }
	if (lesson.check === 'run') {
		return context.run?.finishedAt && context.run.uri === context.uri && context.run.documentVersion === context.version ? 'check' : undefined;
	}
	return context.code !== lesson.code ? 'check' : undefined;
}

/** Prevents repeated requests for unchanged code, diagnostics, step and run evidence. */
export function liveKey(context: LiveContext): string {
	return JSON.stringify([context.uri, context.version, context.goal, context.diagnostics,
		context.lesson?.index, context.lesson?.check, context.run?.finishedAt]);
}

export function liveDelay(pauseSeconds: number, lastRequest: number, now: number): number {
	return Math.max(Math.max(2, pauseSeconds) * 1000, 8000 - (now - lastRequest));
}
