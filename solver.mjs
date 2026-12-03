// Nonogram solver core: exact line solving (forward/backward DP over block
// placements) to a fixed point, probing, then depth-first search branching on
// whole lines (single cells as a fallback). Deterministic: fixed iteration
// order, work-count budgets only, no clock, no randomness.
//
// Cell values: 0 unknown, 1 filled, 2 empty.

export { UNKNOWN, FILLED, EMPTY, parsePuzzle, solveLine, propagate, probe, lineProbe, enumPlacements, countPlacements, dfs, solvePuzzle, gridText };

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------- parsing
function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

// ---------------------------------------------------------------- line DP
// Scratch buffers reused across solveLine calls (lines are at most 70 cells).
const SCRATCH = {
  fillBefore: new Int32Array(71),
  emptyBefore: new Int32Array(71),
  fwd: new Uint8Array(36 * 71),
  bwd: new Uint8Array(36 * 71),
  canEmpty: new Uint8Array(70),
  diff: new Int32Array(71),
};

// Solve one line exactly: `line` (cells) against `clue` (block lengths).
// Writes the cells every consistent placement agrees on into `out`.
// Returns false when no placement fits (contradiction).
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const { fillBefore, emptyBefore, fwd, bwd, canEmpty, diff } = SCRATCH;
  // The scratch arrays are reused across calls: zero the region this call uses,
  // because the DP reads boundary entries (fwd[j][0], bwd[j][L]) that the
  // recurrences never write (they are 0 by definition).
  const W = L + 1;
  fwd.fill(0, 0, (k + 1) * W);
  bwd.fill(0, 0, (k + 1) * W);
  for (let i = 0; i < L; i++) {
    fillBefore[i + 1] = fillBefore[i] + (line[i] === FILLED ? 1 : 0);
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const noFill = (a, b) => fillBefore[b] - fillBefore[a] === 0;
  const noEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] === 0;

  // fwd[j * (L + 1) + i]: first j blocks fit in the first i cells.
  for (let i = 0; i <= L; i++) fwd[i] = noFill(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W;
    const prev = (j - 1) * W;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) ok = fwd[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W + L] !== 1) return false;

  // bwd[j * (L + 1) + i]: blocks j..k-1 fit in cells [i, L).
  for (let i = 0; i <= L; i++) bwd[k * W + i] = noFill(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W;
    const next = (j + 1) * W;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = bwd[k * W + e] === 1;
        else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }

  // canEmpty[c]: some split leaves cell c empty.
  for (let c = 0; c < L; c++) {
    canEmpty[c] = 0;
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W + c] === 1 && bwd[j * W + c + 1] === 1) {
        canEmpty[c] = 1;
        break;
      }
    }
  }
  // canFill[c]: some block placed over cell c (difference array over starts).
  for (let i = 0; i <= L; i++) diff[i] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    const base = j * W;
    const next = (j + 1) * W;
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[base + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right =
        j === k - 1 ? bwd[k * W + e] === 1 : e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
      if (!right) continue;
      diff[s]++;
      diff[e]--;
    }
  }
  let cover = 0;
  for (let c = 0; c < L; c++) {
    cover += diff[c];
    const f = cover > 0;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

// ---------------------------------------------------------------- propagation
// Line solving to a fixed point on `grid` (changed in place). `dirtyRows` /
// `dirtyCols` optionally limit the first pass to those lines (a trial that changed
// one cell starts dirty only there). Returns 'solved' | 'stuck' |
// 'contradiction' | 'budget' (work limit hit).
function propagate(puzzle, grid, budget, dirtyRows = null, dirtyCols = null) {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++budget.work > budget.limit) return 'budget';
      if (!solveLine(rowBuf, rows[y], rowOut)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++budget.work > budget.limit) return 'budget';
      if (!solveLine(colBuf, cols[x], colOut)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return 'solved';
}

function countUnknown(grid) {
  let n = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) n++;
  return n;
}

// ---------------------------------------------------------------- probing
// Try every unknown cell both ways (with propagation). A value that contradicts
// is ruled out; cells both trials agree on are set. Repeats passes while a pass
// settles at least `minSettled` cells. Returns the propagate-like status.
function probe(puzzle, grid, budget, minSettled = 20) {
  const { width: W, height: H } = puzzle;
  let st = propagate(puzzle, grid, budget);
  if (st !== 'stuck') return st;
  for (;;) {
    const before = countUnknown(grid);
    let moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const y = (cell / W) | 0;
      const x = cell % W;
      const gA = grid.slice();
      gA[cell] = FILLED;
      const drA = new Uint8Array(H);
      const dcA = new Uint8Array(W);
      drA[y] = 1;
      dcA[x] = 1;
      const stA = propagate(puzzle, gA, budget, drA, dcA);
      if (budget.work > budget.limit) return 'budget';
      if (stA === 'solved') {
        grid.set(gA);
        return 'solved';
      }
      const gB = grid.slice();
      gB[cell] = EMPTY;
      const drB = new Uint8Array(H);
      const dcB = new Uint8Array(W);
      drB[y] = 1;
      dcB[x] = 1;
      const stB = propagate(puzzle, gB, budget, drB, dcB);
      if (budget.work > budget.limit) return 'budget';
      if (stB === 'solved' && stA === 'contradiction') {
        grid.set(gB);
        return 'solved';
      }
      if (stA === 'contradiction' && stB === 'contradiction') return 'contradiction';
      if (stA === 'contradiction') {
        grid.set(gB);
        moved = true;
      } else if (stB === 'contradiction') {
        grid.set(gA);
        moved = true;
      } else {
        let changed = false;
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && gA[i] !== UNKNOWN && gA[i] === gB[i]) {
            grid[i] = gA[i];
            changed = true;
          }
        }
        if (changed) {
          const st2 = propagate(puzzle, grid, budget);
          if (st2 !== 'stuck') return st2;
          moved = true;
        }
      }
      if (budget.work > budget.limit) return 'budget';
    }
    const settled = before - countUnknown(grid);
    if (!moved || settled < minSettled) return 'stuck';
    const st3 = propagate(puzzle, grid, budget);
    if (st3 !== 'stuck') return st3;
  }
}

// ---------------------------------------------------------------- placements
// Enumerate the consistent placements of one line (each an Int8Array of FILLED/EMPTY
// over the whole line), up to `cap`. A placement must cover every known FILLED cell
// and put no block over a known EMPTY cell.
function enumPlacements(line, clue, cap) {
  const L = line.length;
  const k = clue.length;
  const out = [];
  const cur = new Int8Array(L).fill(EMPTY);
  const suffixMin = new Int32Array(k + 1);
  for (let j = k - 1; j >= 0; j--) suffixMin[j] = suffixMin[j + 1] + clue[j] + (j < k - 1 ? 1 : 0);
  const rec = (j, pos) => {
    if (out.length >= cap) return;
    if (j === k) {
      for (let i = pos; i < L; i++) if (line[i] === FILLED) return;
      out.push(cur.slice());
      return;
    }
    const len = clue[j];
    const last = L - suffixMin[j];
    for (let s = pos; s <= last; s++) {
      let ok = true;
      for (let i = pos; i < s; i++) {
        if (line[i] === FILLED) {
          ok = false;
          break;
        }
      }
      if (!ok) break; // a later start only covers more of the same FILLED cell
      for (let i = s; i < s + len; i++) {
        if (line[i] === EMPTY) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (j < k - 1 && (s + len >= L || line[s + len] === FILLED)) continue;
      for (let i = s; i < s + len; i++) cur[i] = FILLED;
      // After the last block there is no separator cell to skip: the final
      // check must cover the cell right after the block too.
      rec(j + 1, j === k - 1 ? s + len : s + len + 1);
      for (let i = s; i < s + len; i++) cur[i] = EMPTY;
      if (out.length >= cap) return;
    }
  };
  rec(0, 0);
  return out;
}

function countPlacements(line, clue, cap) {
  return enumPlacements(line, clue, cap).length;
}

// ---------------------------------------------------------------- line probing
// Try every placement of each line that has few of them (2..maxP): a placement
// that contradicts is ruled out; cells all surviving placements agree on are
// set. Stronger than cell probing where a line is nearly determined, and
// cheap because only near-determined lines are tried. Returns the
// propagate-like status.
function lineProbe(puzzle, grid, budget, maxP = 16) {
  const { width: W, height: H, rows, cols } = puzzle;
  const lineBuf = new Int8Array(Math.max(W, H));
  let st = propagate(puzzle, grid, budget);
  if (st !== 'stuck') return st;
  for (let progress = true; progress; ) {
    progress = false;
    const tryLine = (isRow, idx, clue) => {
      const n = isRow ? W : H;
      for (let i = 0; i < n; i++) {
        lineBuf[i] = isRow ? grid[idx * W + i] : grid[i * W + idx];
      }
      const placements = enumPlacements(lineBuf.slice(0, n), clue, maxP + 1);
      if (placements.length < 2 || placements.length > maxP) return st;
      const survivors = [];
      for (const p of placements) {
        const g = grid.slice();
        for (let i = 0; i < n; i++) {
          g[isRow ? idx * W + i : i * W + idx] = p[i];
        }
        const dr = new Uint8Array(H);
        const dc = new Uint8Array(W);
        if (isRow) dr[idx] = 1;
        else dc[idx] = 1;
        const st2 = propagate(puzzle, g, budget, dr, dc);
        if (budget.work > budget.limit) return 'budget';
        if (st2 === 'solved') {
          grid.set(g);
          return 'solved';
        }
        if (st2 !== 'contradiction') survivors.push(g);
      }
      if (survivors.length === 0) return 'contradiction';
      if (survivors.length === 1) {
        grid.set(survivors[0]);
        progress = true;
        return 'stuck';
      }
      let changed = false;
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] !== UNKNOWN) continue;
        const v = survivors[0][i];
        if (v === UNKNOWN) continue;
        let agree = true;
        for (let s = 1; s < survivors.length; s++) {
          if (survivors[s][i] !== v) {
            agree = false;
            break;
          }
        }
        if (agree) {
          grid[i] = v;
          changed = true;
        }
      }
      if (changed) progress = true;
      return 'stuck';
    };
    for (let y = 0; y < H; y++) {
      st = tryLine(true, y, rows[y]);
      if (st !== 'stuck') return st;
    }
    for (let x = 0; x < W; x++) {
      st = tryLine(false, x, cols[x]);
      if (st !== 'stuck') return st;
    }
    if (progress) {
      st = propagate(puzzle, grid, budget);
      if (st !== 'stuck') return st;
    }
  }
  return 'stuck';
}

// ---------------------------------------------------------------- search
// Pick a branching move: the row/column with the fewest placements (>1), among
// the lines with the fewest unknown cells. Falls back to a single-cell branch
// when every candidate line has too many placements.
function chooseBranch(puzzle, grid, budget) {
  const { width: W, height: H, rows, cols } = puzzle;
  const cands = [];
  const lineBuf = new Int8Array(Math.max(W, H));
  const scan = (isRow, idx, clue) => {
    const n = isRow ? W : H;
    let unknown = 0;
    for (let i = 0; i < n; i++) {
      const c = isRow ? grid[idx * W + i] : grid[i * W + idx];
      lineBuf[i] = c;
      if (c === UNKNOWN) unknown++;
    }
    if (unknown === 0) return;
    cands.push({ isRow, idx, unknown, line: lineBuf.slice(0, n), clue });
  };
  for (let y = 0; y < H; y++) scan(true, y, rows[y]);
  for (let x = 0; x < W; x++) scan(false, x, cols[x]);
  if (cands.length === 0) return null;
  cands.sort((a, b) => a.unknown - b.unknown);
  const COUNT_CAP = 256;
  let best = null;
  for (const c of cands.slice(0, 16)) {
    const n = countPlacements(c.line, c.clue, COUNT_CAP + 1);
    budget.work += 1;
    if (n === 0) return { kind: 'contradiction' };
    if (n === 1) continue;
    if (!best || n < best.count) best = { ...c, count: n };
    if (n <= 2) break;
  }
  if (best && best.count <= 128) {
    const placements = enumPlacements(best.line, best.clue, best.count);
    budget.work += placements.length;
    return { kind: 'line', isRow: best.isRow, idx: best.idx, placements };
  }
  const c = cands[0];
  for (let i = 0; i < c.line.length; i++) {
    if (c.line[i] === UNKNOWN) {
      const cell = c.isRow ? c.idx * W + i : i * W + c.idx;
      return { kind: 'cell', cell };
    }
  }
  return null;
}

// Depth-first search. Returns a solved grid, or null (no solution / budget out).
function dfs(puzzle, grid, budget) {
  if (budget.out) return null;
  const st = propagate(puzzle, grid, budget);
  if (st === 'solved') return grid;
  if (st === 'contradiction') return null;
  if (st === 'budget') {
    budget.out = true;
    return null;
  }
  const mv = chooseBranch(puzzle, grid, budget);
  if (!mv || mv.kind === 'contradiction') return null;
  const { width: W } = puzzle;
  if (mv.kind === 'line') {
    const n = mv.isRow ? W : puzzle.height;
    for (const p of mv.placements) {
      const g = grid.slice();
      for (let i = 0; i < n; i++) {
        g[mv.isRow ? mv.idx * W + i : i * W + mv.idx] = p[i];
      }
      const r = dfs(puzzle, g, budget);
      if (r) return r;
      if (budget.out) return null;
    }
    return null;
  }
  for (const v of [FILLED, EMPTY]) {
    const g = grid.slice();
    g[mv.cell] = v;
    const r = dfs(puzzle, g, budget);
    if (r) return r;
    if (budget.out) return null;
  }
  return null;
}

// Solve one puzzle: propagate, probe (medium boards only: probing a near-blank
// 60x70 board costs more than it settles), then DFS. Budgets are work counts,
// so two runs agree byte for byte.
function solvePuzzle(puzzle, workLimit) {
  const budget = { work: 0, limit: workLimit, out: false };
  const grid = new Int8Array(puzzle.width * puzzle.height);
  let st = propagate(puzzle, grid, budget);
  if (st === 'solved') return { grid, solved: true, work: budget.work };
  if (st !== 'stuck') return { grid, solved: false, work: budget.work };
  const cells = puzzle.width * puzzle.height;
  if (cells <= 2600) {
    st = probe(puzzle, grid, budget);
    if (st === 'solved') return { grid, solved: true, work: budget.work };
    if (st !== 'stuck') return { grid, solved: false, work: budget.work };
    // Line probing: try every placement of each nearly-determined line.
    st = lineProbe(puzzle, grid, budget);
    if (st === 'solved') return { grid, solved: true, work: budget.work };
    if (st !== 'stuck') return { grid, solved: false, work: budget.work };
  }
  const solved = dfs(puzzle, grid, budget);
  return { grid: solved ?? grid, solved: solved !== null, work: budget.work };
}

function gridText(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  const rows = [];
  for (let y = 0; y < H; y++) {
    let s = '';
    for (let x = 0; x < W; x++) s += grid[y * W + x] === FILLED ? '#' : '.';
    rows.push(s);
  }
  return rows.join('\n') + '\n';
}
