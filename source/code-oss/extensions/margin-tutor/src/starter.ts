/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { mkdir, rmdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { webProject } from './webProjects.ts';

export type StartStyle = 'tutor' | 'build';
export type ProjectLanguage = 'python' | 'javascript' | 'typescript' | 'html' | 'java' | 'swift' | 'cpp' | 'c' | 'go' | 'ruby' | 'rust';
export interface ProjectPlan { goal: string; style: StartStyle; language: ProjectLanguage; folder: string; file: string; code: string; intro: string; next: string }

const languages: Record<ProjectLanguage, { match: RegExp; file: string; code: string }> = {
	typescript: { match: /\b(?:typescript|tsx?)\b/i, file: 'main.ts', code: 'const friend: string = "world";\nconsole.log("Hello, " + friend + "!");\n' },
	javascript: { match: /\b(?:javascript|node(?:\.js)?|jsx?)\b/i, file: 'main.js', code: 'const friend = "world";\nconsole.log("Hello, " + friend + "!");\n' },
	python: { match: /\b(?:python3?|py)\b/i, file: 'main.py', code: 'name = "world"\nprint(f"Hello, {name}!")\n' },
	html: { match: /\b(?:html|css|website|web page|webpage|landing page|portfolio|browser|web app)\b/i, file: 'index.html', code: '<!doctype html>\n<html lang="en">\n<meta charset="utf-8">\n<title>My first page</title>\n<h1>Hello, world!</h1>\n</html>\n' },
	java: { match: /\bjava\b/i, file: 'Main.java', code: 'class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello, world!");\n    }\n}\n' },
	swift: { match: /\bswift(?:ui)?\b/i, file: 'main.swift', code: 'print("Hello, world!")\n' },
	cpp: { match: /\bc\+\+|\bcpp\b/i, file: 'main.cpp', code: '#include <iostream>\n\nint main() {\n    std::cout << "Hello, world!" << std::endl;\n}\n' },
	c: { match: /^c$|\bC (?:language|programming)\b|\b(?:learn|using|in) c\b/i, file: 'main.c', code: '#include <stdio.h>\n\nint main(void) {\n    puts("Hello, world!");\n    return 0;\n}\n' },
	go: { match: /^go$|\bgolang\b|\b(?:learn|using|in) go\b/i, file: 'main.go', code: 'package main\n\nimport "fmt"\n\nfunc main() {\n    fmt.Println("Hello, world!")\n}\n' },
	ruby: { match: /\bruby\b/i, file: 'main.rb', code: 'puts "Hello, world!"\n' },
	rust: { match: /\brust\b/i, file: 'main.rs', code: 'fn main() {\n    println!("Hello, world!");\n}\n' },
};

const board = `cells = list("123456789")


def draw():
    for row in range(0, 9, 3):
        print(" | ".join(cells[row:row + 3]))


draw()
`;
const game = board + `
wins = [(0, 1, 2), (3, 4, 5), (6, 7, 8),
        (0, 3, 6), (1, 4, 7), (2, 5, 8),
        (0, 4, 8), (2, 4, 6)]
player = "X"

for turn in range(9):
    while True:
        move = input(f"{player}, choose a free square (1-9): ").strip()
        if move in cells and move not in ("X", "O"):
            cells[cells.index(move)] = player
            break
        print("Choose a number that is still on the board.")
    draw()
    if any(cells[a] == cells[b] == cells[c] for a, b, c in wins):
        print(f"{player} wins!")
        break
    player = "O" if player == "X" else "X"
else:
    print("It's a draw!")
`;
const jsBoard = `const cells = [..."123456789"];

function draw() {
  for (let i = 0; i < 9; i += 3) {
    console.log(cells.slice(i, i + 3).join(" | "));
  }
}

draw();
`;
const jsGame = `import { createInterface } from "node:readline";

` + jsBoard + `
const input = createInterface({ input: process.stdin, output: process.stdout });
const wins = [[0,1,2], [3,4,5], [6,7,8], [0,3,6], [1,4,7], [2,5,8], [0,4,8], [2,4,6]];
let player = "X";
let turn = 0;
console.log("X, choose a free square (1-9):");
for await (const line of input) {
  const choice = line.trim();
  if (!/^[1-9]$/.test(choice) || !cells.includes(choice)) {
    console.log("Choose a free square.");
    continue;
  }
  cells[cells.indexOf(choice)] = player;
  draw();
  turn++;
  if (wins.some(([a,b,c]) => cells[a] === cells[b] && cells[b] === cells[c])) {
    console.log(player + " wins!");
    break;
  }
  if (turn === 9) {
    console.log("It's a draw!");
    break;
  }
  player = player === "X" ? "O" : "X";
  console.log(player + ", choose a free square (1-9):");
}
input.close();
`;
const website = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>My corner of the web</title>
<style>
  body { margin: 0; padding: 12vh 9vw; background: #101a32; color: #eff4ff; font: 18px/1.5 system-ui; }
  main { max-width: 35rem; margin: auto; }
  h1 { font-size: clamp(38px, 8vw, 72px); letter-spacing: -.05em; line-height: 1.1; }
  button { padding: .8em 1.3em; border: 0; background: #bcdaff; color: #10204b; font: inherit; border-radius: 99px; cursor: pointer; }
  .day { background: #f1f6ff; color: #172952; }
</style>
<main>
  <h1>Hi, I'm learning to build for the web.</h1>
  <p>This is the first page I made. Try changing the colors.</p>
  <button>Switch theme</button>
</main>
<script>
  document.querySelector("button").onclick = () => document.body.classList.toggle("day");
</script>
</html>
`;

/** The sentence stays in workspace state. Only fixed, reviewable local examples are written to disk. */
export function planProject(idea: string, style: StartStyle, selected?: string): ProjectPlan {
	const goal = idea.trim().slice(0, 4000);
	if (!goal || !['tutor', 'build'].includes(style)) { throw new Error('Describe a project to get started.'); }
	const language = selected && Object.hasOwn(languages, selected) ? selected as ProjectLanguage :
		(Object.keys(languages) as ProjectLanguage[]).find(lang => languages[lang].match.test(goal)) ?? 'python';
	const { file, code } = languages[language];
	const gameIdea = /\btic[\s-]*tac[\s-]*toe\b|\bnoughts and crosses\b/i.test(goal);
	const build = style === 'build';
	const plan: ProjectPlan = {
		goal, style, language, file, code, folder: language + (build ? '-project' : '-practice'),
		intro: build ? 'I’ll start with a working Hello World program you can build on.' : 'Let’s run a short greeting and change what it says.',
		next: 'Press ⌘R to run the program. Replace “world” with your name and run it again.'
	};
	if (gameIdea && ['python', 'javascript', 'typescript'].includes(language)) {
		plan.folder = 'tic-tac-toe';
		plan.code = language === 'python' ? (build ? game : board) : (build ? jsGame : jsBoard);
		plan.intro = build ? 'I’ll set up a two-player tic-tac-toe game you can run in the terminal.' : 'Let’s draw a numbered board first. Then we’ll add turns and check for a winner.';
		plan.next = build ? 'Press ⌘R. Take turns choosing squares 1 through 9. Can you make three in a row?' :
			'Press ⌘R to see the board. Add ' + (language === 'python' ? 'cells[4] = "X"' : 'cells[4] = "X";') + ' just before the last draw() call, then run again to claim the center.';
	} else if (language === 'html') {
		const project = webProject(goal);
		if (project) {
			plan.folder = project.folder;
			plan.intro = build ? project.intro : 'Start with the layout for ' + project.title + ' and add the interactions one step at a time.';
			plan.code = project.page(build);
			plan.next = 'Press ⌘R to open the page. ' + (build ? project.next : 'Edit the heading inside <h1>, save and refresh. Then ask me how to wire up the first control.');
			if (process.platform === 'win32') { plan.next = plan.next.replaceAll('⌘R', 'Ctrl+Alt+R'); }
	return plan;
		}
		plan.folder = 'my-website';
		plan.intro = build ? 'I’ll make a small page with a light and dark theme.' : 'Let’s start with one headline you can change in the browser.';
		if (build) { plan.code = website; }
		plan.next = 'Press ⌘R to open the page in your browser. Change the text between <h1> and </h1>, save and refresh.';
	} else if (language === 'python' && /\b(?:game|guess|guessing)\b/i.test(goal)) {
		plan.folder = 'guess-the-number';
		plan.intro = build ? 'I’ll create a playable number guessing game.' : 'Let’s ask the player for a guess, then check it against a secret number.';
		plan.code = build ? 'from random import randint\n\nsecret = randint(1, 10)\nwhile True:\n    guess = input("Guess a number from 1 to 10: ").strip()\n    if guess not in [str(n) for n in range(1, 11)]:\n        print("Enter a number from 1 to 10.")\n    elif int(guess) == secret:\n        print("You got it!")\n        break\n    else:\n        print("Try higher" if int(guess) < secret else "Try lower")\n' : 'secret = "7"\nguess = input("Guess a number: ")\nprint(guess == secret)\n';
		plan.next = build ? 'Press ⌘R to play. See how many tries it takes to find the number.' : 'Press ⌘R, type 7 and press Enter. Change the secret and try again.';
	}
	if (process.platform === 'win32') { plan.next = plan.next.replaceAll('⌘R', 'Ctrl+Alt+R'); }
	return plan;
}

export function invalidWindowsName(name: string): boolean {
	return /[<>"|?*]|[. ]$/.test(name) || /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i.test(name);
}

/** Create a new direct child only. Never merge with an existing project or follow a same-name symlink. */
export async function writeProject(parent: string, name: string, plan: ProjectPlan): Promise<string> {
	const folder = name.trim();
	if (process.platform === 'win32' && invalidWindowsName(folder)) { throw new Error('Choose a valid Windows folder name without reserved characters or a trailing dot.'); }
	if (!folder || folder.length > 80 || folder.startsWith('.') || /[\\/:\x00-\x1f\x7f]/.test(folder)) { throw new Error('Pick a folder name without a leading dot, colon or slash.'); }
	await mkdir(parent, { recursive: true });
	const directory = join(parent, folder);
	try { await mkdir(directory); }
	catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'EEXIST') { throw new Error('That folder already exists. Choose a different name or open it as an existing project.'); }
		throw error;
	}
	try { await writeFile(join(directory, plan.file), plan.code, { flag: 'wx' }); }
	catch (error) { await rmdir(directory).catch(() => {}); throw error; }
	return directory;
}
