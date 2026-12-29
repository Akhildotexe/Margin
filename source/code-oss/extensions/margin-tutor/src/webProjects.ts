/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Starters are self-contained, editable pages. Never embed the user's prompt in HTML.
interface Example {
	title: string;
	intro: string;
	next: string;
	body: string;
	script: string;
	css?: string;
}

const base = `
  * { box-sizing:border-box }
  body { margin:0; min-height:100vh; color:#f2f6ff; background:radial-gradient(ellipse at top left,#253864,transparent 60%),#0c1428; font:16px/1.5 system-ui }
  main { width:min(92%,920px); margin:auto; padding:8vh 0 }
  h1 { font-size:clamp(36px,7vw,76px); letter-spacing:-.055em; line-height:1; margin:0 0 30px }
  h2 { margin:0 0 10px; letter-spacing:-.03em }
  article, section { border:1px solid #bed5ff28; border-radius:22px; padding:20px; background:#172442 }
  button, input, select { font:inherit; border:0; padding:10px 15px; border-radius:14px; max-width:100% }
  button { background:#b3f5dc; color:#10273a; cursor:pointer; font-weight:620 }
  button:hover { filter:brightness(1.12) }
  button:disabled { opacity:.5; cursor:default }
  input, select { color:inherit; background:#2b3e63; min-width:0 }
  input::placeholder { color:#c1cde2 }
  .row, form { display:flex; flex-wrap:wrap; align-items:center; gap:10px; margin:14px 0 }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(225px,100%),1fr)); gap:14px }
  p, output { color:#cbdbfa; overflow-wrap:anywhere }
  output { display:block; font-size:20px; margin:20px 0 }
  [aria-pressed=true] { background:#ffcc8c }
`;

const helpers = `
  const get = id => document.getElementById(id);
  function add(parent, tag, text = "") {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  }
  function action(parent, label, run) {
    const button = add(parent, "button", label);
    button.type = "button";
    button.onclick = run;
    return button;
  }
`;

function storage(key: string): string {
	return `
  const key = "margin-${key}-v1";
  function load(fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
    catch { return fallback; }
  }
  function save(value) {
    try { localStorage.setItem(key, JSON.stringify(value)); }
    catch { get("storage").textContent = "Storage is unavailable. Changes will last until you close this page."; }
  }
`;
}

const collections = {
	'interactive portfolio': {
		title: 'Selected work', filter: 'discipline',
		intro: 'Explore a filterable portfolio with project artwork and expandable case studies.',
		next: 'Try the Design filter. Replace one sample case study with your own.',
		items: [
			['Atlas', 'Design', 'A hiking log for first-time explorers. I replaced a long signup form with a single map pin so people can record a trail immediately.'],
			['Solstice', 'Photography', 'A series about winter light. I shot the same shoreline every morning for a month and paired the darkest and brightest frames.'],
			['Relay', 'Design', 'A neighborhood lending library. I prototyped a calendar so neighbors could see when a borrowed tool would be available.'],
			['Threshold', 'Photography', 'A portrait series framed by doorways. Each subject chose the place they felt most at home.']
		]
	},
	'festival website': {
		title: 'Afterglow Festival', filter: 'stage', list: 'My schedule',
		intro: 'Browse a festival lineup by stage and save a personal schedule on this device.',
		next: 'Add a set to your schedule, refresh and try changing the lineup.',
		items: [['Cloud Atlas', 'Garden', '2 PM · Ambient'], ['Soft Focus', 'Pier', '4 PM · Soul'], ['Wild Iris', 'Garden', '6 PM · Folk'], ['High Tide', 'Pier', '9 PM · Electronic']]
	},
	'city explorer': {
		title: 'A weekend in the city', filter: 'neighborhood', list: 'My itinerary',
		intro: 'Explore a fictional city by neighborhood and save stops to a weekend itinerary.',
		next: 'Choose two stops to visit. Add a place from your own neighborhood to the list.',
		items: [['Glasshouse', 'Old Town', 'Morning · Explore the botanical gardens'], ['Paper Alley', 'Old Town', 'Noon · Browse prints and zines'], ['Pier Nine', 'Harbor', 'Afternoon · Kayak the inlet'], ['Lantern Walk', 'Harbor', 'Sunset · Follow the waterfront lights']]
	}
};

function collection(key: keyof typeof collections): Example {
	const item = collections[key];
	const list = 'list' in item ? item.list : '';
	return {
		...item,
		body: `<label>Filter by ${item.filter} <select id="filter"><option value="">All</option></select></label>
  <div id="cards" class="grid"></div>
  ${list ? '<section><h2>' + list + '</h2><ol id="saved"></ol></section>' : ''}`,
		css: `
  .grid { margin:24px 0 }
  .art { height:150px; border-radius:14px; margin-bottom:16px; background:radial-gradient(circle at 65% 40%,#ffe9a9 0 14%,transparent 15%),linear-gradient(145deg,transparent 55%,#303b8d 56%),linear-gradient(40deg,#55d0bd,#ae82ff); filter:hue-rotate(var(--hue)) }`,
		script: `${helpers}${list ? storage(key) : ''}
  const items = ${JSON.stringify(item.items, null, 2)};
  const filter = get("filter");
  for (const category of new Set(items.map(item => item[1]))) add(filter, "option", category);
  ${list ? `const saved = load([]);
  function toggle(name) {
    const index = saved.indexOf(name);
    if (index < 0) saved.push(name);
    else saved.splice(index, 1);
    save(saved);
    render();
  }` : ''}
  function render() {
    const cards = get("cards");
    cards.replaceChildren();
    items.forEach(([name, category, details], index) => {
      if (filter.value && filter.value !== category) return;
      const card = add(cards, "article");
      const art = add(card, "div");
      art.className = "art";
      art.style.setProperty("--hue", index * 79 + "deg");
      add(card, "small", category);
      add(card, "h2", name);
      ${list ? `add(card, "p", details);
      action(card, saved.includes(name) ? "Remove" : "Add to list", () => toggle(name));` : `const story = add(card, "details");
      add(story, "summary", "View case study");
      add(story, "p", details);`}
    });
    ${list ? `get("saved").replaceChildren();
    if (!saved.length) add(get("saved"), "li", "Add your first pick above.");
    for (const name of saved) add(get("saved"), "li", name);` : ''}
  }
  filter.onchange = render;
  render();`
	};
}

const examples: Record<string, Example> = {
	'sneaker studio': {
		title: 'Sneaker studio', intro: 'Customize a sneaker illustration with a live color preview and size picker.',
		next: 'Change the upper and sole colors. Add a third color control for the laces.',
		body: `<section>
    <svg viewBox="0 0 520 240" role="img" aria-label="Your custom sneaker">
      <path id="upper" fill="#a392ff" d="M46 165 L55 72 Q61 46 82 60 Q148 116 199 30 L330 119 Q445 142 463 163 L465 195 L46 195Z"/>
      <path id="sole" fill="#c1ffde" d="M42 165 Q200 193 465 163 Q490 211 403 214 H80 Q30 214 42 165Z"/>
      <path stroke="white" stroke-linecap="round" stroke-width="10" d="M226 60l-35 35m61-17-35 35m61-17-35 35"/>
    </svg>
    <div class="row">
      <label>Upper <input id="paint" type="color" value="#a392ff"></label>
      <label>Sole <input id="trim" type="color" value="#c1ffde"></label>
      <label>Size <select id="size"><option>US 7</option><option>US 8</option><option>US 9</option><option>US 10</option><option>US 11</option></select></label>
    </div>
    <output id="design"></output>
  </section>`,
		css: 'input[type=color] { padding:3px; height:42px; vertical-align:middle }',
		script: `${helpers}
  function preview() {
    get("upper").setAttribute("fill", get("paint").value);
    get("sole").setAttribute("fill", get("trim").value);
    get("design").textContent = [get("size").value, get("paint").value, get("trim").value].join(" · ");
  }
  document.oninput = preview;
  preview();`
	},
	'dungeon adventure': {
		title: 'The vault below', intro: 'Explore a dungeon, collect the key and find the exit. Step on glowing tiles to reveal hidden treasure.',
		next: 'Use the arrow keys to find the key. Edit the maze to design your own level.',
		body: `<p>Find the key ◆ and reach the door ▣. Search the glowing tiles for gold.</p>
  <div id="maze"></div><output id="status"></output>
  <div class="row" id="controls"></div>`,
		css: `
  #maze { display:grid; grid-template-columns:repeat(9,1fr); max-width:460px; gap:4px }
  #maze span { display:grid; place-items:center; aspect-ratio:1; background:#253b60; border-radius:8px; color:#ffe19a; font-size:22px }
  #maze .wall { background:#080f20 }
  #maze .gold { box-shadow:inset 0 0 14px #ffc45166 }`,
		script: `${helpers}
  const map = ["#########", "#..#..K.#", "#.##.##.#", "#..?.#..#", "##.#.#.##", "#..#.?..#", "#.###.#.#", "#?...#..E", "#########"].join("").split("");
  let player = 10, gold = 0, key = false, won = false;
  function draw() {
    get("maze").replaceChildren();
    map.forEach((cell, i) => {
      const tile = add(get("maze"), "span", i === player ? "●" : cell === "K" ? "◆" : cell === "E" ? "▣" : "");
      tile.className = cell === "#" ? "wall" : cell === "?" ? "gold" : "";
    });
    get("status").textContent = (won ? "You escaped!" : key ? "Key collected" : "Find the key") + " · Gold " + gold;
  }
  function move(step) {
    const next = player + step;
    if (won || map[next] === "#" || (map[next] === "E" && !key)) return;
    player = next;
    if (map[player] === "K") key = true;
    if (map[player] === "?") gold++;
    if (map[player] === "E") won = true;
    map[player] = ".";
    draw();
  }
  const steps = { Left:-1, Right:1, Up:-9, Down:9 };
  for (const [label, step] of Object.entries(steps)) action(get("controls"), label, () => move(step));
  document.onkeydown = event => {
    if (event.key.startsWith("Arrow")) { event.preventDefault(); move(steps[event.key.slice(5)]); }
  };
  action(get("controls"), "Restart", () => location.reload());
  draw();`
	},
	'planet simulator': {
		title: 'Outpost 17', intro: 'Balance solar power, harvests and population to grow a colony to 20 people.',
		next: 'Build a farm, then advance a day. Change the starting resources to rebalance the game.',
		body: `<p>Grow your colony to 20. Each resident eats one ration per day. Each farm uses one power to grow four rations.</p>
  <section><output id="stats"></output><div id="actions" class="row"></div><p id="log"></p></section>`,
		script: `${helpers}
  let day = 1, power = 10, food = 12, people = 3, farms = 1, panels = 1;
  function render() {
    get("stats").textContent = ["Day " + day, people + " residents", food + " food", power + " power", farms + " farms", panels + " panels"].join(" · ");
    const row = get("actions");
    row.replaceChildren();
    if (people <= 0 || people >= 20) {
      get("log").textContent = people >= 20 ? "Colony thriving!" : "The colony ran out of food.";
      action(row, "New colony", () => location.reload());
      return;
    }
    action(row, "Add farm · 5 power", () => { power -= 5; farms++; render(); }).disabled = power < 5;
    action(row, "Solar panel · 6 food", () => { food -= 6; panels++; render(); }).disabled = food < 6;
    action(row, "Recruit · 4 food", () => { food -= 4; people++; render(); }).disabled = food < 4;
    action(row, "Next day", () => {
      day++;
      power += panels * 3;
      const active = Math.min(power, farms);
      power -= active;
      food += active * 4 - people;
      if (food < 0) { people = Math.max(0, people + food); food = 0; }
      render();
    });
  }
  render();`
	},
	'color puzzle': {
		title: 'Flood the grid', intro: 'Take over a color grid from the top left in 16 moves or fewer.',
		next: 'Pick a neighboring color to expand your region. Try changing the board size.',
		body: '<div id="board"></div><div id="colors" class="row"></div><output id="status"></output>',
		css: '#board { max-width:420px; display:grid; gap:3px } #board span { aspect-ratio:1; border-radius:5px; color:#10182a; display:grid; place-items:center } #colors button { color:#10182a }',
		script: `${helpers}
  const colors = ["#92d9ff", "#ffaabb", "#ffd580", "#97f4c4"];
  const size = 8;
  let moves = 16;
  const board = Array.from({ length:size * size }, () => Math.floor(Math.random() * colors.length));
  get("board").style.gridTemplateColumns = "repeat(" + size + ",1fr)";
  const tiles = board.map(() => add(get("board"), "span"));
  function draw() {
    board.forEach((color, i) => {
      tiles[i].style.background = colors[color];
      tiles[i].textContent = color + 1;
    });
    const won = board.every(c => c === board[0]);
    get("status").textContent = won ? "Solved!" : moves ? moves + " moves left" : "Out of moves";
    if (won) moves = 0;
  }
  function flood(color) {
    const from = board[0];
    if (!moves || color === from) return;
    moves--;
    const stack = [0];
    while (stack.length) {
      const i = stack.pop();
      if (board[i] !== from) continue;
      board[i] = color;
      stack.push(i - size, i + size);
      if (i % size) stack.push(i - 1);
      if (i % size < size - 1) stack.push(i + 1);
    }
    draw();
  }
  colors.forEach((color, i) => action(get("colors"), i + 1, () => flood(i)).style.background = color);
  action(get("colors"), "New board", () => location.reload());
  draw();`
	},
	'habit tracker': {
		title: 'Small wins', intro: 'Add habits, check off each day and see your saved progress over the last week.',
		next: 'Add a habit, mark today complete and refresh. Try adding a streak counter.',
		body: '<form><input id="name" required placeholder="New habit" aria-label="Habit"><button>Add habit</button></form><div id="habits"></div>',
		css: '#habits section { margin:12px 0 }',
		script: `${helpers}${storage('habits')}
  const habits = load([{ name:"Read for 15 minutes", days:[] }]);
  const dates = Array.from({length:7}, (_, i) => {
    const date = new Date();
    date.setDate(date.getDate() - 6 + i);
    return date;
  });
  function render() {
    get("habits").replaceChildren();
    habits.forEach((habit, index) => {
      const card = add(get("habits"), "section");
      const count = dates.filter(date => habit.days.includes(date.toDateString())).length;
      add(card, "h2", habit.name + " · " + count + "/7");
      const row = add(card, "div");
      row.className = "row";
      for (const date of dates) {
        const day = date.toDateString();
        const checked = habit.days.includes(day);
        const button = action(row, date.toLocaleDateString(undefined, { weekday:"short" }) + (checked ? " ✓" : ""), () => {
          if (checked) habit.days = habit.days.filter(d => d !== day);
          else habit.days.push(day);
          save(habits);
          render();
        });
        button.title = day;
        button.setAttribute("aria-pressed", checked);
      }
      action(row, "Remove", () => { habits.splice(index, 1); save(habits); render(); });
    });
  }
  document.querySelector("form").onsubmit = event => {
    event.preventDefault();
    const name = get("name").value.trim();
    if (name) habits.push({name, days:[]});
    get("name").value = "";
    save(habits);
    render();
  };
  render();`
	},
	'project planner': {
		title: 'Project board', intro: 'Organize tasks across three columns and save your board in this browser.',
		next: 'Add a task and move it to Done. Add a fourth column for review.',
		body: '<form><input id="task" required placeholder="Describe a task" aria-label="Task"><button>Add task</button></form><div class="grid" id="board"></div>',
		css: 'article { margin-top:12px; background:#213358 }',
		script: `${helpers}${storage('board')}
  const tasks = load([{name:"Sketch the first screen", stage:0}]);
  function render() {
    get("board").replaceChildren();
    const columns = ["Idea", "In progress", "Done"].map(label => {
      const column = add(get("board"), "section");
      add(column, "h2", label);
      return column;
    });
    tasks.forEach((task, index) => {
      const card = add(columns[task.stage], "article");
      add(card, "p", task.name);
      const row = add(card, "div");
      row.className = "row";
      if (task.stage > 0) action(row, "Back", () => { task.stage--; render(); });
      if (task.stage < columns.length - 1) action(row, "Move on", () => { task.stage++; render(); });
      action(row, "Remove", () => { tasks.splice(index, 1); render(); });
    });
    save(tasks);
  }
  document.querySelector("form").onsubmit = event => {
    event.preventDefault();
    const name = get("task").value.trim();
    if (name) tasks.push({name, stage:0});
    get("task").value = "";
    render();
  };
  render();`
	},
	'budget dashboard': {
		title: 'Monthly budget', intro: 'Set a spending target, log expenses and see totals by category.',
		next: 'Add two expenses. Edit the category list to reflect your own budget.',
		body: `<label>Budget in dollars <input id="budget" type="number" min="0" value="1000"></label>
  <output id="balance"></output>
  <form>
    <select id="category" aria-label="Category"><option>Food</option><option>Rent</option><option>Travel</option><option>Other</option></select>
    <input id="amount" aria-label="Amount" placeholder="Amount" type="number" min="0.01" step=".01" required>
    <button>Add expense</button>
  </form>
  <div id="breakdown" class="grid"></div>
  <div id="expenses"></div>`,
		script: `${helpers}
  const expenses = [];
  const money = cents => (cents / 100).toLocaleString("en-US", { style:"currency", currency:"USD" });
  function render() {
    const totals = {};
    let balance = Math.round(Number(get("budget").value) * 100);
    get("expenses").replaceChildren();
    expenses.forEach(({category, cents}, i) => {
      totals[category] = (totals[category] || 0) + cents;
      balance -= cents;
      const row = add(get("expenses"), "div");
      row.className = "row";
      add(row, "span", category + " · " + money(cents));
      action(row, "Remove", () => { expenses.splice(i, 1); render(); });
    });
    get("balance").textContent = money(balance) + " remaining";
    get("breakdown").replaceChildren();
    for (const [category, total] of Object.entries(totals)) {
      const card = add(get("breakdown"), "article");
      add(card, "small", category);
      add(card, "h2", money(total));
    }
  }
  get("budget").oninput = render;
  document.querySelector("form").onsubmit = event => {
    event.preventDefault();
    expenses.push({category:get("category").value, cents:Math.round(get("amount").value * 100)});
    get("amount").value = "";
    render();
  };
  render();`
	},
	'workout timer': {
		title: 'Interval studio', intro: 'Run a custom workout with timed exercise and recovery rounds.',
		next: 'Start with two short rounds. Add a warm-up before the first exercise.',
		body: `<form>
    <label>Work (s) <input type="number" min="1" max="3600" required id="work" value="30"></label>
    <label>Rest (s) <input type="number" min="1" max="3600" required id="rest" value="15"></label>
    <label>Rounds <input type="number" min="1" max="99" required id="rounds" value="4"></label>
    <button>Start</button><button type="reset">Reset</button>
  </form>
  <section><h2 id="phase">Ready</h2><output id="clock">00:30</output></section>`,
		css: 'section { text-align:center } #clock { font-size:clamp(60px,16vw,150px); font-variant-numeric:tabular-nums }',
		script: `${helpers}
  let timer;
  const form = document.querySelector("form");
  form.onreset = () => {
    clearInterval(timer);
    get("phase").textContent = "Ready";
    get("clock").textContent = "00:30";
  };
  form.onsubmit = event => {
    event.preventDefault();
    clearInterval(timer);
    const work = Number(get("work").value), rest = Number(get("rest").value);
    const rounds = Number(get("rounds").value);
    const start = Date.now();
    function tick() {
      const elapsed = Math.floor((Date.now() - start) / 1000);
      const round = Math.floor(elapsed / (work + rest)) + 1;
      const second = elapsed % (work + rest);
      const done = elapsed >= rounds * (work + rest) - rest;
      const left = done ? 0 : (second < work ? work : work + rest) - second;
      get("phase").textContent = done ? "Workout complete" : (second < work ? "Work" : "Rest") + " · " + round + " / " + rounds;
      get("clock").textContent = [Math.floor(left / 60), left % 60].map(n => String(n).padStart(2, "0")).join(":");
      if (done) clearInterval(timer);
    }
    timer = setInterval(tick, 200);
    tick();
  };`
	},
	'flashcard': {
		title: 'Recall', intro: 'Create a study deck, reveal answers and track which cards you know.',
		next: 'Write a new card and test yourself. Try adding a filter for cards you missed.',
		body: `<form><input id="question" aria-label="Question" placeholder="Question" required><input id="answer" aria-label="Answer" placeholder="Answer" required><button>Add card</button></form>
  <section><h2 id="card"></h2><div id="actions" class="row"></div></section><output id="progress"></output>`,
		script: `${helpers}${storage('cards')}
  const cards = load([{q:"What does CSS control?", a:"The look and layout of a web page.", known:false}]);
  let index = 0, flipped = false;
  function draw() {
    const card = cards[index];
    get("card").textContent = flipped ? card.a : card.q;
    const row = get("actions");
    row.replaceChildren();
    action(row, flipped ? "See question" : "Reveal answer", () => { flipped = !flipped; draw(); });
    for (const known of [true, false]) {
      action(row, known ? "Got it" : "Practice again", () => {
        card.known = known;
        save(cards);
        index = (index + 1) % cards.length;
        flipped = false;
        draw();
      });
    }
    get("progress").textContent = cards.filter(c => c.known).length + " of " + cards.length + " learned";
  }
  document.querySelector("form").onsubmit = event => {
    event.preventDefault();
    cards.push({q:get("question").value, a:get("answer").value, known:false});
    save(cards);
    index = cards.length - 1;
    flipped = false;
    event.target.reset();
    draw();
  };
  draw();`
	},
	'palette generator': {
		title: 'Color lab', intro: 'Generate palettes, lock favorite colors and copy their hex values.',
		next: 'Lock a favorite swatch and generate a new palette. Try increasing the number of swatches.',
		body: '<div id="palette" class="grid"></div><div class="row"><button id="mix">Generate palette</button></div><output id="status"></output>',
		css: '.grid { grid-template-columns:repeat(auto-fit,minmax(145px,1fr)) } .swatch { height:22vh; border-radius:14px } input { width:100%; margin:14px 0 }',
		script: `${helpers}
  const colors = Array.from({length:5}, () => ({locked:false}));
  function mix() {
    get("palette").replaceChildren();
    for (const color of colors) {
      if (!color.locked) color.hex = "#" + Math.floor(Math.random() * 16777216).toString(16).padStart(6, "0");
      const card = add(get("palette"), "article");
      const swatch = add(card, "div");
      swatch.className = "swatch";
      swatch.style.background = color.hex;
      const code = add(card, "input");
      code.value = color.hex;
      code.readOnly = true;
      code.onclick = () => code.select();
      const row = add(card, "div");
      row.className = "row";
      const lock = action(row, color.locked ? "Unlock" : "Lock", () => {
        color.locked = !color.locked;
        lock.textContent = color.locked ? "Unlock" : "Lock";
        lock.setAttribute("aria-pressed", color.locked);
      });
      lock.setAttribute("aria-pressed", color.locked);
      action(row, "Copy", async () => {
        try {
          await navigator.clipboard.writeText(color.hex);
          get("status").textContent = "Copied " + color.hex;
        } catch {
          code.select();
          get("status").textContent = "Press Command+C or Ctrl+C to copy the selected color.";
        }
      });
    }
  }
  get("mix").onclick = mix;
  mix();`
	}
};

function arcade(space: boolean): Example {
	return {
		title: space ? 'Orbit run' : 'Night circuit',
		intro: space ? 'Pilot a ship through an asteroid field that speeds up the longer you survive.' : 'Race through traffic, switch lanes and score a point for each car you pass.',
		next: 'Use the arrow keys or the buttons below the game. Try changing the speed or adding another lane.',
		body: `<p>Use ← and → to switch lanes. Avoid the ${space ? 'asteroids' : 'other cars'}.</p>
  <section>
    <output id="score"></output>
    <canvas id="track" width="360" height="420" aria-label="Three lanes"></canvas>
    <div class="row"><button id="left">Left</button><button id="start">Start</button><button id="right">Right</button></div>
  </section>`,
		css: 'section { width:fit-content; max-width:100%; margin:auto } canvas { display:block; width:100%; max-height:52vh; border-radius:16px } .row { justify-content:center }',
		script: `${helpers}${storage(space ? 'orbit' : 'circuit')}
  const ctx = get("track").getContext("2d");
  let lane = 1, score = 0, elapsed = 0, last = 0, playing = false;
  let obstacles = [], best = load(0), distance = 0;
  function steer(step) {
    lane = Math.max(0, Math.min(2, lane + step));
    draw();
  }
  get("left").onclick = () => steer(-1);
  get("right").onclick = () => steer(1);
  document.onkeydown = event => {
    if (event.key === "ArrowLeft") steer(-1);
    if (event.key === "ArrowRight") steer(1);
  };
  function draw() {
    ctx.fillStyle = "#091329";
    ctx.fillRect(0, 0, 360, 420);
    ctx.fillStyle = "#394c75";
    ${space ? `for (let i = 0; i < 60; i++) ctx.fillRect((i * 157) % 360, (i * 97 + distance / 3) % 420, 3, 3);` : `for (let y = distance % 44 - 44; y < 420; y += 44) {
      ctx.fillRect(119, y, 3, 22);
      ctx.fillRect(239, y, 3, 22);
    }`}
    ctx.fillStyle = "#ff987f";
    for (const item of obstacles) {
      const x = 60 + item.lane * 120;
      ${space ? `ctx.beginPath();
      ctx.arc(x, item.y, 24, 0, Math.PI * 2);
      ctx.fill();` : `ctx.fillRect(x - 22, item.y - 26, 44, 52);`}
    }
    const x = lane * 120 + 60;
    ctx.fillStyle = "#87ffdf";
    ${space ? `ctx.beginPath();
    ctx.moveTo(x, 330);
    ctx.lineTo(x - 24, 380);
    ctx.lineTo(x + 24, 380);
    ctx.fill();` : `ctx.fillRect(x - 22, 330, 44, 50);
    ctx.fillStyle = "#18465e";
    ctx.fillRect(x - 16, 340, 32, 14);`}
    get("score").textContent = ${space ? '"Time " + score + "s"' : '"Passed " + score'} + " · Best " + best;
  }
  function frame(now) {
    const dt = Math.min((now - last) / 1000, .05);
    last = now;
    elapsed += dt;
    const movement = dt * Math.min(360, 130 + elapsed * 6);
    distance += movement;
    if (!obstacles.length || obstacles.at(-1).y > 145) {
      obstacles.push({lane:Math.floor(Math.random() * 3), y:-30});
    }
    for (const item of obstacles) item.y += movement;
    ${space ? 'score = Math.floor(elapsed);' : ''}
    if (obstacles[0].y > 450) { obstacles.shift(); ${space ? '' : 'score++;'} }
    draw();
    if (obstacles.some(item => item.lane === lane && Math.abs(item.y - 355) < 49)) {
      playing = false;
      best = Math.max(score, best);
      save(best);
      draw();
      get("start").disabled = false;
      get("start").textContent = "Play again";
      return;
    }
    requestAnimationFrame(frame);
  }
  get("start").onclick = () => {
    if (playing) return;
    playing = true;
    get("start").disabled = true;
    lane = 1;
    obstacles = [];
    score = elapsed = distance = 0;
    last = performance.now();
    requestAnimationFrame(frame);
  };
  draw();`
	};
}

export function webProject(goal: string) {
	const text = goal.toLowerCase();
	const gallery = (Object.keys(collections) as (keyof typeof collections)[]).find(key => text.includes(key));
	const key = gallery ?? ['space survival', 'arcade racer', ...Object.keys(examples)].find(term => text.includes(term));
	if (!key) { return; }
	const example = gallery ? collection(gallery) : examples[key] ?? arcade(key === 'space survival');
	return {
		folder: key.replaceAll(' ', '-'), title: example.title, intro: example.intro, next: example.next,
		page: (build: boolean) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${example.title}</title>
<style>${base}${example.css ?? ''}
</style>
</head>
<body>
<main>
  <h1>${example.title}</h1>
  ${example.body}
  <p id="storage" role="status"></p>
</main>
<script>${build ? example.script : '\n  // Start here. Select a control by its id and add a click handler.'}
</script>
</body>
</html>
`
	};
}
