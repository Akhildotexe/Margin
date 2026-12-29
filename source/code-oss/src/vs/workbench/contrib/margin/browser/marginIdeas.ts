/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

interface Idea { label: string; prompt: string }

// Different deck lengths give 60 distinct combinations. No adjacent rows share an idea.
const sites: Idea[] = [
	{ label: 'Interactive portfolio', prompt: 'Build an interactive portfolio website where visitors can filter my projects and open a case study for each one.' },
	{ label: 'Festival website', prompt: 'Design a festival website with a lineup by stage and a personal schedule I can save.' },
	{ label: 'City explorer', prompt: 'Create a city explorer website with neighborhood filters and a custom itinerary for a weekend trip.' },
	{ label: 'Sneaker studio', prompt: 'Build a sneaker studio website where shoppers can customize colors, pick a size and preview their design.' },
];
const games: Idea[] = [
	{ label: 'Space survival game', prompt: 'Make a space survival game in the browser where I dodge asteroids and try to beat my best time as they speed up.' },
	{ label: 'Dungeon adventure', prompt: 'Create a dungeon adventure in the browser with a maze, hidden treasure and a locked exit.' },
	{ label: 'Arcade racer', prompt: 'Build an arcade racer in the browser where I switch lanes to dodge traffic and score points as the road speeds up.' },
	{ label: 'Planet simulator', prompt: 'Make a planet simulator game in the browser where I manage energy, grow food and expand a colony.' },
	{ label: 'Color puzzle game', prompt: 'Design a color puzzle game in the browser where I flood a board with one color in a limited number of moves.' },
];
const apps: Idea[] = [
	{ label: 'Habit tracker app', prompt: 'Create a habit tracker web app with a weekly calendar, daily check-ins and saved progress.' },
	{ label: 'Project planner', prompt: 'Make a project planner web app with a board where I can add tasks and move them from idea to done.' },
	{ label: 'Budget dashboard', prompt: 'Build a budget dashboard web app that groups expenses by category and shows how much I have left to spend.' },
	{ label: 'Workout timer', prompt: 'Design a workout timer web app with custom exercise and rest intervals, a countdown and multiple rounds.' },
	{ label: 'Flashcard app', prompt: 'Create a flashcard web app where I can write cards, flip them to reveal answers and track what I know.' },
	{ label: 'Palette generator', prompt: 'Build a palette generator web app with color locks, random combinations and copyable hex codes.' },
];

export function projectIdeas(turn: number): Idea[] {
	return [sites[turn % sites.length], games[turn % games.length], apps[turn % apps.length]];
}
