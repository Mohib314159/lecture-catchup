/** Where the lecture picture is on screen: the video elements without the black bars inside them. */
export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** The picture inside a <video> box that keeps its shape ("object-fit: contain", which is what players use). */
export function pictureIn(box: Box, videoWidth: number, videoHeight: number): Box {
  const w = box.right - box.left;
  const h = box.bottom - box.top;
  if (!(videoWidth > 0 && videoHeight > 0 && w > 0 && h > 0)) return box;
  const scale = Math.min(w / videoWidth, h / videoHeight);
  const x = (w - videoWidth * scale) / 2;
  const y = (h - videoHeight * scale) / 2;
  return { left: box.left + x, right: box.right - x, top: box.top + y, bottom: box.bottom - y };
}

/** All visible pictures together (Echo360 can show the board and the slides side by side), and where the player starts. */
export function pictureRect(): (Box & { playerTop: number }) | null {
  const boxes = Array.from(document.querySelectorAll('video'))
    .map((v) => ({ v, r: v.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 40 && r.height > 40)
    .map(({ v, r }) => ({ ...pictureIn(r, v.videoWidth, v.videoHeight), playerTop: r.top }));
  if (!boxes.length) return null;
  return {
    left: Math.min(...boxes.map((b) => b.left)),
    right: Math.max(...boxes.map((b) => b.right)),
    top: Math.min(...boxes.map((b) => b.top)),
    bottom: Math.max(...boxes.map((b) => b.bottom)),
    playerTop: Math.min(...boxes.map((b) => b.playerTop)),
  };
}
