/**
 * Where a lecturer states a definition or a theorem, starts a proof or starts an example, from the words of the
 * transcript. Only wording that introduces one counts ("let's prove", "the following theorem"), not every mention.
 * Speech is messy, so these are places worth looking at, never a promise: the sentence is always shown with them.
 */
import type { TranscriptCue } from './transcripts';

export type LandmarkKind = 'definition' | 'theorem' | 'proof' | 'example';

export interface Landmark {
  kind: LandmarkKind;
  /** Recording seconds of the caption line the sentence starts in. */
  sec: number;
  /** The sentence, as it was said. */
  text: string;
}

const RESULT = '(?:theorem|lemma|proposition|corollary|claim)';
const ORDER = '(?:first|second|third|next|last|final|main|key|big|important|simple|quick|little|small|new|another|other|more|useful|basic|classic)';

/** Talk about something stated before, or about the proof as a thing: never an introduction. */
const NOT_NEW =
  /\b(?:last time|last week|last lecture|next time|next week|next lecture|tomorrow|assignment|yesterday|previous(?:ly)?|earlier|a (?:minute|moment|while) ago|already|as we (?:saw|proved|said)|we(?:'ve| have)? (?:just )?(?:proved|proven|saw|seen|showed|shown)|recall|remember|(?:not|n't) (?:going to |gonna |really |actually )?(?:prove|do|give|write|go)|won't prove|(?:end|rest|heart|part|idea|details?|statement|conclusion) of (?:the|this|that|my|our) (?:proof|theorem|claim)|(?:finish|complete|conclude)[sd]?(?:es)? the proof|if (?:you|we|i) (?:want|wanted|had|were) to|by (?:the |this |that )?(?:\w+ ){0,3}(?:theorem|lemma|proposition|corollary|definition)|(?:use|using|apply|applying|from|why is|satisf\w+) (?:the|this|that) (?:\w+ ){0,3}(?:theorem|lemma|proposition|corollary|definition)|in a (?:minute|moment|bit|second)|need to state|proof of (?:the|this) (?:\w+ ){0,2}theorem,|exercise|homework|how (?:we|you|i|to)(?:'re going to)? (?:prove|define)|why (?:do|did|is|are)|when(?:ever)? you|would be to|you (?:can|could|should|will|might) (?:try|prove|show|check|do))\b/i;

const RULES: [LandmarkKind, RegExp][] = [
  // "Theorem 3 says" / "the following theorem" / "Our next lemma"
  ['theorem', new RegExp(`^(?:(?:so|and|now|ok|okay|all right|right|well|good|then),? )*(?:the |our |a |an )?(?:${ORDER} )?${RESULT}(?: (?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten))?(?:[.:,]|--| is\\b| says\\b| states\\b| that\\b|$)`, 'i')],
  ['theorem', new RegExp(`\\b(?:following|(?:the|our|this|a|an|one) ${ORDER}|(?:here's|here is|have|get|state|write|write down|introduce|is) (?:the|a|an|our)) (?:\\w+ ){0,2}${RESULT}\\b`, 'i')],
  ['theorem', new RegExp(`\\b(?:call|name) (?:this|it|that) (?:the |a |our )?(?:\\w+ ){0,2}${RESULT}\\b`, 'i')],
  // "Proof." / "So here's the proof" / "Let's prove this" / "To prove this, let..."
  ['proof', /^(?:(?:so|and|now|ok|okay|all right|right|well|good|then),? )*(?:the )?proof(?: of [^.?!]{1,60})?(?:[.:,]|--| is\b| by\b|$)/i],
  ['proof', /\b(?:let's|let us|let me|we'll|we will|i'll|i will|(?:i'm|i am|we're|we are) (?:now )?going to) (?:now |just |quickly |briefly |first |actually |try to |try and |go ahead and |also |start by )*(?:prove|(?:do|give|see|write|start|begin|sketch)(?: you| down| out| with)? (?:the|a|this|its|that) (?:\w+ ){0,2}proof)\b/i],
  ['proof', /\b(?:here's|here is|what's|what is|how does|this is) (?:the|a|our) (?:\w+ )?proof\b/i],
  // "Definition." / "We say f is continuous if" / "Let me define"
  ['definition', /^(?:(?:so|and|now|ok|okay|all right|right|well|good|then),? )*(?:the |our |a |an )?(?:\w+ )?definition(?: of [^.?!]{1,60})?(?:[.:,]|--| is\b|$)/i],
  ['definition', /\b(?:following|here's|here is|have|state|write down|make|give(?: you)?|need|another|(?:first|next|last|main|new)) (?:the |a |an |this |our |following |new |formal |precise |first |next )*definition\b/i],
  ['definition', /\b(?:we|we'll|i'll) (?:then |also |now |will )?(?:say|call)(?: that)? (?!it |this |that ).{3,160}\b(?:if|when)\b/i],
  ['definition', /\b(?:let me|let's|i'll|we'll|i'm going to|we're going to|i want to|we) (?:now |first |also |just )?define\b/i],
  ['definition', /\b(?:is|are) (?:(?:called|said to be)(?! (?:the )?(?:\w+ ){0,3}(?:theorem|method|test|lemma|principle|property)\b)|defined (?:to be|as|by))\b/i],
  // "Let's do an example" / "First example"
  ['example', /^(?:(?:so|and|now|ok|okay|all right|right|well|good|then),? )*(?:(?:the|our|an|one|a) )?(?!for )(?:\w+ )?(?:non-)?examples?(?: (?:\d+|one|two|three|four))?(?:[.:,]|--| is\b|$)/i],
  ['example', /\b(?:let's|let me|we'll|i'll|here's|here is|what's|what is|here are|i'm going to|we're going to) (?:\w+ ){0,5}(?:non-)?examples?\b/i],
];

/** One of a kind is not named again for this long: a lecturer says "let's prove this" more than once per proof. */
const AGAIN_SEC = 75;
const MAX_TEXT = 200;
/** "So let's give the proof." says nothing on its own, so what follows is shown with it up to about this length. */
const MIN_TEXT = 90;
const NEXT_SEC = 40;

/** Sentences with the second each one starts at. Captions without full stops stay one line each. */
function sentencesOf(cues: readonly TranscriptCue[]): { sec: number; text: string }[] {
  const out: { sec: number; text: string }[] = [];
  const punctuated = cues.some((c) => /[.!?]$/.test(c.text));
  let cur: { sec: number; text: string } | undefined;
  for (const c of cues) {
    for (const part of c.text.split(/(?<=[.!?])\s+/)) {
      const text = part.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      if (cur) cur.text += ` ${text}`;
      else out.push((cur = { sec: c.start, text }));
      if (/[.!?]$/.test(text) || !punctuated || cur.text.length > 600) cur = undefined;
    }
  }
  return out;
}

export function landmarkOf(sentence: string): LandmarkKind | undefined {
  if (NOT_NEW.test(sentence)) return undefined;
  return RULES.find(([, re]) => re.test(sentence))?.[0];
}

/** The definitions, theorems, proofs and examples a lecture seems to have, in order. */
export function landmarksOf(cues: readonly TranscriptCue[]): Landmark[] {
  const out: Landmark[] = [];
  const last: Partial<Record<LandmarkKind, number>> = {};
  const all = sentencesOf(cues);
  all.forEach((s, i) => {
    const kind = landmarkOf(s.text);
    if (!kind) return;
    if (last[kind] !== undefined && s.sec - last[kind]! < AGAIN_SEC) return;
    last[kind] = s.sec;
    let text = s.text;
    for (let k = i + 1; k < all.length && text.length < MIN_TEXT && all[k].sec - s.sec <= NEXT_SEC && !landmarkOf(all[k].text); k++) text += ` ${all[k].text}`;
    out.push({ kind, sec: s.sec, text: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT).replace(/\s+\S*$/, '')}…` : text });
  });
  return out;
}
