# Nonogram solver — make.fun "Build the best nonogram solver, 2 December 2026"

Entry: `main.ts` (I/O) + `solver.mjs` (algorithm). Node 22, no dependencies,
repo ~17 KB (limit 1 MiB). Reads `/input/<id>/puzzle.txt`, writes
`/output/<id>/solution.txt` (`#` filled, `.` empty).

## Algorithm

1. **Exact line solving** — forward/backward DP over block placements; a cell is
   set only when every consistent placement agrees on it. Propagated to a fixed
   point over all rows and columns. Verified against the kit's reference
   `solveLine` on 20,000 random lines: 0 mismatches.
2. **Probing** (boards up to 2,600 cells) — try every unknown cell both ways with
   propagation; a value that contradicts is ruled out, cells both trials agree
   on are set. Repeats while a pass settles enough cells.
3. **Depth-first search** — branch on the line with the fewest placements
   (single cell as fallback), propagate at every node.
4. **Budgets are work counts, never wall time**, so two runs are byte-identical
   (verified). Per-puzzle caps by size: ≤800 cells → 30k, ≤2,600 → 200k,
   bigger → 80k. Worst case ≈ 20 s locally for the whole set (wall limit 60 s).

## Results (kit's own checker)

| set | solved | score | time | baseline |
| --- | --- | --- | --- | --- |
| practice | 6/10 | 600,000 | 8.9 s | 200,000 |
| fresh draw 1 | 6/10 | 600,000 | 12.8 s | — |
| fresh draw 2 | 4/10 | 400,000 | 15.2 s | — |
| fresh draw 3 | 5/10 | 500,000 | 11.1 s | — |

The 4 small boards always solve; the 2 medium boards (40–50 a side) solve
about half the time each — that is the whole spread (400k–600k). The 4 big
(60–70 a side) resist search — even the kit's reference search fails the
biggest practice board with a 3,000,000-work budget, and the mediums of
fresh draw 2 fail it too at 2,000,000 work. A reward needs a score
strictly above the house baseline (200,000), which this entry clears on
every draw tested. Two runs are byte-identical (verified).

## Run locally

```sh
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
