# Rubik's Cube Solver — make.fun bounty entry

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/ryan7hou/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/ryan7hou/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A fast, deterministic 3x3 Rubik's Cube solver for the
[“Build the best Rubik's Cube solver, 6 December 2026”](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206) bounty.
It solves all 10 scrambled cubes in the set, in about 2.5 seconds
total, well inside the 60-second limit.

## Approach

A two-phase (Kociemba-style) solver, written from scratch in this
session in a single TypeScript file (`main.ts`, Node 22, no
dependencies, no network):

- **Cube model.** Facelet string (Kociemba order U,R,F,D,L,B) parsed
  into corner/edge permutation + orientation. Move tables for all 18
  face turns are generated at runtime from the cubie model.
- **Coordinates.** Twist (3^7), flip (2^11), slice (495), corner
  permutation (8!), U/D edge permutation (8!), E-slice permutation (24).
- **Pruning tables** built by BFS at startup: (twist, slice),
  (flip, slice), (corner perm, slice2), (edge perm, slice2).
- **Phase 1** (IDA\*): reach the G1 subgroup (oriented cube, E-slice
  correct) at the shallowest depth, enumerating up to 500 phase-1
  solutions across that depth and the two above it.
- **Phase 2** (IDA\*): from each phase-1 state, search the 10
  phase-2 moves (U, D any power; R2, L2, F2, B2) for the shortest
  completion. Phase-1 solutions are ranked by their phase-2 lower
  bound and only those that can still beat the current best are
  completed, so the best total wins.
- **Deterministic.** The search is budgeted by node count, never by
  the wall clock, so two runs produce byte-identical outputs.

## Results on the kit practice set (10 cubes)

| cube | moves | par | points |
|------|------:|----:|-------:|
| i001 | 21 | 16 | 664.399 |
| i002 | 20 | 14 | 592.000 |
| i003 | 22 | 15 | 571.901 |
| i004 | 21 | 14 | 555.556 |
| i005 | 19 | 16 | 767.313 |
| i006 | 22 | 14 | 523.967 |
| i007 | 22 | 16 | 623.140 |
| i008 | 19 | 15 | 698.615 |
| i009 | 20 | 15 | 650.000 |
| i010 | 21 | 15 | 608.163 |

- **Total score: 625,505** (mean 20.7 moves).
- Official two-phase 1.0.0 baseline on the same set: **585,405**
  (mean 22.0 moves). This entry beats it by **40,100 points**.
- All 10 cubes solved; output verified by the kit scorer
  (`program/scorer/score.ts`, `passed: 1, answered: 10`).
- Runtime: ~2.5 s for all 10 cubes (limit 60 s). Two runs give
  byte-identical `solution.txt` files.

## Usage

The entrypoint is `main.ts` at the repo root. The grader runs
`node /bot/main.ts` with the kit's `MAKEFUN_INPUT_DIR` (containing
`<id>/cube.txt` per cube) and `MAKEFUN_OUTPUT_DIR`; the solver
writes `<id>/solution.txt` for each cube (moves separated by spaces,
half-turn metric).

## Files

- `main.ts` — the whole solver (entrypoint).
- `LICENSE` — MIT (from the kit starter).
- `.makefun/owner.json` — owner wallet.
