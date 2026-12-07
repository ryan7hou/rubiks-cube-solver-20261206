// Rubik's Cube solver — two-phase (Kociemba-style), written from scratch.
// Entry for make.fun "Build the best Rubik's Cube solver, 6 December 2026".
// Reads /input/<id>/cube.txt (54-letter facelet string, Kociemba order U,R,F,D,L,B)
// and writes /output/<id>/solution.txt (moves separated by spaces, half-turn metric).
// Node 22 runs this file as-is (erasable TypeScript syntax only; plain JS at heart).
// Deterministic: the search is bounded by node counts, never by the clock.

import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------- faces/moves
export const FACES = 'URFDLB';
export const MOVE_NAME = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
// The 10 moves allowed in phase 2 (U/D any power, half turns of R/L/F/B).
export const P2_MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
// Opposite face pairs, for the search's redundancy rule.
export const OPP = [3, 4, 5, 0, 1, 2];

// Corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR.
const N_CORNERS = 8;
const N_EDGES = 12;

// The six quarter-turn face moves, as cubie transforms. Applying a transform t
// to a cube state s gives, at each position `to`, the cubie that t moves there:
//   newCp[to] = s.cp[t.cp[to]], newCo[to] = (s.co[t.cp[to]] + t.co[to]) % 3
//   newEp[to] = s.ep[t.ep[to]], newEo[to] = (s.eo[t.ep[to]] + t.eo[to]) % 2
// (Clockwise as seen looking at the face; the centres never move.)
type Transform = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
export const BASIC: Transform[] = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

export const IDENTITY: Transform = {
  cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

// Compose two transforms: apply a, then b. (b after a.)
export function compose(a: Transform, b: Transform): Transform {
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    cp[to] = a.cp[b.cp[to]];
    co[to] = (a.co[b.cp[to]] + b.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    ep[to] = a.ep[b.ep[to]];
    eo[to] = (a.eo[b.ep[to]] + b.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

// The 18 moves: move m = face (m/3) turned (m%3 + 1) quarter turns.
export const MOVES: Transform[] = [];
for (let f = 0; f < 6; f++) {
  let t: Transform = IDENTITY;
  for (let p = 0; p < 3; p++) {
    t = compose(t, BASIC[f]);
    MOVES.push(t);
  }
}

// ---------------------------------------------------------------- cube state
type CubeState = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

export function solvedState(): CubeState {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

export function cloneState(s: CubeState): CubeState {
  return { cp: s.cp.slice(), co: s.co.slice(), ep: s.ep.slice(), eo: s.eo.slice() };
}

// Apply move m to the state in place.
export function applyMove(s: CubeState, m: number): void {
  const t = MOVES[m];
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    cp[to] = s.cp[t.cp[to]];
    co[to] = (s.co[t.cp[to]] + t.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    ep[to] = s.ep[t.ep[to]];
    eo[to] = (s.eo[t.ep[to]] + t.eo[to]) % 2;
  }
  s.cp = cp; s.co = co; s.ep = ep; s.eo = eo;
}

export function applyMoves(s: CubeState, moves: number[]): void {
  for (const m of moves) applyMove(s, m);
}

export function isSolved(s: CubeState): boolean {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

// Facelet positions of each corner (U/D facelet first) and each edge (primary
// facelet first: U/D for U/D edges, F/B for E-slice edges), in Kociemba order.
const faceIdx = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [faceIdx('U', 9), faceIdx('R', 1), faceIdx('F', 3)],
  [faceIdx('U', 7), faceIdx('F', 1), faceIdx('L', 3)],
  [faceIdx('U', 1), faceIdx('L', 1), faceIdx('B', 3)],
  [faceIdx('U', 3), faceIdx('B', 1), faceIdx('R', 3)],
  [faceIdx('D', 3), faceIdx('F', 9), faceIdx('R', 7)],
  [faceIdx('D', 1), faceIdx('L', 9), faceIdx('F', 7)],
  [faceIdx('D', 7), faceIdx('B', 9), faceIdx('L', 7)],
  [faceIdx('D', 9), faceIdx('R', 9), faceIdx('B', 7)],
];
const EDGE_FACELET = [
  [faceIdx('U', 6), faceIdx('R', 2)], [faceIdx('U', 8), faceIdx('F', 2)],
  [faceIdx('U', 4), faceIdx('L', 2)], [faceIdx('U', 2), faceIdx('B', 2)],
  [faceIdx('D', 6), faceIdx('R', 8)], [faceIdx('D', 2), faceIdx('F', 8)],
  [faceIdx('D', 4), faceIdx('L', 8)], [faceIdx('D', 8), faceIdx('B', 8)],
  [faceIdx('F', 6), faceIdx('R', 4)], [faceIdx('F', 4), faceIdx('L', 6)],
  [faceIdx('B', 6), faceIdx('L', 4)], [faceIdx('B', 4), faceIdx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Parse a 54-letter facelet string into a cubie state, or null if invalid.
export function fromFacelets(s: string): CubeState | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedState();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// The facelet string of a cubie state (for testing; the reverse of fromFacelets).
export function toFacelets(s: CubeState): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + s.co[i]) % 3]] = CORNER_COLOR[s.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + s.eo[i]) % 2]] = EDGE_COLOR[s.ep[i]][n];
    }
  }
  return out.join('');
}

// ---------------------------------------------------------------- coordinates
// Kociemba coordinates. twist: corner orientations (2187). flip: edge
// orientations (2048). slice: positions of the 4 E-slice edges (495).
// cp: corner permutation (40320). epUD: permutation of the 8 U/D edges (40320).
// slice2: permutation of the 4 E-slice edges within the E-slice (24).
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

// --- twist (corner orientation, base 3 over the first 7 corners)
export function encodeTwist(co: number[]): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
export function decodeTwist(t: number): number[] {
  const co = new Array<number>(8);
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = t % 3;
    sum += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

// --- flip (edge orientation, base 2 over the first 11 edges)
export function encodeFlip(eo: number[]): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
export function decodeFlip(f: number): number[] {
  const eo = new Array<number>(12);
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = f % 2;
    sum += eo[i];
    f = (f / 2) | 0;
  }
  eo[11] = sum % 2;
  return eo;
}

// --- slice (positions of the 4 E-slice edges, combination index).
// The solved cube has its E-edges at positions 8,9,10,11; the raw combinadic
// rank of that set is 494, so the index is flipped (494 - rank) to make the
// solved state 0, as the pruning tables and the G1 test expect.
export function encodeSlice(ep: number[]): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return 494 - (choose(pos[0], 1) + choose(pos[1], 2) + choose(pos[2], 3) + choose(pos[3], 4));
}
export function decodeSlice(s: number): number[] {
  const pos: number[] = [];
  let rem = 494 - s;
  for (let k = 4; k >= 1; k--) {
    let q = k - 1;
    while (choose(q + 1, k) <= rem) q++;
    pos.unshift(q);
    rem -= choose(q, k);
  }
  const ep = new Array<number>(12);
  const eEdges = [8, 9, 10, 11];
  const uEdges = [0, 1, 2, 3, 4, 5, 6, 7];
  let ei = 0;
  let ui = 0;
  for (let i = 0; i < 12; i++) {
    if (pos.includes(i)) ep[i] = eEdges[ei++];
    else ep[i] = uEdges[ui++];
  }
  return ep;
}

// --- corner permutation (Lehmer code)
export function encodeCP(cp: number[]): number {
  let idx = 0;
  for (let i = 0; i < 7; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (cp[j] < cp[i]) smaller++;
    idx += smaller * FACT[7 - i];
  }
  return idx;
}
export function decodeCP(idx: number): number[] {
  const cp = new Array<number>(8);
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const d = (idx / f) | 0;
    idx -= d * f;
    cp[i] = avail.splice(d, 1)[0];
  }
  return cp;
}

// --- U/D edge permutation (permutation of edges 0..7 among positions 0..7)
export function encodeEP(ep: number[]): number {
  let idx = 0;
  for (let i = 0; i < 7; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (ep[j] < ep[i]) smaller++;
    idx += smaller * FACT[7 - i];
  }
  return idx;
}
export function decodeEP(idx: number): number[] {
  const ep = new Array<number>(12);
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i];
    const d = (idx / f) | 0;
    idx -= d * f;
    ep[i] = avail.splice(d, 1)[0];
  }
  ep[8] = 8; ep[9] = 9; ep[10] = 10; ep[11] = 11;
  return ep;
}

// --- E-slice edge permutation within the E-slice (permutation of 8..11 at 8..11)
export function encodeSlice2(ep: number[]): number {
  let idx = 0;
  for (let i = 0; i < 3; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 4; j++) if (ep[8 + j] < ep[8 + i]) smaller++;
    idx += smaller * FACT[3 - i];
  }
  return idx;
}
export function decodeSlice2(idx: number): number[] {
  const ep = new Array<number>(12);
  for (let i = 0; i < 8; i++) ep[i] = i;
  const avail = [8, 9, 10, 11];
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const d = (idx / f) | 0;
    idx -= d * f;
    ep[8 + i] = avail.splice(d, 1)[0];
  }
  return ep;
}

// --- move tables (built once at startup)
// A move table maps (coordinate, move) -> new coordinate, flat over moves.
export function buildMoveTable(
  size: number,
  moves: number[],
  decode: (c: number) => CubeState,
  encode: (s: CubeState) => number,
): Uint16Array {
  const table = new Uint16Array(size * moves.length);
  for (let c = 0; c < size; c++) {
    const s = decode(c);
    for (let mi = 0; mi < moves.length; mi++) {
      const t = cloneState(s);
      applyMove(t, moves[mi]);
      table[c * moves.length + mi] = encode(t);
    }
  }
  return table;
}

export const ALL_MOVES = [...Array(18).keys()];
const idState = (): CubeState => solvedState();

export let twistMove: Uint16Array;
export let flipMove: Uint16Array;
export let sliceMove: Uint16Array;
export let cpMove: Uint16Array;
export let epMove: Uint16Array;
export let slice2Move: Uint16Array;

export function buildAllMoveTables(): void {
  twistMove = buildMoveTable(2187, ALL_MOVES,
    (c) => { const s = idState(); s.co = decodeTwist(c); return s; },
    (s) => encodeTwist(s.co));
  flipMove = buildMoveTable(2048, ALL_MOVES,
    (c) => { const s = idState(); s.eo = decodeFlip(c); return s; },
    (s) => encodeFlip(s.eo));
  sliceMove = buildMoveTable(495, ALL_MOVES,
    (c) => { const s = idState(); s.ep = decodeSlice(c); return s; },
    (s) => encodeSlice(s.ep));
  cpMove = buildMoveTable(40320, P2_MOVES,
    (c) => { const s = idState(); s.cp = decodeCP(c); return s; },
    (s) => encodeCP(s.cp));
  epMove = buildMoveTable(40320, P2_MOVES,
    (c) => { const s = idState(); s.ep = decodeEP(c); return s; },
    (s) => encodeEP(s.ep));
  slice2Move = buildMoveTable(24, P2_MOVES,
    (c) => { const s = idState(); s.ep = decodeSlice2(c); return s; },
    (s) => encodeSlice2(s.ep));
}

// ---------------------------------------------------------------- pruning
// Breadth-first depths over a pair of coordinates, 255 = unreached.
export function buildPruning(
  moveA: Uint16Array, sizeA: number,
  moveB: Uint16Array, sizeB: number,
  moves: number[],
): Uint8Array {
  const total = sizeA * sizeB;
  const table = new Uint8Array(total).fill(255);
  const queue = new Int32Array(total);
  table[0] = 0;
  queue[0] = 0;
  let head = 0;
  let tail = 1;
  const nMoves = moves.length;
  while (head < tail) {
    const cur = queue[head++];
    const d = table[cur];
    const a = (cur / sizeB) | 0;
    const b = cur - a * sizeB;
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let mi = 0; mi < nMoves; mi++) {
      const idx = moveA[baseA + mi] * sizeB + moveB[baseB + mi];
      if (table[idx] === 255) {
        table[idx] = d + 1;
        queue[tail++] = idx;
      }
    }
  }
  return table;
}

export let p1TwistSlice: Uint8Array;
export let p1FlipSlice: Uint8Array;
export let p2CpSlice: Uint8Array;
export let p2EpSlice: Uint8Array;

export function buildAllPruning(): void {
  p1TwistSlice = buildPruning(twistMove, 2187, sliceMove, 495, ALL_MOVES);
  p1FlipSlice = buildPruning(flipMove, 2048, sliceMove, 495, ALL_MOVES);
  p2CpSlice = buildPruning(cpMove, 40320, slice2Move, 24, P2_MOVES);
  p2EpSlice = buildPruning(epMove, 40320, slice2Move, 24, P2_MOVES);
}

// ---------------------------------------------------------------- search
// Deterministic node budget: the search stops expanding when it is spent, so
// two runs on the same set write the same bytes. No clock is ever read.
const BudgetExhausted = Symbol('BudgetExhausted');
let nodes = 0;
let NODE_BUDGET = 5000000;
const MAX_P1 = 500;

export function p1Bound(twist: number, flip: number, slice: number): number {
  const a = p1TwistSlice[twist * 495 + slice];
  const b = p1FlipSlice[flip * 495 + slice];
  return a > b ? a : b;
}
export function p2Bound(cp: number, ep: number, s2: number): number {
  const a = p2CpSlice[cp * 24 + s2];
  const b = p2EpSlice[ep * 24 + s2];
  return a > b ? a : b;
}

// Enumerate phase-1 solutions of exactly maxDepth moves (up to MAX_P1 of them).
// prevFace/prevPrevFace are the faces of the last two moves already played
// (or -1); the same-face and opposite-face redundancy rules apply.
export function dfsP1(
  twist: number, flip: number, slice: number,
  depth: number, maxDepth: number,
  path: number[], prevFace: number, prevPrevFace: number,
  sols: number[][],
): void {
  if (++nodes > NODE_BUDGET) throw BudgetExhausted;
  if (sols.length >= MAX_P1) return;
  if (depth === maxDepth) {
    if (twist === 0 && flip === 0 && slice === 0) sols.push(path.slice());
    return;
  }
  const rem = maxDepth - depth;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevPrevFace >= 0 && OPP[prevFace] === prevPrevFace && f === prevPrevFace) continue;
    const t2 = twistMove[twist * 18 + m];
    const f2 = flipMove[flip * 18 + m];
    const s2 = sliceMove[slice * 18 + m];
    if (p1Bound(t2, f2, s2) > rem - 1) continue;
    path.push(m);
    dfsP1(t2, f2, s2, depth + 1, maxDepth, path, f, prevFace, sols);
    path.pop();
    if (sols.length >= MAX_P1 || nodes > NODE_BUDGET) return;
  }
}

// Phase-2 depth-first search for a solution of exactly maxDepth moves.
// Returns true and leaves the moves in path when one is found.
export function dfsP2(
  cp: number, ep: number, s2: number,
  depth: number, maxDepth: number,
  path: number[], prevFace: number, prevPrevFace: number,
): boolean {
  if (++nodes > NODE_BUDGET) throw BudgetExhausted;
  if (depth === maxDepth) return cp === 0 && ep === 0 && s2 === 0;
  const rem = maxDepth - depth;
  for (let mi = 0; mi < 10; mi++) {
    const m = P2_MOVES[mi];
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevPrevFace >= 0 && OPP[prevFace] === prevPrevFace && f === prevPrevFace) continue;
    const c2 = cpMove[cp * 10 + mi];
    const e2 = epMove[ep * 10 + mi];
    const s22 = slice2Move[s2 * 10 + mi];
    if (p2Bound(c2, e2, s22) > rem - 1) continue;
    path.push(m);
    if (dfsP2(c2, e2, s22, depth + 1, maxDepth, path, f, prevFace)) return true;
    path.pop();
    if (nodes > NODE_BUDGET) return false;
  }
  return false;
}

// Shortest phase-2 solution up to cap moves, or null. prevFace/prevPrevFace
// are the last two faces of the phase-1 moves, so the boundary stays minimal.
export function solveP2(
  cp: number, ep: number, s2: number,
  cap: number, prevFace: number, prevPrevFace: number,
): number[] | null {
  const lb = p2Bound(cp, ep, s2);
  for (let d = lb; d <= cap; d++) {
    const path: number[] = [];
    if (dfsP2(cp, ep, s2, 0, d, path, prevFace, prevPrevFace)) return path;
  }
  return null;
}

// Solve one cube: find the shortest phase-1 depth that has solutions, then
// try that depth and the two above it, enumerating phase-1 solutions (most
// promising first, by phase-2 lower bound) and keeping the shortest total.
// Returns the move list, or null when the budget runs out before any solution
// (the caller then falls back to a first-solution search).
export function solveCube(state: CubeState): number[] | null {
  const twist = encodeTwist(state.co);
  const flip = encodeFlip(state.eo);
  const slice = encodeSlice(state.ep);
  const lb1 = p1Bound(twist, flip, slice);
  let best: number[] | null = null;
  let bestLen = Infinity;
  let d1min = -1;
  nodes = 0;
  try {
    for (let d1 = lb1; d1 <= lb1 + 8 && nodes < NODE_BUDGET; d1++) {
      const sols: number[][] = [];
      dfsP1(twist, flip, slice, 0, d1, [], -1, -1, sols);
      if (sols.length === 0) continue;
      if (d1min < 0) d1min = d1;
      // Rank the phase-1 solutions by their phase-2 lower bound, cheapest first.
      const scored = sols.map((p1) => {
        const s2 = cloneState(state);
        applyMoves(s2, p1);
        const cp = encodeCP(s2.cp);
        const ep = encodeEP(s2.ep);
        const sl2 = encodeSlice2(s2.ep);
        return { p1, cp, ep, sl2, lb2: p2Bound(cp, ep, sl2) };
      });
      scored.sort((a, b) => a.lb2 - b.lb2);
      for (const s of scored) {
        if (nodes >= NODE_BUDGET) break;
        if (d1 + s.lb2 >= bestLen) continue;
        const cap = best === null ? 18 : Math.min(bestLen - d1 - 1, 16);
        if (cap < s.lb2) continue;
        const prevFace = s.p1.length > 0 ? ((s.p1[s.p1.length - 1] / 3) | 0) : -1;
        const prevPrevFace = s.p1.length > 1 ? ((s.p1[s.p1.length - 2] / 3) | 0) : -1;
        const p2 = solveP2(s.cp, s.ep, s.sl2, cap, prevFace, prevPrevFace);
        if (p2 !== null) {
          bestLen = d1 + p2.length;
          best = [...s.p1, ...p2];
        }
      }
      // Two depths past the shallowest phase 1 is enough: a deeper phase 1
      // costs a move and rarely shortens phase 2 by two. Also, a deeper
      // phase 1 cannot beat this once the best is at most d1 + 1.
      if (d1 >= d1min + 3) break;
      if (best !== null && bestLen <= d1 + 1) break;
    }
  } catch (e) {
    if (e !== BudgetExhausted) throw e;
  }
  return best;
}

// Fallback: first phase-1 solution at minimal depth, first phase-2 solution.
// (The baseline's approach; always finds an answer quickly.)
export function solveCubeFirst(state: CubeState): number[] | null {
  const twist = encodeTwist(state.co);
  const flip = encodeFlip(state.eo);
  const slice = encodeSlice(state.ep);
  const lb1 = p1Bound(twist, flip, slice);
  nodes = 0;
  try {
    for (let d1 = lb1; d1 <= lb1 + 3; d1++) {
      const sols: number[][] = [];
      dfsP1(twist, flip, slice, 0, d1, [], -1, -1, sols);
      if (sols.length === 0) continue;
      const p1 = sols[0];
      const s2 = cloneState(state);
      applyMoves(s2, p1);
      const cp = encodeCP(s2.cp);
      const ep = encodeEP(s2.ep);
      const sl2 = encodeSlice2(s2.ep);
      const prevFace = p1.length > 0 ? ((p1[p1.length - 1] / 3) | 0) : -1;
      const prevPrevFace = p1.length > 1 ? ((p1[p1.length - 2] / 3) | 0) : -1;
      const p2 = solveP2(cp, ep, sl2, 18, prevFace, prevPrevFace);
      if (p2 !== null) return [...p1, ...p2];
    }
  } catch (e) {
    if (e !== BudgetExhausted) throw e;
  }
  return null;
}

// ---------------------------------------------------------------- entry point
function main(): void {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  buildAllMoveTables();
  buildAllPruning();
  for (const id of readdirSync(I).sort()) {
    const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    let moves: number[] | null = null;
    if (cube !== null) {
      moves = solveCube(cube);
      if (moves === null) moves = solveCubeFirst(cube);
    }
    const outId = join(O, id);
    mkdirSync(outId, { recursive: true });
    // The grader reads the output as another user, so the directory and
    // the solution must be readable by anyone regardless of umask.
    chmodSync(outId, 0o755);
    const solPath = join(outId, 'solution.txt');
    writeFileSync(solPath, (moves ?? []).map(MOVE_NAME).join(' ') + '\n');
    chmodSync(solPath, 0o644);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
