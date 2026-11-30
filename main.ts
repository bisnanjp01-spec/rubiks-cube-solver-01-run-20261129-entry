// Rubik's Cube two-phase solver, written fresh from the competition spec.
// Cube model: cubie representation. Facelet order U,R,F,D,L,B (Kociemba),
// 18 face turns, half-turn metric. Input: 54-letter facelet string.
// Output: move string (tokens separated by spaces) that solves the cube.
//
// Method: Kociemba two-phase search. Phase 1 reaches the subgroup G1
// (all corners/edges oriented, middle-slice edges in the middle slice)
// using pruning tables over (slice, twist) and (slice, flip). Phase 2
// solves inside G1 using pruning tables over (corner perm, slice perm)
// and (edge perm, slice perm). Search is budgeted by node count only,
// never by wall clock, so two runs produce identical bytes.

const FACES = 'URFDLB';
const MOVE_NAME = [];
for (let f = 0; f < 6; f++) for (let p = 0; p < 3; p++) MOVE_NAME.push(FACES[f] + ['', '2', "'"][p]);
// G1 moves (phase 2): U,D any power; R,L,F,B half turns only.
const G1_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// Corner slots: URF UFL ULB UBR DFR DLF DBL DRB (0..7).
// Edge slots:   UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// The six face turns as cubie permutations + orientation deltas.
// A turn maps slot i <- old slot cp[i], orientation += co[i].
const FACE_TURN = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// Facelet tables (Kociemba net): facelet index = 9*face + (n-1).
const fidx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)], [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)], [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)], [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)], [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET = [
  [fidx('U', 6), fidx('R', 2)], [fidx('U', 8), fidx('F', 2)], [fidx('U', 4), fidx('L', 2)], [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)], [fidx('D', 2), fidx('F', 8)], [fidx('D', 4), fidx('L', 8)], [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)], [fidx('F', 4), fidx('L', 6)], [fidx('B', 6), fidx('L', 4)], [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// --- cubie cube helpers -------------------------------------------------
// A cube is {cp[8], co[8], ep[12], eo[12]}. Solved: cp[i]=i, co=0, ep[i]=i, eo=0.
function solvedCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

// Apply one face turn (face 0..5) `times` times to cube c, in place.
function applyFace(c, face, times) {
  const t = FACE_TURN[face];
  for (let k = 0; k < times; k++) {
    const ncp = new Array(8); const nco = new Array(8);
    const nep = new Array(12); const neo = new Array(12);
    for (let i = 0; i < 8; i++) { ncp[i] = c.cp[t.cp[i]]; nco[i] = (c.co[t.cp[i]] + t.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { nep[i] = c.ep[t.ep[i]]; neo[i] = (c.eo[t.ep[i]] + t.eo[i]) % 2; }
    c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
  }
}

// Apply move number m (face*3+power: 0 quarter, 1 half, 2 counter-quarter).
function applyMove(c, m) {
  applyFace(c, (m / 3) | 0, (m % 3) + 1);
}

// Parse a 54-letter facelet string into cubie form, or null if invalid.
function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

// --- coordinates --------------------------------------------------------
// twist: corner orientation as base-3 number over corners 0..6 (0..2186).
function twistOf(co) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
// flip: edge orientation as base-2 number over edges 0..10 (0..2047).
function flipOf(eo) {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + eo[i];
  return f;
}
// Binomial coefficients C(n,k), n<=12.
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  CNK[n][0] = 1;
  for (let k = 1; k <= n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}
const choose = (n, k) => (n < 0 || k < 0 || k > n) ? 0 : CNK[n][k];
// slice: combination index (0..494) of the positions of the 4 middle edges
// (FR,FL,BL,BR = edge ids 8..11) among the 12 edge slots. The solved
// cube (middle edges in slots 8,9,10,11) is index 0.
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return 494 - (choose(pos[0], 1) + choose(pos[1], 2) + choose(pos[2], 3) + choose(pos[3], 4));
}
// Lehmer code (factorial number system) index of a permutation of 0..n-1.
function permIndex(p) {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    idx = idx * (n - i) + smaller;
  }
  return idx;
}
// Inverse: permutation of 0..n-1 from its Lehmer index.
function permFromIndex(idx, n) {
  const elems = [];
  for (let i = 0; i < n; i++) elems.push(i);
  const p = new Array(n);
  let rest = idx;
  for (let i = 0; i < n; i++) {
    const f = fact(n - 1 - i);
    const q = (rest / f) | 0;
    rest -= q * f;
    p[i] = elems.splice(q, 1)[0];
  }
  return p;
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const fact = (n) => FACT[n];
// corner perm index (0..40319) over cp.
const cornerPermOf = (cp) => permIndex(cp);
// UD-edge perm index (0..40319) over the 8 edges in slots 0..7.
function edgePermOf(ep) {
  const p = new Array(8);
  for (let i = 0; i < 8; i++) p[i] = ep[i];
  return permIndex(p);
}
// slice perm index (0..23) over the 4 middle edges in slots 8..11.
function slicePermOf(ep) {
  const p = new Array(4);
  for (let i = 0; i < 4; i++) p[i] = ep[8 + i] - 8;
  return permIndex(p);
}

// --- move tables (generated at runtime from the cube model) ---------------
// TW[twist*18+m], FL[flip*18+m], SL[slice*18+m],
// CPM[cornerPerm*18+m], EPM[edgePerm*18+m], SPM[slicePerm*18+m].
let TW, FL, SL, CPM, EPM, SPM;
// Pruning tables: TS[slice*2187+twist], FS[slice*2048+flip],
// CS[cornerPerm*24+slicePerm], ES[edgePerm*24+slicePerm].
let TS, FS, CS, ES;

function buildMoveTables() {
  TW = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const c = solvedCube();
    let rem = t;
    let sum = 0;
    for (let i = 0; i < 7; i++) { c.co[i] = rem % 3; sum += c.co[i]; rem = (rem / 3) | 0; }
    c.co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const d = solvedCube();
      d.cp = c.cp.slice(); d.co = c.co.slice(); d.ep = c.ep.slice(); d.eo = c.eo.slice();
      applyMove(d, m);
      TW[t * 18 + m] = twistOf(d.co);
    }
  }
  FL = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const c = solvedCube();
    let sum = 0;
    for (let i = 0; i < 11; i++) { c.eo[i] = (f >> i) & 1; sum += c.eo[i]; }
    c.eo[11] = sum % 2;
    for (let m = 0; m < 18; m++) {
      const d = solvedCube();
      d.cp = c.cp.slice(); d.co = c.co.slice(); d.ep = c.ep.slice(); d.eo = c.eo.slice();
      applyMove(d, m);
      FL[f * 18 + m] = flipOf(d.eo);
    }
  }
  SL = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    // Unrank the combination: positions q0<q1<q2<q3 of the middle edges.
    let rem = 494 - s;
    const q = [0, 0, 0, 0];
    for (let j = 3; j >= 0; j--) {
      let qq = j;
      while (choose(qq + 1, j + 1) <= rem) qq++;
      q[j] = qq;
      rem -= choose(qq, j + 1);
    }
    const c = solvedCube();
    let mid = 0, ud = 0;
    for (let i = 0; i < 12; i++) {
      if (mid < 4 && q[mid] === i) { c.ep[i] = 8 + mid; mid++; }
      else { c.ep[i] = ud; ud++; }
    }
    for (let m = 0; m < 18; m++) {
      const d = solvedCube();
      d.cp = c.cp.slice(); d.co = c.co.slice(); d.ep = c.ep.slice(); d.eo = c.eo.slice();
      applyMove(d, m);
      SL[s * 18 + m] = sliceOf(d.ep);
    }
  }
  CPM = new Uint16Array(40320 * 18);
  for (let p = 0; p < 40320; p++) {
    const c = solvedCube();
    c.cp = permFromIndex(p, 8);
    for (let m = 0; m < 18; m++) {
      const d = solvedCube();
      d.cp = c.cp.slice(); d.co = c.co.slice(); d.ep = c.ep.slice(); d.eo = c.eo.slice();
      applyMove(d, m);
      CPM[p * 18 + m] = cornerPermOf(d.cp);
    }
  }
  EPM = new Uint16Array(40320 * 18);
  for (let p = 0; p < 40320; p++) {
    const c = solvedCube();
    const perm = permFromIndex(p, 8);
    for (let i = 0; i < 8; i++) c.ep[i] = perm[i];
    for (let m = 0; m < 18; m++) {
      const d = solvedCube();
      d.cp = c.cp.slice(); d.co = c.co.slice(); d.ep = c.ep.slice(); d.eo = c.eo.slice();
      applyMove(d, m);
      EPM[p * 18 + m] = edgePermOf(d.ep);
    }
  }
  SPM = new Uint8Array(24 * 18);
  for (let p = 0; p < 24; p++) {
    const c = solvedCube();
    const perm = permFromIndex(p, 4);
    for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + perm[i];
    for (let m = 0; m < 18; m++) {
      const d = solvedCube();
      d.cp = c.cp.slice(); d.co = c.co.slice(); d.ep = c.ep.slice(); d.eo = c.eo.slice();
      applyMove(d, m);
      SPM[p * 18 + m] = slicePermOf(d.ep);
    }
  }
}

// Breadth-first distances over a pair of coordinates (a,b): index a*nB+b.
// moveA/moveB are the per-coordinate move tables, moves the allowed moves.
function bfsPair(nA, moveA, nB, moveB, moves) {
  const size = nA * nB;
  const dist = new Uint8Array(size).fill(255);
  dist[0] = 0;
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const a = (s / nB) | 0;
    const b = s - a * nB;
    const d = dist[s];
    const baseA = a * 18;
    const baseB = b * 18;
    for (let k = 0; k < moves.length; k++) {
      const m = moves[k];
      const ns = moveA[baseA + m] * nB + moveB[baseB + m];
      if (dist[ns] === 255) { dist[ns] = d + 1; queue[tail++] = ns; }
    }
  }
  return dist;
}

const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

function buildPruningTables() {
  TS = bfsPair(495, SL, 2187, TW, ALL_MOVES);
  FS = bfsPair(495, SL, 2048, FL, ALL_MOVES);
  CS = bfsPair(40320, CPM, 24, SPM, G1_MOVES);
  ES = bfsPair(40320, EPM, 24, SPM, G1_MOVES);
}

// --- search state (fixed node budgets: deterministic, no clock) -----------
const state = { nodes: 0, cap: 0, abort: false };

// Phase 2: iterative-deepening DFS inside G1, returning the SHORTEST move
// list of length <= limit for this G1 state, or null.
function phase2Search(cp, ep, sp, limit) {
  const h0 = Math.max(CS[cp * 24 + sp], ES[ep * 24 + sp]);
  const seq = new Array(limit);
  for (let depth = h0; depth <= limit; depth++) {
    const r = dfs2(cp, ep, sp, 0, depth, -1, seq);
    if (r === 1) return seq.slice(0, depth);
    if (r === -1) return null; // node budget exhausted
  }
  return null;
}

function dfs2(cp, ep, sp, depth, maxDepth, prevFace, seq) {
  if (state.abort) return -1;
  if (++state.nodes > state.cap) { state.abort = true; return -1; }
  if (cp === 0 && ep === 0 && sp === 0) return 1;
  const h = Math.max(CS[cp * 24 + sp], ES[ep * 24 + sp]);
  if (depth + h > maxDepth) return 0;
  if (depth === maxDepth) return 0;
  for (let k = 0; k < G1_MOVES.length; k++) {
    const m = G1_MOVES[k];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    // Opposite faces commute: keep only the increasing face order, so each
    // state is reached once (R L and L R are the same cube state).
    if (((prevFace + 3) % 6) === face && prevFace > face) continue;
    seq[depth] = m;
    const r = dfs2(CPM[cp * 18 + m], EPM[ep * 18 + m], SPM[sp * 18 + m], depth + 1, maxDepth, face, seq);
    if (r !== 0) return r;
  }
  return 0;
}

// Phase 1: DFS to maxDepth, calling onLeaf(depth) for every G1 state found
// (a G1 state ends its branch: longer phase-1 prefixes are covered by the
// deeper maxDepth iterations). onLeaf returns false to stop the
// enumeration. Returns -1 aborted, -2 stopped by onLeaf, 0 exhausted.
function dfs1(tw, fl, sl, depth, maxDepth, prevFace, seq, onLeaf) {
  if (state.abort) return -1;
  if (++state.nodes > state.cap) { state.abort = true; return -1; }
  if (tw === 0 && fl === 0 && sl === 0) {
    if (!onLeaf(depth)) return -2;
    return 0;
  }
  const h = Math.max(TS[sl * 2187 + tw], FS[sl * 2048 + fl]);
  if (depth + h > maxDepth) return 0;
  if (depth === maxDepth) return 0;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (((prevFace + 3) % 6) === face && prevFace > face) continue;
    seq[depth] = m;
    const r = dfs1(TW[tw * 18 + m], FL[fl * 18 + m], SL[sl * 18 + m], depth + 1, maxDepth, face, seq, onLeaf);
    if (r !== 0) return r;
  }
  return 0;
}

// --- per-cube driver ------------------------------------------------------
// Budgets (node counts, fixed for determinism). Phase-1 depths run from the
// lower bound upward; at each depth the first LEAF_CAP G1 states are tried
// with an optimal phase-2 search, keeping the shortest total found.
// The per-cube node cap also bounds the worst-case wall time: even if every
// cube exhausted its cap, the set stays inside the 60 s budget.
const NODE_BUDGET_PER_CUBE = 30000000;
const LEAF_CAP_PER_DEPTH = 15000;
const PHASE1_MAX_DEPTH = 12;

function solveCube(facelets) {
  const cube = cubeFromFacelets(facelets.trim());
  if (!cube) return null;
  const tw0 = twistOf(cube.co);
  const fl0 = flipOf(cube.eo);
  const sl0 = sliceOf(cube.ep);
  const h1 = Math.max(TS[sl0 * 2187 + tw0], FS[sl0 * 2048 + fl0]);
  let bestSeq = null;
  let bestLen = Infinity;
  state.nodes = 0;
  state.abort = false;
  state.cap = NODE_BUDGET_PER_CUBE;
  const seq1 = new Array(PHASE1_MAX_DEPTH);
  for (let d1 = h1; d1 <= PHASE1_MAX_DEPTH; d1++) {
    if (state.abort) break;
    if (d1 >= bestLen) break;
    let leaves = 0;
    const onLeaf = (depth) => {
      leaves++;
      if (leaves > LEAF_CAP_PER_DEPTH) return false;
      // Replay the phase-1 prefix to get phase-2 coordinates.
      const c = { cp: cube.cp.slice(), co: cube.co.slice(), ep: cube.ep.slice(), eo: cube.eo.slice() };
      for (let i = 0; i < depth; i++) applyMove(c, seq1[i]);
      const limit = bestSeq ? bestLen - 1 - depth : 12;
      if (limit < 0) return true;
      const seq2 = phase2Search(cornerPermOf(c.cp), edgePermOf(c.ep), slicePermOf(c.ep), limit);
      if (seq2) {
        const total = depth + seq2.length;
        if (total < bestLen) {
          bestLen = total;
          bestSeq = seq1.slice(0, depth).concat(seq2);
        }
      }
      return !state.abort;
    };
    dfs1(tw0, fl0, sl0, 0, d1, -1, seq1, onLeaf);
    if (state.abort) break;
  }
  return bestSeq;
}

// --- entry point ----------------------------------------------------------
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

function main() {
  const args = process.argv.slice(2);
  // Input/output locations: explicit flags first, then the locations the
  // local process driver supplies, then the container mounts /input and
  // /output the grader uses. Same input still gives the same bytes.
  let inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
  let outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--input' && args[i + 1]) inputDir = args[++i];
    if (args[i] === '--output' && args[i + 1]) outputDir = args[++i];
  }
  buildMoveTables();
  buildPruningTables();
  for (let n = 1; n <= 10; n++) {
    const id = 'i' + String(n).padStart(3, '0');
    const facelets = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8');
    const seq = solveCube(facelets);
    const text = seq ? seq.map((m) => MOVE_NAME[m]).join(' ') : '';
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), text);
  }
}

main();
