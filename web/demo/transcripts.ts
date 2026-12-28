/**
 * Made-up transcripts for a few of the demo's lectures, written for it. No real lecture or lecturer.
 * "Compactness I" follows the slides every demo lecture plays (demo/fixtures/build.mjs), step by step.
 */
import type { TranscriptCue, TranscriptRecord } from '../../core/src/transcripts';
import { lessonIdOf } from './links';

const LENGTH = 50 * 60;

/** One entry per line on the slides. The slides share the 50 minutes out evenly, and so does this. */
const COMPACTNESS: string[] = [
  "Right, let's make a start. This is the first of two lectures on compactness. It's probably the idea you'll use most in the rest of the module. | If it feels strange today, that's normal. The definition looks like it's about nothing at all, and then it does everything.",
  "So three things today: what a cover is, what a subcover is, and why having finitely many of something helps so much. | Finite is the word to listen for. Every proof today has a moment where infinitely many turns into finitely many, and then we take a minimum or a maximum.",
  "An open cover of K is just a family of open sets whose union contains K. | They can overlap, there can be uncountably many of them, and they can stick out over the edge. We don't mind.",
  "A subcover keeps some of those sets and throws the rest away, and it still has to cover K. | You don't get to shrink the sets or swap them for nicer ones. You can only leave some out.",
  "And here's the definition. K is compact if every open cover has a finite subcover. | Read the word every carefully. It isn't enough to find one cover with a finite subcover, because the whole space is always a cover on its own.",
  "First example. Take the open interval from zero to one, and cover it with the sets U n, which run from one over n up to one. | Every point in the interval is bigger than one over n for some n, so this really is a cover.",
  "Now choose finitely many of them. One has the biggest n, and it contains all the others. | So your finite choice only reaches down to one over that n, and it misses everything closer to zero.",
  "So the open interval is not compact. One bad cover is enough to show that. | The problem is at zero, a point that isn't in the set. Hold on to that picture, because the next proof is about exactly that.",
  "Claim: a compact set in a metric space is closed. Take a point x outside K. For each y in K, let r y be half the distance from x to y. | That's positive, because x isn't in K. The half is there so that a ball round x and a ball round y can't meet.",
  "The balls round each y cover K, because each y is in its own ball. K is compact, so keep finitely many of them. | This is that moment. We had one radius for every point of K, and now we have a list we can write down.",
  "Let r be the smallest of those finitely many radii. It's positive, because it's a minimum of finitely many positive numbers. | The ball of radius r round x misses every ball we kept, so it misses K. So the complement of K is open, and K is closed.",
  "Next, compact sets are bounded. Fix any point x and look at the balls of radius one, two, three, and so on, all centred at x. | Every point is some finite distance from x, so these balls cover the whole space, and K with it.",
  "Finitely many of them cover K, and they sit inside each other, so the biggest one does the job. | That says K is inside a ball of radius N, which is what bounded means. Closed and bounded, both from the same trick.",
  "Now continuous maps. Let f go from K to Y, with K compact and f continuous. I want to know about the image. | People often guess that open sets go forwards. They don't. For a continuous map, open sets come back.",
  "So take an open cover of the image, and pull each set back through f. The preimages are open, because f is continuous, and they cover K. | Everything in K lands somewhere in the image, and that somewhere is covered.",
  "Finitely many of the preimages cover K, so the matching sets cover the image. The image of a compact set is compact. | It's worth being able to write that out without looking. It's three lines, and it comes up all the time.",
  "Here's what you get for it. Let f be a continuous real function on a compact set K that isn't empty. | You met this at school for a closed interval, and you were probably told to believe it.",
  "The image of K is compact, so by what we did ten minutes ago it's closed and bounded. | Bounded means it has a supremum. Closed means the supremum is in the set.",
  "So the supremum is a value of f. That is the extreme value theorem: f has a maximum, and by the same argument a minimum. | Notice we never drew a graph and never took a derivative.",
  "Let me sum up. Compact implies closed and bounded, in any metric space. | The other direction is true in R n, and false in general. The closed unit ball in an infinite-dimensional space is the usual warning.",
  "Continuous maps keep compactness. They don't keep closed, and they don't keep bounded, not on their own. | If you want a quick check, take one over x on the open interval from zero to one.",
  "Next time we'll do it all again with sequences, and prove the converse in R n, which is the Heine-Borel theorem. | Have a go at the first three questions on sheet five before then. That's everything, thank you.",
];

/** "minute:second text". The bookmark and the note in the demo data sit at 21:50, the "confused" mark at 27:00. */
const TOTAL_BOUNDEDNESS = `
0:20 Good morning. Last time we defined totally bounded. Today we use it, and by the end you'll see why it's half of compactness.
2:05 A quick reminder. A space is totally bounded if, for every epsilon bigger than zero, finitely many balls of radius epsilon cover it.
3:40 The order matters. You give me the epsilon first, and then I choose the balls. A smaller epsilon can need a lot more of them.
5:30 Totally bounded implies bounded. Take epsilon to be one, and you have finitely many balls of radius one, so nothing is very far from anything else.
7:45 The other way round fails. Take infinitely many points, all at distance one from each other. That's bounded, because the whole thing fits in a ball of radius two.
9:10 But try to cover it with balls of radius a half. Each ball contains one point, so you'd need infinitely many. Bounded, and not totally bounded.
11:30 In R n you never see the difference, because a bounded set fits in a box, and you can cut a box into finitely many small boxes.
14:00 Here is the main theorem for today. In a totally bounded space, every sequence has a Cauchy subsequence.
16:10 Take a sequence, and cover the space with finitely many balls of radius one. Infinitely many terms, finitely many balls, so one ball contains infinitely many of the terms.
18:20 Keep those terms and throw the rest away. Now do it again with balls of radius a half, then a third, and so on, always inside what you kept before.
20:05 Then take the diagonal: the first term from the first list, the second from the second list. From the nth one onwards they all sit in one ball of radius one over n, so the sequence is Cauchy.
21:50 Now add completeness. If the space is also complete, that Cauchy subsequence converges. So every sequence has a convergent subsequence, and that is what we call sequentially compact.
24:15 Write that down in a box. Complete and totally bounded gives sequentially compact, and the converse is true as well.
27:00 Somebody asked why we need finitely many balls for every radius, and not just for one. Look at where the proof used it. At step n we needed balls of radius one over n, so one radius isn't enough.
29:20 With only radius one you'd get infinitely many terms within distance two of each other. That's nice, and it doesn't make anything Cauchy.
32:40 Let's do an example. The rational numbers between zero and one are totally bounded, because they're inside a totally bounded set.
34:30 They aren't complete. A sequence of rationals heading for one over root two is Cauchy, and it has nowhere to land.
37:15 So you need both halves. Total boundedness stops a sequence spreading out, and completeness makes sure there's a point waiting at the end.
41:00 One more fact, which you'll need on the sheet. A subset of a totally bounded space is totally bounded. The balls might be centred outside the subset, so start with half the radius and move the centres.
45:30 Next lecture we come at the same idea from open covers. It looks completely different, and in a metric space it turns out to be the same thing.
47:50 That's a good place to stop. The notes for chapter five are up, and I'd read section five point four before you try question five.
`;

const SYLOW_ONE = `
0:15 Okay, welcome back. Sylow theorems, part one. Lagrange tells us which orders a subgroup could have. Today we find some that really exist.
2:30 Remember Lagrange: if H is a subgroup of a finite group G, the order of H divides the order of G. The converse is false. The alternating group on four letters has order twelve and no subgroup of order six.
5:20 So we ask for less. Write the order of G as p to the power a times m, where the prime p doesn't divide m. A Sylow p-subgroup is a subgroup of order p to the a.
7:40 The first Sylow theorem says there always is one. That's the converse of Lagrange, for the biggest power of each prime.
10:15 The proof is a group action, like most good proofs in this module. Let G act on its subsets of size p to the a by multiplying on the left.
12:50 The number of those subsets is a binomial coefficient, and the thing to check is that p doesn't divide it.
15:05 Now count Sylow subgroups. This is the part you'll use in problems. Write n p for how many Sylow p-subgroups there are.
17:30 The third theorem says that n p divides m, and that n p is one more than a multiple of p. Two conditions, and between them they usually leave very few options.
20:45 The second theorem says any two of them are conjugate. So if there is only one, conjugating it gives it back, and that means it's normal.
24:10 That's the trick for the whole topic. If you can force n p to be one, you've found a normal subgroup.
27:30 Example. A group of order fifteen. For p equal to five, n five divides three and is one more than a multiple of five. So it's one.
30:20 For p equal to three, n three divides five and is one more than a multiple of three. One works. Five doesn't, because five is two more than a multiple of three. So it's one again.
33:00 Two normal subgroups, of orders three and five, meeting only in the identity. So G is their product, and every group of order fifteen is cyclic.
36:40 Before you ask, this doesn't work for every order. For order six, n two could be one or three, and both really happen.
40:15 Next time: groups of order p q, and why no group of order thirty is simple.
43:00 For the sheet, always start by writing down the two conditions on n p. Then list the options, and only then think.
`;

const SYLOW_TWO = `
0:20 Right, part two. Last time we had the three theorems and one example. Today is all about using them.
2:15 Let's do order p q, with p less than q, both prime. How many Sylow q-subgroups? The number divides p, and it's one more than a multiple of q.
4:40 It divides p, so it's one or p. But p is smaller than q, so p can't be one more than a multiple of q. So there's exactly one, and it's normal.
7:30 That already tells you that no group of order p q is simple. We didn't look at a single element.
10:00 What about p? The number of Sylow p-subgroups is one or q. It can only be q if q is one more than a multiple of p.
12:25 So if p doesn't divide q minus one, both subgroups are normal and the group is cyclic. That's what happened with fifteen.
15:10 If p does divide q minus one, there's a second group, and it isn't abelian. Order six gives you the symmetric group on three letters.
18:00 Now the one I promised. No group of order thirty is simple. Suppose G is simple with order thirty, and let's look for a contradiction.
21:00 This is a counting argument. The number of Sylow five-subgroups is one or six. It isn't one, because G is simple, so it's six.
23:45 Two different subgroups of order five only share the identity. So six of them give you six times four, which is twenty-four elements of order five.
26:30 Now p equal to three. The options are one and ten. Again it isn't one, so there are ten, and they give you twenty elements of order three.
29:10 Twenty-four and twenty is forty-four, and the group only has thirty elements. So G can't be simple.
32:20 Counting elements like that works when the Sylow subgroups have prime order. If the order is p squared they can overlap in more than the identity, so be careful.
35:40 Order twelve is a good one to try. Show that one of the two Sylow numbers has to be one.
39:00 Here's a hint. If there are four Sylow three-subgroups, that uses up eight elements. How many are left, and what could they be?
42:30 So the method is: write the conditions, list the options, and if none of them is one, count elements.
46:00 Next week we start rings. Finish sheet six first, and come to the support class if question four isn't working.
`;

const cue = (start: number, end: number, text: string): TranscriptCue => ({ start, end, text });

function timed(text: string): TranscriptCue[] {
  const lines = text.trim().split('\n').map((l) => {
    const [, m, s, words] = /^(\d+):(\d\d) (.+)$/.exec(l)!;
    return { at: Number(m) * 60 + Number(s), words };
  });
  // About 150 words a minute, as people talk.
  return lines.map((l) => cue(l.at, l.at + Math.round(l.words.split(' ').length / 2.5), l.words));
}

function onSlides(steps: string[]): TranscriptCue[] {
  const each = LENGTH / steps.length;
  return steps.flatMap((step, i) => {
    let at = Math.round(i * each + 4);
    return step.split(' | ').map((words) => cue(at, (at += Math.round(words.split(' ').length / 2.5)), words));
  });
}

export const DEMO_TRANSCRIPTS: Record<string, TranscriptCue[]> = {
  'demo-m1-l14': timed(TOTAL_BOUNDEDNESS),
  'demo-m1-l15': onSlides(COMPACTNESS),
  'demo-m2-l17': timed(SYLOW_ONE),
  'demo-m2-l18': timed(SYLOW_TWO),
};

export const startTranscripts = (now: string): TranscriptRecord[] =>
  Object.entries(DEMO_TRANSCRIPTS).map(([id, cues]) => ({ lessonId: lessonIdOf(id), status: 'ok', cues, fetchedAt: now }));
