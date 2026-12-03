// 1フレームの合成：映像の上に ぼかし → 曲名 を重ねる
import { drawBlur, visibleAt, drawSelection } from './blur.js';
import { drawSong, songBox, drawSongSelection } from './songtext.js';

/**
 * @param scene { regions, strength, song, style }
 * @param ui プレビュー用 { selectedId, songSelected, dpr }
 */
export function drawOverlay(ctx, fr, t, scene, ui = {}) {
  for (const rg of scene.regions) if (visibleAt(rg, t)) drawBlur(ctx, rg, t, fr, scene.strength);
  drawSong(ctx, fr, scene.song, scene.style);
  const rg = ui.selectedId != null && scene.regions.find((r) => r.id === ui.selectedId);
  if (rg && visibleAt(rg, t)) drawSelection(ctx, rg, t, fr, ui.dpr);
  const box = ui.songSelected && songBox(ctx, fr, scene.song, scene.style);
  if (box) drawSongSelection(ctx, box, ui.dpr);
}
