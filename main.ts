// Nonogram solver entry for make.fun "Build the best nonogram solver, 2 December 2026".
// Reads /input (or MAKEFUN_INPUT_DIR), writes /output (or MAKEFUN_OUTPUT_DIR)
// as <id>/solution.txt. See solver.mjs for the algorithm.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parsePuzzle, solvePuzzle, gridText } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Work budget per puzzle (work counts, so runs are deterministic). The
// practice set shows small/medium boards solve fast, while the 60x70 boards
// resist even 3M work of reference search — capping them bounds the wall
// clock: worst case ≈ 4 x 40k + 2 x 200k work ≈ 16 s locally.
function workLimit(puzzle) {
  const cells = puzzle.width * puzzle.height;
  if (cells <= 800) return 30000;
  if (cells <= 2600) return 200000;
  return 40000;
}

for (const id of readdirSync(I)
  .filter((d) => existsSync(join(I, d, 'puzzle.txt')))
  .sort()) {
  const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const { grid, solved } = solvePuzzle(puzzle, workLimit(puzzle));
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
  console.error(`${id}: ${solved ? 'solved' : 'unsolved (best effort)'}`);
}
