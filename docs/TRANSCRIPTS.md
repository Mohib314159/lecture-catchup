# Lecture transcripts

Opt-in ("Save lecture transcripts on this device", off by default). Transcripts stay in the browser's
IndexedDB (`catchup-transcripts`), are never uploaded, and are not part of backups.

## What Echo360 exposes (investigation)

Nothing here has been run against Warwick's Echo360 yet. Sources are third-party tools' code
(soraxas/echo360, read only) and this extension's existing Echo360 access.

| Item | Status |
| --- | --- |
| `GET /api/ui/echoplayer/lessons/{lessonId}/medias/{mediaId}/transcript` (same origin, session cookies) | Reported by soraxas/echo360. Unverified on Warwick. |
| `mediaId` embedded in the classroom page's player config, as (escaped) JSON | Reported by soraxas/echo360, which reads it after the page has rendered. Unverified whether the raw HTML holds it. |
| Response is JSON with a list of cues somewhere inside, e.g. `data.contentJSON.cues[]` with `content` | Reported. Time field names (`startMs`/`endMs`) are a guess; seconds, clock strings and VTT/SRT are also accepted. |
| `https://captions.*/….vtt` URL in the player config | Reported. Not used: another host, probably signed, and we add no hosts and keep no signed URLs. |
| Which lectures have transcripts | Depends on the lecture; some have none. |

## How it works

1. With the setting on, opening a lesson asks the service worker whether it is already stored, then
   fetches the transcript from the Echo360 page itself. The media id comes from the player's own
   requests, the page, or the classroom HTML.
2. "Fetch transcript" (a lecture's menu) does the same through the study tab, or a temporary
   background tab on the course page. If the media id cannot be read without the player, it says to
   open the lecture.
3. The service worker is the only writer. It checks the setting, and that a content script is saving
   its own page's lesson.
4. "No transcript" answers are remembered for a week. Errors are not remembered.
5. Search (keyword, all words or a "quoted phrase") runs locally. A hit opens the lecture at that time.
   "possible definition/theorem/proof/lemma" only means the word was said.

## To verify on a real account

- Open a lecture with captions, with the setting on; check Settings shows 1 lecture.
- Note whether "Fetch transcript" works on a lecture not opened yet (media id in raw HTML).
- Check that timestamps match the video (units), and that a search hit jumps correctly.

Check your university's policy on keeping personal copies of lecture material before using this.
