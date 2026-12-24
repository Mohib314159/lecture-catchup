# Does Search find the right place, and are the answers right?

Real, openly published maths courses: 726 PDF pages and 60 lecture transcripts (MIT OpenCourseWare 18.703, 18.100A and 18.06, and Lebl's *Notes on Diffy Qs*). None of that text is in this repository. `fetch.py` downloads it from its own sites.

## Finding the place

82 pages and transcript minutes were drawn at random, before any search was run. Each got a full question in a student's words, a few-word search, and (where it had a long enough word) the same search with a typing mistake. 26 were used for choices, 56 were held back.

Right place among the first five results, held-back questions, in the order the app shows them:

| Typed | 0.7.0 | 0.8.0 |
| --- | --- | --- |
| A full question | 0 of 56 | 31 of 56 |
| A few words | 37 of 56 | 49 of 56 |
| A few words, one misspelt | 27 of 53 | 46 of 53 |

0.7.0 needed every word to be on the page, which a full question almost never satisfies. 0.8.0 shows pages with every word first, then the closest ones, and counts rare words for more.

Indexing took 0.6 seconds and 41 MB of memory for all of it. A search took 1.2 ms (median) and 107 ms at most, in Node on one core of a cloud machine.

### Tried and left out

| Idea | Held-back result | Why not |
| --- | --- | --- |
| Searching by meaning (five small embedding models). Best: all-MiniLM-L6-v2 mixed with word search | Full questions 40 of 56, against 33 for words alone in the same setup. Few words 49, against 50 | 23 MB more to load for a gain that could be chance (McNemar p = 0.065) |
| Re-ordering the top results with a small model (ms-marco-MiniLM-L-6-v2) | Full questions 32 to 35 of 56, misspelt 46 to 37 of 53 | Slower by seconds, and worse on typing mistakes |

These two were scored on one list per kind of source, so their numbers differ a little from the table above.

## Answering

"Answer from my material" uses the language model built into the browser. Each extract is read alone. The model answers from it or says NONE. The answer is dropped if under 70% of its subject words are in the extract, or if the model, asked separately, says the extract does not hold the answer. What is left is shown with the exact line and a link to the page or second.

Tested on 40 questions: 30 of the held-back ones, and 10 the material cannot answer. The labelled place was among the eight extracts for 16 of the 30.

| | Without the last check | As shipped |
| --- | --- | --- |
| Answers shown | 24 | 16 |
| of which right | 11 | 10 |
| Questions with at least one right answer | 10 | 9 |
| Questions the material cannot answer, left unanswered | 10 of 10 | 10 of 10 |

So 6 of the 16 answers shown were wrong or beside the point. That is why the feature is marked experimental, never runs by itself, and always shows its source.

## Limits

- The questions and labels were written by an AI assistant, and the answers marked by it, strictly: a right idea with a wrong formula counts as wrong. Marks are in `results.json`.
- The label is one place per question. Other right places count as misses in the search test.
- An earlier version of the answer prompt was tried on some of the held-back questions before it was replaced. The shipped one was chosen on the other 26.
- The model is the open release of the one in Edge (Aion 1.0 Instruct 2.3B), run outside the browser. Chrome's model was not tested, nor was any of this on a student's laptop.
- 40 questions is a small test. The true share of right answers could be well above or below 10 in 16.

## Run

```bash
python3 benchmarks/retrieval/fetch.py /tmp/courses
```

```bash
node benchmarks/retrieval/prepare.mjs /tmp/courses
```

```bash
node --expose-gc benchmarks/retrieval/run.mjs /tmp/courses prompts
```

The answers need Python with `torch` and `transformers`, the model's files, and about 13 minutes:

```bash
python3 benchmarks/retrieval/answers.py /tmp/courses /path/to/model
```
