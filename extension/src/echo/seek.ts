/**
 * "Jump to this moment" (transcript hits, bookmarks): applied in the player once it is ready.
 * No imports, so the overlay controller can ask whether a jump is pending.
 */
let seekTimers: ReturnType<typeof setTimeout>[] = [];
/** Set while a requested jump is being applied, so the saved resume position does not override it. */
let pendingSeek: { lessonId: string; until: number } | null = null;

export function hasPendingSeek(lessonId: string): boolean {
  return !!pendingSeek && pendingSeek.lessonId === lessonId && Date.now() < pendingSeek.until;
}

const ready = () => Array.from(document.querySelectorAll('video')).filter((v) => Number.isFinite(v.duration) && v.duration > 0);

/**
 * Move every stream to `sec` once the player is ready. Checked again shortly afterwards, because a
 * freshly loaded player can restore its own position after ours.
 */
export function seekTo(lessonId: string, sec: number): void {
  seekTimers.forEach(clearTimeout);
  seekTimers = [];
  pendingSeek = { lessonId, until: Date.now() + 45_000 };
  const set = (videos: HTMLVideoElement[]) => {
    for (const v of videos) {
      try {
        v.currentTime = Math.min(sec, Math.max(0, v.duration - 1));
      } catch {
        /* not seekable yet */
      }
    }
  };
  let tries = 0;
  const attempt = () => {
    const videos = ready();
    if (!videos.length) {
      if (tries++ < 60) seekTimers.push(setTimeout(attempt, 500));
      return;
    }
    set(videos);
    pendingSeek = { lessonId, until: Date.now() + 3000 };
    seekTimers.push(
      setTimeout(() => {
        const off = ready().filter((v) => v.currentTime < sec - 2 || v.currentTime > sec + 15);
        set(off);
      }, 1800),
    );
  };
  attempt();
}

