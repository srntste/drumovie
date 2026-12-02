// 書き出し：1080×1920 MP4（H.264 + AAC）。
// 優先：WebCodecs + mediabunny（音声はできるだけそのままコピー）
// 代替：MediaRecorder（実時間再生しながら録画。音声は再エンコード）
import { Input, Output, BlobSource, BufferTarget, Mp4OutputFormat, ALL_FORMATS, Conversion, canEncodeVideo, canEncodeAudio } from '../vendor/mediabunny.mjs';
import { containRect, drawOverlay } from './render.js';

export const OUT_W = 1080, OUT_H = 1920;
export const VIDEO_BITRATE = 10_000_000;
export const AUDIO_BITRATE = 256_000;
// 再エンコードが必要なときに試すビットレート（端末のAACエンコーダが対応するものを使う）
const AUDIO_BITRATES = [256_000, 192_000, 160_000, 128_000];

async function pickAudioBitrate(track) {
  for (const bitrate of AUDIO_BITRATES) {
    try {
      if (await canEncodeAudio('aac', { bitrate, sampleRate: track.sampleRate, numberOfChannels: Math.min(2, track.numberOfChannels) })) return bitrate;
    } catch { /* 次へ */ }
  }
  return null;
}

export async function webCodecsAvailable() {
  try {
    if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') return false;
    return await canEncodeVideo('avc', { width: OUT_W, height: OUT_H });
  } catch { return false; }
}

function makeCanvas() {
  const c = document.createElement('canvas');
  c.width = OUT_W; c.height = OUT_H;
  return c;
}

/**
 * @param v 開いた動画
 * @param scene drawOverlay に渡すもの
 * @param opts { start, end, onProgress, signal }
 * @returns { blob, method, audio: 'copy'|'transcode'|'none'|'lost' }
 */
export async function exportVideo(v, scene, opts = {}) {
  if (v.canDecode && await webCodecsAvailable()) {
    try {
      return await exportWebCodecs(v, scene, opts);
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      console.warn('WebCodecs での書き出しに失敗。MediaRecorder に切り替えます', e);
    }
  }
  return await exportMediaRecorder(v, scene, opts);
}

async function exportWebCodecs(v, scene, { start = 0, end = null, onProgress, signal } = {}) {
  const canvas = makeCanvas();
  const ctx = canvas.getContext('2d');
  const input = new Input({ source: new BlobSource(v.file), formats: ALL_FORMATS });
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const trimStart = Math.max(0, start || 0);
  const conv = await Conversion.init({
    input, output,
    tracks: 'primary',
    trim: { start: trimStart, end: end || undefined },
    video: {
      codec: 'avc',
      bitrate: VIDEO_BITRATE,
      forceTranscode: true,
      allowTransformationMetadata: false,
      processedWidth: OUT_W,
      processedHeight: OUT_H,
      keyFrameInterval: 1,
      process: (sample) => {
        // 書き出し時刻 → 元動画の時刻
        const t = sample.timestamp + trimStart;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, OUT_W, OUT_H);
        sample.drawWithFit(ctx, { fit: 'contain' });
        const fr = containRect(sample.displayWidth, sample.displayHeight, OUT_W, OUT_H);
        drawOverlay(ctx, fr, t, scene);
        return canvas;
      },
    },
    // AAC ならそのままコピー（加工しない）。それ以外は高ビットレートで AAC に再エンコード
    audio: async (track) => {
      if (track.codec === 'aac') return { codec: 'aac' };
      const bitrate = await pickAudioBitrate(track);
      return bitrate ? { codec: 'aac', bitrate, numberOfChannels: Math.min(2, track.numberOfChannels) } : { codec: 'aac' };
    },
    showWarnings: false,
  });
  const lostAudio = conv.discardedTracks.some((d) => d.track.type === 'audio');
  const lostVideo = conv.discardedTracks.some((d) => d.track.type === 'video');
  if (lostVideo || !conv.isValid) throw new Error('映像を書き出せません: ' + conv.discardedTracks.map((d) => d.reason).join(','));
  // 音声が無くなるなら WebCodecs はやめて MediaRecorder に任せる
  if (lostAudio && v.hasAudio) throw new Error('音声を扱えません: ' + conv.discardedTracks.map((d) => d.reason).join(','));
  const audioCopied = v.hasAudio && v.audioCodec === 'aac';
  conv.onProgress = (p) => onProgress && onProgress(p);
  if (signal) signal.addEventListener('abort', () => conv.cancel(), { once: true });
  try {
    await conv.execute();
  } catch (e) {
    if (signal && signal.aborted) throw new DOMException('中止しました', 'AbortError');
    throw e;
  }
  const blob = new Blob([target.buffer], { type: 'video/mp4' });
  return { blob, method: 'webcodecs', audio: !v.hasAudio ? 'none' : (audioCopied ? 'copy' : 'transcode') };
}

function pickRecorderType() {
  const cands = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=h264,opus', 'video/webm'];
  for (const c of cands) if (window.MediaRecorder && MediaRecorder.isTypeSupported(c)) return c;
  return '';
}

async function exportMediaRecorder(v, scene, { start = 0, end = null, onProgress, signal } = {}) {
  if (!window.MediaRecorder) throw new Error('このブラウザでは書き出しできません');
  const canvas = makeCanvas();
  const ctx = canvas.getContext('2d');
  const el = document.createElement('video');
  el.src = v.url; el.playsInline = true; el.muted = false; el.preload = 'auto';
  el.style.cssText = 'position:fixed;left:-9999px;width:2px;height:2px;';
  document.body.appendChild(el);
  await new Promise((r) => { el.onloadeddata = r; el.load(); });
  if (Math.abs(el.currentTime - start) > 0.001) {
    await new Promise((r) => { el.onseeked = r; el.currentTime = start; setTimeout(r, 3000); });
  }

  const stream = canvas.captureStream(30);
  const ac = new (window.AudioContext || window.webkitAudioContext)();
  const srcNode = ac.createMediaElementSource(el);
  const dest = ac.createMediaStreamDestination();
  srcNode.connect(dest); // スピーカーには流さない
  dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));

  const mime = pickRecorderType();
  const rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: VIDEO_BITRATE, audioBitsPerSecond: AUDIO_BITRATE });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopAt = end || v.duration;
  const draw = () => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, OUT_W, OUT_H);
    const fr = containRect(el.videoWidth, el.videoHeight, OUT_W, OUT_H);
    ctx.drawImage(el, fr.x, fr.y, fr.w, fr.h);
    drawOverlay(ctx, fr, el.currentTime, scene);
  };
  draw();
  const done = new Promise((resolve) => { rec.onstop = resolve; });
  rec.start(1000);
  await ac.resume();
  await el.play();
  await new Promise((resolve) => {
    const tick = () => {
      if (signal && signal.aborted) return resolve();
      draw();
      onProgress && onProgress(Math.min(1, (el.currentTime - start) / Math.max(0.01, stopAt - start)));
      if (el.ended || el.currentTime >= stopAt) return resolve();
      if (el.requestVideoFrameCallback) el.requestVideoFrameCallback(tick); else requestAnimationFrame(tick);
    };
    tick();
  });
  el.pause();
  rec.stop();
  await done;
  try { ac.close(); } catch { /* 無視 */ }
  el.remove();
  if (signal && signal.aborted) throw new DOMException('中止しました', 'AbortError');
  const type = (mime || 'video/mp4').split(';')[0];
  return { blob: new Blob(chunks, { type }), method: 'mediarecorder', audio: 'transcode' };
}

/** 共有（iPhone の共有メニュー → TikTok）。できなければ保存 */
export async function shareOrSave(blob, name) {
  const ext = blob.type.includes('webm') ? 'webm' : 'mp4';
  const file = new File([blob], `${name}.${ext}`, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (e) {
      if (e && e.name === 'AbortError') return 'canceled';
      console.warn('共有に失敗。保存に切り替えます', e);
    }
  }
  saveFile(file);
  return 'saved';
}

export function saveFile(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 60_000);
}
