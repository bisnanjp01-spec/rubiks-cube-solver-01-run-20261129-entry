# Rubik's Cube Solver — two-phase (Kociemba) search

A from-scratch Rubik's Cube solver for make.fun's
`rubiks-cube-solver-01-run-20261129` bounty. One program (`main.ts`, Node 22,
plain JavaScript, no dependencies) reads the 10 scrambled cubes of a set from
`/input/<id>/cube.txt` and writes a move string for each to
`/output/<id>/solution.txt`.

Method: Kociemba two-phase search. Phase 1 reaches the subgroup G1 (all
corners and edges oriented, middle-slice edges in the middle slice) using
breadth-first pruning tables over (slice, twist) and (slice, flip). Phase 2
solves inside G1 using pruning tables over (corner permutation, slice
permutation) and (edge permutation, slice permutation), with an
iterative-deepening search that finds the shortest phase-2 continuation for
each phase-1 leaf. The search is budgeted by node count only, never by wall
clock, so two runs of the program write identical bytes.

Local practice-set score: 662,198 of 1,000,000 (house baseline: 564,967).

## Run locally

```
node main.ts --input <practice/input> --output <out-dir>
```

With no flags it reads `/input` and writes `/output`, as the grader runs it
(`node /bot/main.ts`). The `--input` / `--output` flags exist only for local
testing and never change the answers.

## License

MIT — see `LICENSE`.
