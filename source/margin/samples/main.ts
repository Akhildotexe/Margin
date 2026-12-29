// Learning goal: calculate the average score using a for…of loop.
// Set your goal once. Hints follow your edits when you pause.

const scores: number[] = [82, 95, 71, 88];
let total = 0;

for (const score of scores) {
    console.log(score);
}

const average = total / scores.length;
console.log(`Average score: ${average}`);
