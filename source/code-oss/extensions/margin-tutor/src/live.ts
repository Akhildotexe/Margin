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
	if (!context.live || !context.focused || !context.connected || context.busy || !context.uri || !context.code.trim() || context.code.length > 90000) { return; }
	const lesson = context.lesson;
	if (!lesson) { return context.goal.trim() ? 'review' : undefined; }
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

/** Diagnostics can enrich a scheduled check, but must not restart the learner's typing pause. */
export function liveDelay(pauseSeconds: number, lastRequest: number, now: number, guided = false, partial = false): number {
	const pause = Math.max(partial ? 2.5 : 0.4, Math.min(30, pauseSeconds)) * 1000;
	const cooldown = guided ? 3000 : 8000;
	return Math.max(pause, lastRequest ? cooldown - (now - lastRequest) : 0);
}
