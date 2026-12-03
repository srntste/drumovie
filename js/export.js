// 書き出し：1080×1920 MP4（H.264 + AAC）。音声は AAC ならそのままコピー。
import { Input, Output, BlobSource, BufferTarget, Mp4OutputFormat, ALL_FORMATS, Conversion } from '../vendor/mediabunny.mjs';
import { drawOverlay } from './render.js';

const W = 1080, H = 1920;

/** @returns Blob（video/mp4） */
export async function exportVideo(file, scene, { start = 0, onProgress, signal } = {}) {
  if (typeof VideoEncoder === 'undefined') throw new Error('このブラウザは書き出しに対応していません（iOS 17 以降の Safari で使ってください）');
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const target = new BufferTarget();
  const conv = await Conversion.init({
    input: new Input({ source: new BlobSource(file), formats: ALL_FORMATS }),
    output: new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target }),
    tracks: 'primary',
    trim: { start },
    video: {
      codec: 'avc',
      bitrate: 10_000_000,
      forceTranscode: true,
      allowTransformationMetadata: false,
      processedWidth: W,
      processedHeight: H,
      keyFrameInterval: 1,
      process: (sample) => {
        const s = Math.min(W / sample.displayWidth, H / sample.displayHeight);
        const w = sample.displayWidth * s, h = sample.displayHeight * s;
        const fr = { x: (W - w) / 2, y: (H - h) / 2, w, h };
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, W, H);
        sample.drawWithFit(ctx, { fit: 'contain' });
        drawOverlay(ctx, fr, sample.timestamp + start, scene); // 書き出しの時刻 + 頭出し = 元動画の時刻
        return canvas;
      },
    },
    audio: (track) => (track.codec === 'aac' ? { codec: 'aac' } : { codec: 'aac', numberOfChannels: Math.min(2, track.numberOfChannels) }),
    showWarnings: false,
  });
  if (!conv.isValid || conv.discardedTracks.length) {
    throw new Error('この動画は書き出せません（' + conv.discardedTracks.map((d) => d.reason).join(', ') + '）');
  }
  conv.onProgress = onProgress;
  signal.addEventListener('abort', () => conv.cancel(), { once: true });
  try {
    await conv.execute();
  } catch (e) {
    if (signal.aborted) throw new DOMException('中止', 'AbortError');
    throw e;
  }
  return new Blob([target.buffer], { type: 'video/mp4' });
}

/** iPhone の共有メニュー（TikTok・写真に保存など）。共有できない環境ではダウンロード */
export async function share(blob, name) {
  const file = new File([blob], `${name}.mp4`, { type: 'video/mp4' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
