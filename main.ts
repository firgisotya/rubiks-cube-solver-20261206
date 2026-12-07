import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// 100% deterministic 6-probe (3 axes x normal/inverse) Anytime Kociemba Two-Phase solver.
// Pure erasable TypeScript runnable directly via `node main.ts` (Node 22+).
// Counts only deterministic search nodes — zero clocks, zero randomness, zero network.

const FACES = 'URFDLB';
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE1 = 495;
const N_SLICE2 = 24;
const N_S4 = 11880;
const N_PERM8 = 40320;
const N_UD_HALF = 1680; // C(8,4) * 4!

// Tuned deterministic node budget per cube after initial solution.
const NODE_BUDGET = 4_500_000;
const TARGET_MOVES = 14;

// Phase 2 allowed moves: U, U2, U', R2, F2, D, D2, D', L2, B2
const MOVES2 = Int8Array.from([0, 1, 2, 4, 7, 9, 10, 11, 13, 16]);
const IN_MOVES2 = new Uint8Array(18);
for (let i = 0; i < MOVES2.length; i++) IN_MOVES2[MOVES2[i]] = 1;

// Precompute canonical next moves per lastFace (0..5, 6 = none)
const NEXT1: Int8Array[] = Array.from({ length: 7 }, (_, last) => {
  const out: number[] = [];
  for (let face = 0; face < 6; face++) {
    if (last !== 6 && (face === last || face === last - 3)) continue;
    for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  }
  return Int8Array.from(out);
});

const NEXT2: Int8Array[] = Array.from({ length: 7 }, (_, last) => {
  const out: number[] = [];
  for (let i = 0; i < MOVES2.length; i++) {
    const m = MOVES2[i];
    const face = (m / 3) | 0;
    if (last !== 6 && (face === last || face === last - 3)) continue;
    out.push(i);
  }
  return Int8Array.from(out);
});

// Facelet layout matching cube.mjs
const ff = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [ff('U', 9), ff('R', 1), ff('F', 3)],
  [ff('U', 7), ff('F', 1), ff('L', 3)],
  [ff('U', 1), ff('L', 1), ff('B', 3)],
  [ff('U', 3), ff('B', 1), ff('R', 3)],
  [ff('D', 3), ff('F', 9), ff('R', 7)],
  [ff('D', 1), ff('L', 9), ff('F', 7)],
  [ff('D', 7), ff('B', 9), ff('L', 7)],
  [ff('D', 9), ff('R', 9), ff('B', 7)],
];
const EDGE_FACELET = [
  [ff('U', 6), ff('R', 2)],
  [ff('U', 8), ff('F', 2)],
  [ff('U', 4), ff('L', 2)],
  [ff('U', 2), ff('B', 2)],
  [ff('D', 6), ff('R', 8)],
  [ff('D', 2), ff('F', 8)],
  [ff('D', 4), ff('L', 8)],
  [ff('D', 8), ff('B', 8)],
  [ff('F', 6), ff('R', 4)],
  [ff('F', 4), ff('L', 6)],
  [ff('B', 6), ff('L', 4)],
  [ff('B', 4), ff('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Basic face turns U, R, F, D, L, B
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

interface Cubie {
  cp: Int8Array;
  co: Int8Array;
  ep: Int8Array;
  eo: Int8Array;
}

function makeIdentity(): Cubie {
  return {
    cp: Int8Array.from([0, 1, 2, 3, 4, 5, 6, 7]),
    co: new Int8Array(8),
    ep: Int8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    eo: new Int8Array(12),
  };
}

function cloneCubie(c: Cubie): Cubie {
  return {
    cp: c.cp.slice(),
    co: c.co.slice(),
    ep: c.ep.slice(),
    eo: c.eo.slice(),
  };
}

function cornerMultiply(c: Cubie, m: { cp: number[] | Int8Array; co: number[] | Int8Array }): void {
  const ncp = new Int8Array(8);
  const nco = new Int8Array(8);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    ncp[to] = c.cp[from];
    nco[to] = (c.co[from] + m.co[to]) % 3;
  }
  c.cp = ncp;
  c.co = nco;
}

function edgeMultiply(c: Cubie, m: { ep: number[] | Int8Array; eo: number[] | Int8Array }): void {
  const nep = new Int8Array(12);
  const neo = new Int8Array(12);
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    nep[to] = c.ep[from];
    neo[to] = (c.eo[from] + m.eo[to]) & 1;
  }
  c.ep = nep;
  c.eo = neo;
}

function turnCubie(c: Cubie, m: number): void {
  const face = BASIC[(m / 3) | 0];
  const reps = m % 3;
  for (let k = 0; k <= reps; k++) {
    cornerMultiply(c, face);
    edgeMultiply(c, face);
  }
}

function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

function invertCubie(c: Cubie): Cubie {
  const inv = makeIdentity();
  for (let i = 0; i < 8; i++) {
    const k = c.cp[i];
    inv.cp[k] = i;
    inv.co[k] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const k = c.ep[i];
    inv.ep[k] = i;
    inv.eo[k] = c.eo[i];
  }
  return inv;
}

function toFacelets(c: Cubie): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) & 1]] = EDGE_COLOR[c.ep[i]][n];
  }
  return out.join('');
}

function fromFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = makeIdentity();
  const seenC = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col0 = s[CORNER_FACELET[i][ori]];
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) {
      const cc = CORNER_COLOR[k];
      if (cc[0] === col0 && cc[1] === col1 && cc[2] === col2) {
        j = k;
        break;
      }
    }
    if (j < 0 || seenC[j]) return null;
    seenC[j] = 1;
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Uint8Array(12);
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = -1;
    let o = 0;
    for (let k = 0; k < 12; k++) {
      const ec = EDGE_COLOR[k];
      if (ec[0] === a && ec[1] === b) {
        j = k;
        o = 0;
        break;
      }
      if (ec[0] === b && ec[1] === a) {
        j = k;
        o = 1;
        break;
      }
    }
    if (j < 0 || seenE[j]) return null;
    seenE[j] = 1;
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ------------------------------------------------------------------ 3D SO(3) axis conjugation (U->R->F->U, D->L->B->D)
// Using exact 3D facelet vectors guarantees zero sign/orientation errors when mapping between axes.

function buildURF3Conjugation(): {
  faceletPerm: Int8Array;
  faceRelabel: Int8Array;
  unmapFace1: Int8Array;
  unmapFace2: Int8Array;
} {
  // Coordinates: x = R (+1) / L (-1), y = U (+1) / D (-1), z = F (+1) / B (-1)
  type Vec3 = [number, number, number];
  const faceInfo: { normal: Vec3; right: Vec3; down: Vec3 }[] = [
    { normal: [0, 1, 0], right: [1, 0, 0], down: [0, 0, 1] },   // 0: U
    { normal: [1, 0, 0], right: [0, 0, -1], down: [0, -1, 0] }, // 1: R
    { normal: [0, 0, 1], right: [1, 0, 0], down: [0, -1, 0] },  // 2: F
    { normal: [0, -1, 0], right: [1, 0, 0], down: [0, 0, -1] }, // 3: D
    { normal: [-1, 0, 0], right: [0, 0, 1], down: [0, -1, 0] }, // 4: L
    { normal: [0, 0, -1], right: [-1, 0, 0], down: [0, -1, 0] },// 5: B
  ];

  const coords: { pos: Vec3; norm: Vec3 }[] = [];
  for (let face = 0; face < 6; face++) {
    const info = faceInfo[face];
    for (let r = -1; r <= 1; r++) {
      for (let col = -1; col <= 1; col++) {
        const pos: Vec3 = [
          info.normal[0] + col * info.right[0] + r * info.down[0],
          info.normal[1] + col * info.right[1] + r * info.down[1],
          info.normal[2] + col * info.right[2] + r * info.down[2],
        ];
        coords.push({ pos, norm: info.normal });
      }
    }
  }

  // Rotation S: (x, y, z) -> (y, z, x), which sends:
  // U(0,1,0) -> R(1,0,0), R(1,0,0) -> F(0,0,1), F(0,0,1) -> U(0,1,0)
  // D(0,-1,0) -> L(-1,0,0), L(-1,0,0) -> B(0,0,-1), B(0,0,-1) -> D(0,-1,0)
  const rot = (v: Vec3): Vec3 => [v[1], v[2], v[0]];
  const findIdx = (pos: Vec3, norm: Vec3): number => {
    for (let i = 0; i < 54; i++) {
      const c = coords[i];
      if (
        c.pos[0] === pos[0] && c.pos[1] === pos[1] && c.pos[2] === pos[2] &&
        c.norm[0] === norm[0] && c.norm[1] === norm[1] && c.norm[2] === norm[2]
      ) {
        return i;
      }
    }
    throw new Error('Failed to map 3D facelet coordinate');
  };

  // faceletPerm[dest] = src (sticker at src moves to dest under rotation S)
  const faceletPerm = new Int8Array(54);
  for (let src = 0; src < 54; src++) {
    const dest = findIdx(rot(coords[src].pos), rot(coords[src].norm));
    faceletPerm[dest] = src;
  }

  // Under S: face U(0)->R(1)->F(2)->U(0), D(3)->L(4)->B(5)->D(3)
  const faceRelabel = Int8Array.from([1, 2, 0, 4, 5, 3]);
  // To map a move found in S(C) back to C: S^-1 maps R(1)->U(0), F(2)->R(1), U(0)->F(2), L(4)->D(3), B(5)->L(4), D(3)->B(5)
  const unmapFace1 = Int8Array.from([2, 0, 1, 5, 3, 4]);
  // To map a move found in S^2(C) back to C: S^-2 = S maps U(0)->R(1)->F(2)->U(0), D(3)->L(4)->B(5)->D(3)
  const unmapFace2 = Int8Array.from([1, 2, 0, 4, 5, 3]);

  return { faceletPerm, faceRelabel, unmapFace1, unmapFace2 };
}

const CONJ = buildURF3Conjugation();

function conjugateCubie(c: Cubie): Cubie {
  const src = toFacelets(c);
  const dst = new Array<string>(54);
  for (let i = 0; i < 54; i++) {
    const ch = src[CONJ.faceletPerm[i]];
    dst[i] = FACES[CONJ.faceRelabel[FACES.indexOf(ch)]];
  }
  const out = fromFacelets(dst.join(''));
  if (!out) throw new Error('Conjugation produced invalid cube');
  return out;
}

// ------------------------------------------------------------------ Coordinates

const CNK: number[][] = Array.from({ length: 12 }, () => new Array<number>(5).fill(0));
for (let n = 0; n < 12; n++) {
  CNK[n][0] = 1;
  for (let k = 1; k <= 4 && k <= n; k++) {
    CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

function rotateLeft(a: Int8Array, l: number, r: number): void {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
}

function rotateRight(a: Int8Array, l: number, r: number): void {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
}

function getTwist(c: Cubie): number {
  let v = 0;
  for (let i = 0; i <= 6; i++) v = 3 * v + c.co[i];
  return v;
}

function setTwist(c: Cubie, twist: number): void {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    const ori = twist % 3;
    twist = (twist / 3) | 0;
    c.co[i] = ori;
    parity += ori;
  }
  c.co[7] = (3 - (parity % 3)) % 3;
}

function getFlip(c: Cubie): number {
  let v = 0;
  for (let i = 0; i <= 10; i++) v = 2 * v + c.eo[i];
  return v;
}

function setFlip(c: Cubie, flip: number): void {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    const ori = flip & 1;
    flip >>= 1;
    c.eo[i] = ori;
    parity += ori;
  }
  c.eo[11] = parity & 1;
}

// Ordered 4-edge coordinate for edges [start .. start+3] over positions 0..11.
// When fromEnd=true (for UD slice 8..11), solved is 0 and indices < 24 mean all 4 edges sit in 8..11.
// When fromEnd=false (for U4 0..3 and D4 4..7), indices < 1680 mean all 4 edges sit in 0..7.
function getEdge4(ep: Int8Array, start: number, fromEnd: boolean): number {
  const our = new Int8Array(4);
  let a = 0;
  let x = 0;
  if (fromEnd) {
    for (let j = 11; j >= 0; j--) {
      if (start <= ep[j] && ep[j] <= start + 3) {
        a += CNK[11 - j][x + 1];
        our[3 - x] = ep[j];
        x++;
      }
    }
  } else {
    for (let j = 0; j < 12; j++) {
      if (start <= ep[j] && ep[j] <= start + 3) {
        a += CNK[j][x + 1];
        our[x] = ep[j];
        x++;
      }
    }
  }
  let b = 0;
  for (let j = 3; j >= 0; j--) {
    let k = 0;
    while (our[j] !== start + j) {
      rotateLeft(our, 0, j);
      k++;
    }
    b = (j + 1) * b + k;
  }
  return a * 24 + b;
}

function setEdge4(ep: Int8Array, index: number, start: number, fromEnd: boolean): void {
  const our = Int8Array.from([start, start + 1, start + 2, start + 3]);
  let b = index % 24;
  let a = (index / 24) | 0;
  ep.fill(-1);
  for (let j = 1; j <= 3; j++) {
    let k = b % (j + 1);
    b = (b / (j + 1)) | 0;
    while (k > 0) {
      rotateRight(our, 0, j);
      k--;
    }
  }
  let x = 3;
  if (fromEnd) {
    for (let j = 0; j < 12; j++) {
      const c = CNK[11 - j][x + 1];
      if (a - c >= 0) {
        ep[j] = our[3 - x];
        a -= c;
        x--;
      }
    }
  } else {
    for (let j = 11; j >= 0; j--) {
      const c = CNK[j][x + 1];
      if (a - c >= 0) {
        ep[j] = our[x];
        a -= c;
        x--;
      }
    }
  }
}

function getPerm8(perm: Int8Array): number {
  const arr = perm.slice(0, 8);
  let idx = 0;
  for (let j = 7; j >= 0; j--) {
    let k = 0;
    while (arr[j] !== j) {
      rotateLeft(arr, 0, j);
      k++;
    }
    idx = (j + 1) * idx + k;
  }
  return idx;
}

function setPerm8(perm: Int8Array, index: number): void {
  for (let i = 0; i < 8; i++) perm[i] = i;
  let b = index;
  for (let j = 1; j <= 7; j++) {
    let k = b % (j + 1);
    b = (b / (j + 1)) | 0;
    while (k > 0) {
      rotateRight(perm, 0, j);
      k--;
    }
  }
}

// ------------------------------------------------------------------ Move & Pruning Tables

let tablesReady = false;
let twistMove!: Uint16Array;
let flipMove!: Uint16Array;
let s4Move!: Uint16Array;
let u4Move!: Uint16Array;
let d4Move!: Uint16Array;
let cpMove18!: Uint16Array;
let mergeUD!: Uint16Array;
let cpMove2!: Uint16Array;
let udEpMove2!: Uint16Array;
let spMove2!: Uint8Array;
let sliceTwistPrun!: Uint8Array;
let sliceFlipPrun!: Uint8Array;
let cpSlicePrun!: Uint8Array;
let epSlicePrun!: Uint8Array;

function buildCorner18Table(): Uint16Array {
  const table = new Uint16Array(N_PERM8 * 18);
  const c = makeIdentity();
  for (let i = 0; i < N_PERM8; i++) {
    setPerm8(c.cp, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        cornerMultiply(c, BASIC[f]);
        table[i * 18 + f * 3 + p] = getPerm8(c.cp);
      }
      cornerMultiply(c, BASIC[f]);
    }
  }
  return table;
}

function buildEdge4Table(start: number, fromEnd: boolean): Uint16Array {
  const table = new Uint16Array(N_S4 * 18);
  const c = makeIdentity();
  for (let i = 0; i < N_S4; i++) {
    setEdge4(c.ep, i, start, fromEnd);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        edgeMultiply(c, BASIC[f]);
        table[i * 18 + f * 3 + p] = getEdge4(c.ep, start, fromEnd);
      }
      edgeMultiply(c, BASIC[f]);
    }
  }
  return table;
}

function initTables(): void {
  if (tablesReady) return;

  // 1. twistMove
  twistMove = new Uint16Array(N_TWIST * 18);
  const c = makeIdentity();
  for (let i = 0; i < N_TWIST; i++) {
    setTwist(c, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        cornerMultiply(c, BASIC[f]);
        twistMove[i * 18 + f * 3 + p] = getTwist(c);
      }
      cornerMultiply(c, BASIC[f]);
    }
  }

  // 2. flipMove
  flipMove = new Uint16Array(N_FLIP * 18);
  for (let i = 0; i < N_FLIP; i++) {
    setFlip(c, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        edgeMultiply(c, BASIC[f]);
        flipMove[i * 18 + f * 3 + p] = getFlip(c);
      }
      edgeMultiply(c, BASIC[f]);
    }
  }

  // 3. s4Move, u4Move, d4Move, cpMove18
  s4Move = buildEdge4Table(8, true);
  u4Move = buildEdge4Table(0, false);
  d4Move = buildEdge4Table(4, false);
  cpMove18 = buildCorner18Table();

  // 4. O(1) mergeUD: for u4 in 0..1679 (all U edges in 0..7) and dPerm in 0..23,
  // D edges occupy the 4 complement positions in 0..7.
  mergeUD = new Uint16Array(N_UD_HALF * N_SLICE2);
  const epU = new Int8Array(12);
  const permD = new Int8Array(4);
  const merged = new Int8Array(8);
  for (let u4 = 0; u4 < N_UD_HALF; u4++) {
    setEdge4(epU, u4, 0, false);
    for (let dp = 0; dp < N_SLICE2; dp++) {
      for (let i = 0; i < 4; i++) permD[i] = 4 + i;
      let b = dp;
      for (let j = 1; j <= 3; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) {
          rotateRight(permD, 0, j);
          k--;
        }
      }
      let di = 0;
      for (let pos = 0; pos < 8; pos++) {
        if (epU[pos] !== -1) {
          merged[pos] = epU[pos];
        } else {
          merged[pos] = permD[di++];
        }
      }
      mergeUD[u4 * N_SLICE2 + dp] = getPerm8(merged);
    }
  }

  // 5. Phase 2 move tables
  cpMove2 = new Uint16Array(N_PERM8 * 10);
  for (let i = 0; i < N_PERM8; i++) {
    const base18 = i * 18;
    const base10 = i * 10;
    for (let j = 0; j < 10; j++) cpMove2[base10 + j] = cpMove18[base18 + MOVES2[j]];
  }

  spMove2 = new Uint8Array(N_SLICE2 * 10);
  for (let i = 0; i < N_SLICE2; i++) {
    const base18 = i * 18;
    const base10 = i * 10;
    for (let j = 0; j < 10; j++) spMove2[base10 + j] = s4Move[base18 + MOVES2[j]];
  }

  udEpMove2 = new Uint16Array(N_PERM8 * 10);
  const ec = makeIdentity();
  for (let i = 0; i < N_PERM8; i++) {
    setPerm8(ec.ep, i);
    for (let j = 0; j < 10; j++) {
      const m = MOVES2[j];
      const f = BASIC[(m / 3) | 0];
      const reps = m % 3;
      const tmp = cloneCubie(ec);
      for (let r = 0; r <= reps; r++) edgeMultiply(tmp, f);
      udEpMove2[i * 10 + j] = getPerm8(tmp.ep);
    }
  }

  // 6. Phase 1 BFS pruning tables (fast flat queue — each state popped once)
  sliceTwistPrun = new Uint8Array(N_SLICE1 * N_TWIST).fill(255);
  {
    const q = new Int32Array(N_SLICE1 * N_TWIST);
    let head = 0;
    let tail = 0;
    sliceTwistPrun[0] = 0;
    q[tail++] = 0;
    while (head < tail) {
      const idx = q[head++];
      const d = sliceTwistPrun[idx] + 1;
      const slice = idx % N_SLICE1;
      const twist = (idx / N_SLICE1) | 0;
      const sBase = slice * 24 * 18;
      const tBase = twist * 18;
      for (let m = 0; m < 18; m++) {
        const nSlice = (s4Move[sBase + m] / 24) | 0;
        const nTwist = twistMove[tBase + m];
        const nextIdx = nTwist * N_SLICE1 + nSlice;
        if (sliceTwistPrun[nextIdx] === 255) {
          sliceTwistPrun[nextIdx] = d;
          q[tail++] = nextIdx;
        }
      }
    }
  }

  sliceFlipPrun = new Uint8Array(N_SLICE1 * N_FLIP).fill(255);
  {
    const q = new Int32Array(N_SLICE1 * N_FLIP);
    let head = 0;
    let tail = 0;
    sliceFlipPrun[0] = 0;
    q[tail++] = 0;
    while (head < tail) {
      const idx = q[head++];
      const d = sliceFlipPrun[idx] + 1;
      const slice = idx % N_SLICE1;
      const flip = (idx / N_SLICE1) | 0;
      const sBase = slice * 24 * 18;
      const fBase = flip * 18;
      for (let m = 0; m < 18; m++) {
        const nSlice = (s4Move[sBase + m] / 24) | 0;
        const nFlip = flipMove[fBase + m];
        const nextIdx = nFlip * N_SLICE1 + nSlice;
        if (sliceFlipPrun[nextIdx] === 255) {
          sliceFlipPrun[nextIdx] = d;
          q[tail++] = nextIdx;
        }
      }
    }
  }

  // 7. Phase 2 BFS pruning tables
  cpSlicePrun = new Uint8Array(N_PERM8 * N_SLICE2).fill(255);
  {
    const q = new Int32Array(N_PERM8 * N_SLICE2);
    let head = 0;
    let tail = 0;
    cpSlicePrun[0] = 0;
    q[tail++] = 0;
    while (head < tail) {
      const idx = q[head++];
      const d = cpSlicePrun[idx] + 1;
      const sp = idx % N_SLICE2;
      const cp = (idx / N_SLICE2) | 0;
      const cpBase = cp * 10;
      const spBase = sp * 10;
      for (let j = 0; j < 10; j++) {
        const nextIdx = cpMove2[cpBase + j] * N_SLICE2 + spMove2[spBase + j];
        if (cpSlicePrun[nextIdx] === 255) {
          cpSlicePrun[nextIdx] = d;
          q[tail++] = nextIdx;
        }
      }
    }
  }

  epSlicePrun = new Uint8Array(N_PERM8 * N_SLICE2).fill(255);
  {
    const q = new Int32Array(N_PERM8 * N_SLICE2);
    let head = 0;
    let tail = 0;
    epSlicePrun[0] = 0;
    q[tail++] = 0;
    while (head < tail) {
      const idx = q[head++];
      const d = epSlicePrun[idx] + 1;
      const sp = idx % N_SLICE2;
      const ep = (idx / N_SLICE2) | 0;
      const epBase = ep * 10;
      const spBase = sp * 10;
      for (let j = 0; j < 10; j++) {
        const nextIdx = udEpMove2[epBase + j] * N_SLICE2 + spMove2[spBase + j];
        if (epSlicePrun[nextIdx] === 255) {
          epSlicePrun[nextIdx] = d;
          q[tail++] = nextIdx;
        }
      }
    }
  }

  tablesReady = true;
}

// ------------------------------------------------------------------ 6-Probe Anytime Search

interface Probe {
  axis: number;    // 0, 1, 2
  inverted: boolean;
  twist: number;
  flip: number;
  s4: number;
  u4: number;
  d4: number;
  cp: number;
}

function makeProbe(c: Cubie, axis: number, inverted: boolean): Probe {
  return {
    axis,
    inverted,
    twist: getTwist(c),
    flip: getFlip(c),
    s4: getEdge4(c.ep, 8, true),
    u4: getEdge4(c.ep, 0, false),
    d4: getEdge4(c.ep, 4, false),
    cp: getPerm8(c.cp),
  };
}

function transformSolution(moves: number[], axis: number, inverted: boolean): number[] {
  const out = new Array<number>(moves.length);
  const map = axis === 0 ? null : axis === 1 ? CONJ.unmapFace1 : CONJ.unmapFace2;
  if (inverted) {
    for (let i = 0; i < moves.length; i++) {
      const m = moves[moves.length - 1 - i];
      const f = (m / 3) | 0;
      const p = 2 - (m % 3);
      const mf = map ? map[f] : f;
      out[i] = mf * 3 + p;
    }
  } else {
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const f = (m / 3) | 0;
      const p = m % 3;
      const mf = map ? map[f] : f;
      out[i] = mf * 3 + p;
    }
  }
  return out;
}

function verifyMoves(cube: Cubie, moves: number[]): boolean {
  const test = cloneCubie(cube);
  for (let i = 0; i < moves.length; i++) turnCubie(test, moves[i]);
  return isSolved(test);
}

function solveCube(cube: Cubie, nodeBudget: number): number[] {
  if (isSolved(cube)) return [];

  const c0 = cube;
  const c1 = conjugateCubie(c0);
  const c2 = conjugateCubie(c1);

  const probes: Probe[] = [
    makeProbe(c0, 0, false),
    makeProbe(invertCubie(c0), 0, true),
    makeProbe(c1, 1, false),
    makeProbe(invertCubie(c1), 1, true),
    makeProbe(c2, 2, false),
    makeProbe(invertCubie(c2), 2, true),
  ];

  let bestMoves: number[] | null = null;
  let maxTotal = 22;
  let nodesLeft = nodeBudget;
  let stopOnFirst = false;

  const p1Moves = new Int8Array(32);
  const p2Moves = new Int8Array(32);

  function searchPhase2(cp: number, ep: number, sp: number, d2: number, rem2: number, lastFace: number, d1: number, axis: number, inverted: boolean): boolean {
    nodesLeft--;
    if (rem2 === 0) {
      if (cp === 0 && ep === 0 && sp === 0) {
        const raw = new Array<number>(d1 + d2);
        for (let i = 0; i < d1; i++) raw[i] = p1Moves[i];
        for (let i = 0; i < d2; i++) raw[d1 + i] = p2Moves[i];
        const candidate = transformSolution(raw, axis, inverted);
        if (verifyMoves(cube, candidate)) {
          bestMoves = candidate;
          maxTotal = candidate.length - 1;
          return true;
        }
      }
      return false;
    }
    if (!stopOnFirst && nodesLeft <= 0) return false;

    const nextList = NEXT2[lastFace];
    const cpBase = cp * 10;
    const epBase = ep * 10;
    const spBase = sp * 10;
    const nRem = rem2 - 1;
    for (let i = 0; i < nextList.length; i++) {
      const j = nextList[i];
      const nCp = cpMove2[cpBase + j];
      const nSp = spMove2[spBase + j];
      if (cpSlicePrun[nCp * N_SLICE2 + nSp] > nRem) continue;
      const nEp = udEpMove2[epBase + j];
      if (epSlicePrun[nEp * N_SLICE2 + nSp] > nRem) continue;
      const mv = MOVES2[j];
      p2Moves[d2] = mv;
      if (searchPhase2(nCp, nEp, nSp, d2 + 1, nRem, (mv / 3) | 0, d1, axis, inverted)) {
        return true;
      }
      if (!stopOnFirst && nodesLeft <= 0) return false;
    }
    return false;
  }

  function searchPhase1(
    twist: number,
    flip: number,
    s4: number,
    u4: number,
    d4: number,
    cp: number,
    depth: number,
    rem1: number,
    lastFace: number,
    lastMove: number,
    axis: number,
    inverted: boolean
  ): boolean {
    nodesLeft--;
    if (rem1 === 0) {
      if (depth > 0 && IN_MOVES2[lastMove]) return false;
      const ep = mergeUD[u4 * N_SLICE2 + (d4 % 24)];
      const h2a = cpSlicePrun[cp * N_SLICE2 + s4];
      const h2b = epSlicePrun[ep * N_SLICE2 + s4];
      const h2 = h2a > h2b ? h2a : h2b;
      const maxD2 = maxTotal - depth;
      if (h2 > maxD2) return false;
      if (h2 === 0) {
        if (cp === 0 && ep === 0 && s4 === 0) {
          const raw = new Array<number>(depth);
          for (let i = 0; i < depth; i++) raw[i] = p1Moves[i];
          const candidate = transformSolution(raw, axis, inverted);
          if (verifyMoves(cube, candidate)) {
            bestMoves = candidate;
            maxTotal = candidate.length - 1;
            return true;
          }
        }
        return false;
      }
      for (let d2 = h2; d2 <= maxTotal - depth; d2++) {
        if (searchPhase2(cp, ep, s4, 0, d2, lastFace, depth, axis, inverted)) {
          return stopOnFirst || bestMoves!.length <= TARGET_MOVES;
        }
        if (!stopOnFirst && nodesLeft <= 0) return false;
      }
      return false;
    }
    if (!stopOnFirst && nodesLeft <= 0) return false;

    const nextList = NEXT1[lastFace];
    const tBase = twist * 18;
    const fBase = flip * 18;
    const sBase = s4 * 18;
    const uBase = u4 * 18;
    const dBase = d4 * 18;
    const cpBase = cp * 18;
    const nRem = rem1 - 1;

    for (let i = 0; i < nextList.length; i++) {
      const m = nextList[i];
      const nS4 = s4Move[sBase + m];
      const nSlice = (nS4 / 24) | 0;
      const nTwist = twistMove[tBase + m];
      if (sliceTwistPrun[nTwist * N_SLICE1 + nSlice] > nRem) continue;
      const nFlip = flipMove[fBase + m];
      if (sliceFlipPrun[nFlip * N_SLICE1 + nSlice] > nRem) continue;
      p1Moves[depth] = m;
      if (
        searchPhase1(
          nTwist,
          nFlip,
          nS4,
          u4Move[uBase + m],
          d4Move[dBase + m],
          cpMove18[cpBase + m],
          depth + 1,
          nRem,
          (m / 3) | 0,
          m,
          axis,
          inverted
        )
      ) {
        if (stopOnFirst || (bestMoves && bestMoves.length <= TARGET_MOVES)) return true;
      }
      if (!stopOnFirst && nodesLeft <= 0) return false;
    }
    return false;
  }

  // Step 1: Quickly obtain a guaranteed initial solution from Probe 0 (never abort on budget).
  stopOnFirst = true;
  for (const cap of [22, 26, 30]) {
    maxTotal = cap;
    for (let d1 = 0; d1 <= Math.min(12, maxTotal); d1++) {
      const p0 = probes[0];
      const slice0 = (p0.s4 / 24) | 0;
      const h1 = Math.max(sliceTwistPrun[p0.twist * N_SLICE1 + slice0], sliceFlipPrun[p0.flip * N_SLICE1 + slice0]);
      if (h1 > d1) continue;
      if (searchPhase1(p0.twist, p0.flip, p0.s4, p0.u4, p0.d4, p0.cp, 0, d1, 6, -1, 0, false)) break;
    }
    if (bestMoves !== null) break;
  }
  if (bestMoves === null) return [];

  // Step 2: Fast interleaved sweep across all 6 probes for Phase-1 depths d1 = 0..11
  stopOnFirst = false;
  const totalBudget = nodeBudget;
  const passACap = (totalBudget / 2) | 0;
  nodesLeft = passACap;
  maxTotal = bestMoves.length - 1;

  for (let d1 = 0; d1 <= Math.min(11, maxTotal) && nodesLeft > 0; d1++) {
    if (bestMoves.length <= TARGET_MOVES) break;
    for (let pi = 0; pi < 6 && nodesLeft > 0; pi++) {
      if (bestMoves.length <= TARGET_MOVES) break;
      const pr = probes[pi];
      const slice0 = (pr.s4 / 24) | 0;
      const h1 = Math.max(sliceTwistPrun[pr.twist * N_SLICE1 + slice0], sliceFlipPrun[pr.flip * N_SLICE1 + slice0]);
      if (h1 > d1) continue;
      searchPhase1(pr.twist, pr.flip, pr.s4, pr.u4, pr.d4, pr.cp, 0, d1, 6, -1, pr.axis, pr.inverted);
    }
  }

  // Step 3: Deep interleaved sweep for d1 = 12..15 (where Phase-2 tail is <= 6 moves),
  // giving every probe a fair per-depth node slice so all 6 views explore d1 = 12..14.
  let remBudget = totalBudget - passACap + (nodesLeft > 0 ? nodesLeft : 0);
  const deepDepths = [12, 13, 14, 15];
  for (let di = 0; di < deepDepths.length && remBudget > 0; di++) {
    const d1 = deepDepths[di];
    if (d1 > maxTotal || bestMoves.length <= TARGET_MOVES) break;
    const depthBudget = di === deepDepths.length - 1 ? remBudget : ((remBudget / 2) | 0);
    let depthRem = depthBudget;
    for (let pi = 0; pi < 6 && depthRem > 0; pi++) {
      if (d1 > maxTotal || bestMoves.length <= TARGET_MOVES) break;
      const pr = probes[pi];
      const slice0 = (pr.s4 / 24) | 0;
      const h1 = Math.max(sliceTwistPrun[pr.twist * N_SLICE1 + slice0], sliceFlipPrun[pr.flip * N_SLICE1 + slice0]);
      if (h1 > d1) continue;
      const share = (depthRem / (6 - pi)) | 0;
      nodesLeft = share;
      searchPhase1(pr.twist, pr.flip, pr.s4, pr.u4, pr.d4, pr.cp, 0, d1, 6, -1, pr.axis, pr.inverted);
      const spent = share - (nodesLeft > 0 ? nodesLeft : 0);
      depthRem -= spent;
      remBudget -= spent;
    }
  }

  return bestMoves;
}

const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ------------------------------------------------------------------ Entrypoint

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();

for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(facelets);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube, NODE_BUDGET);
  if (!verifyMoves(cube, moves)) throw new Error(`${id}: internal solution verification failed`);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
