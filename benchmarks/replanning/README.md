# Replanning after a missed day

Up to 0.7.0 every change made a new plan from nothing. It was a good plan, but most of the work landed on another day. From 0.8.0 the plan you last saw is kept, and only what has to move does (`core/src/replan.ts`). Made-up backlogs throughout.

## The problem

Each unfinished item has minutes, a day, perhaps a deadline, and things that must come before it (earlier lectures of its module, lectures a sheet needs). Each day has free minutes. After a change, choose new days so that

1. as few sheets as possible are late,
2. then as few items as possible change day,

without overfilling a day or putting a sheet before its lectures.

This is a mixed-integer program. An exact solver needs seconds and a large download, so the app uses rules: keep every block that still fits, then find room for the rest by moving the work that can wait longest, then rescue any sheet that would be late. A new plan is only used when the kept one would make more sheets late, miss a target the new one meets, or leave more work without a day.

## One missed day

40 backlogs, 5 modules. Median (range).

| | New plan each time | Keeping the plan |
| --- | --- | --- |
| Items planned | 157 (136 to 174) | 157 (136 to 174) |
| Items that change day | 136 (67 to 156) | 15 (7 to 144) |
| of which were not on the missed day | 127 (61 to 146) | 6 (1 to 136) |
| Finish date moves, days | 1 (0 to 2) | 1 (0 to 2) |
| Overloaded days | 0 | 0 |

In a few backlogs the kept plan would have cost a deadline, so a new one was used. That is where the 144 comes from.

## A whole catch-up

40 simulated students miss 15% of days, do 60 to 105% of the rest and take 0.85 to 1.25 times as long as planned. Median (range).

| | New plan each time | Keeping the plan |
| --- | --- | --- |
| Items moved per day | 25.5 (12.9 to 35) | 2.8 (0.4 to 6.6) |
| Items moved within the coming week, per day | 12.4 (5.5 to 15.8) | 2.3 (0.4 to 3.8) |
| Sheets late | 9 (0 to 20) | 8 (0 to 13) |
| Days to finish | 54 (42 to 78) | 54 (41 to 78) |

## Against the best possible answer

40 small backlogs (22 to 30 items), solved exactly with HiGHS.

| | Late sheets, all 40 | Items moved, all 40 |
| --- | --- | --- |
| Best possible | 13 | 264 |
| Keeping the plan | 17 | 272 |
| New plan each time | 28 | 812 |

Keeping the plan matched the best possible answer in 20 of 40. The exact program may use any day already in the kept plan, with the same small overrun of a day the app allows.

## Run

```bash
npm install --no-save highs@1.16.1
```

```bash
node benchmarks/replanning/run.mjs
```

Without `highs` the last table is skipped. A replan took 7 ms (median) with 5 modules and 75 ms with 20, against 4 ms and 57 ms for a new plan.
