# What to study when there isn't time for everything

From 0.9.0 a module has an Exam priorities page. Add past papers and the time you have, and it lists the lectures that past papers asked about most for the time they take (`core/src/exam.ts`). This is a test of that idea on real exams: **23 published finals of one MIT course** (18.06 Linear Algebra, 1998 to 2017, 190 questions). Each paper is scored using only the papers before it. It says how well past papers would have worked, not what the next exam will ask.

## The problem

Each lecture has a share of past marks, how much of it is still to be learned, and the minutes it needs. Choose the set of lectures with the most marks to gain that fits in the time. This is the 0/1 knapsack problem, solved exactly in 5-minute steps.

- **Share of marks:** the average over papers, each paper counting the same.
- **Still to be learned:** all of a new lecture, half of a shaky one, a tenth of a solid one. These are assumptions, not measurements.
- **Minutes:** what is left of the recording at your speed and pace. Going over a watched lecture counts as a third.

## Time for half the course

Marks covered in the next paper, average over the last 15 papers. 16 of 31 lectures, whole topics at a time.

| Choosing by | Marks covered | Worst paper |
| --- | --- | --- |
| In order from lecture 1 | 44.5% | 28% |
| Every topic treated the same (short topics first) | 65.6% | 46.9% |
| Last paper only | 67.6% | 53% |
| Past papers, matched by the app: last 3 | 66.6% | 47% |
| Past papers, matched by the app: all | 71.7% | 57% |
| Past papers, matched by hand: last 3 | 73% | 59.5% |
| Past papers, matched by hand: all | 75.5% | 58% |
| Knowing the paper in advance | 85.9% | 70.7% |

Past papers beat going in order by 27 points (95% interval 22 to 33). Against treating every topic the same the gain is 10 points when questions are matched by hand (2 to 18) and 6 when the app matches them (−2 to 15), so that last one could be chance.

The app lists single lectures. If a topic's marks are spread evenly over its lectures, its list covers 62.7% from three papers and 68.6% from all of them. Half the lectures picked blindly cover 51.6%.

## What did not help

- **Recent papers counting more:** −1.6 points (−4.1 to 0.3).
- **The same lecturer's papers counting three times:** +0.1 (−4.3 to 4.1).

So the app uses the plain average.

## Where it stops working

Linear algebra builds on itself. If everything a topic needs has to be learned first:

| Lectures there is time for | Every topic the same | Past papers | Knowing the paper |
| --- | --- | --- | --- |
| 16 of 31 | 44.5% | 43.5% | 49.5% |
| 20 of 31 | 60.7% | 67% | 72.9% |

With half the course, past papers then add nothing. The page doesn't know which lectures build on others and says so.

## Reading papers and matching questions

- Every question was found in 22 of 23 papers. The reader was adjusted on these same papers, so expect less on others. Scans can't be read.
- A question's first lecture was on a right topic for 82 of 110 questions (77 from transcripts alone, 74 of 109 from titles alone). The settings were chosen on the first 8 papers and scored on the other 15. The page lets you change any lecture.
- With transcripts for only some lectures it falls back to what titles alone give: 67% with a tenth of them, 75% with all. 0.9.0 dropped to 40% there, because a lecture with a transcript won on ordinary words.

## Limits

- One course, whose exams are alike from year to year.
- An AI assistant labelled the topics by hand, following the course's own list of lectures, and nobody has checked them independently. `papers.json` has every label.
- "Marks covered" counts marks on topics studied, not marks a student would get.
- Four finals were left out because their text can't be read.

## Run

The papers and transcripts belong to MIT and are not in this repository. This downloads them.

```bash
python3 benchmarks/exam/fetch.py /tmp/exams
```

```bash
python3 benchmarks/retrieval/fetch.py /tmp/corpus
```

```bash
node benchmarks/exam/prepare.mjs /tmp/exams
```

```bash
node benchmarks/exam/run.mjs /tmp/exams /tmp/corpus/linear-transcripts
```
