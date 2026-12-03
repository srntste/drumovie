// 音声から「最初の一発（キックかスネア）」の時刻を探す。解析するだけで音声は加工しない。
import { AudioBufferSink } from '../vendor/mediabunny.mjs';

const ANALYZE_SEC = 60;   // 先頭から何秒を調べるか
const HOP = 0.005;        // 解析の刻み（秒）
export const LEAD = 0.15; // 一発の何秒前から始めるか

/** 先頭 maxSec 秒をモノラルで取り出す */
async function decodeMono(v, maxSec) {
  const at = v.audio;
  if (typeof AudioDecoder !== 'undefined' && await at.canDecode()) {
    const sr = at.sampleRate;
    const out = new Float32Array(Math.ceil(sr * (maxSec + 1)));
    const t0 = await at.getFirstTimestamp();
    let len = 0;
    for await (const { buffer, timestamp } of new AudioBufferSink(at).buffers(0, maxSec)) {
      const off = Math.max(0, Math.round((timestamp - t0) * sr));
      const n = Math.min(buffer.length, out.length - off);
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const d = buffer.getChannelData(c);
        for (let i = 0; i < n; i++) out[off + i] += d[i];
      }
      len = Math.max(len, off + n);
    }
    return { data: out.subarray(0, len), sr };
  }
  // AudioDecoder が無い端末は WebAudio で読む
  const ac = new AudioContext();
  try {
    const ab = await ac.decodeAudioData(await v.file.arrayBuffer());
    const len = Math.min(ab.length, Math.ceil(ab.sampleRate * maxSec));
    const out = new Float32Array(len);
    for (let c = 0; c < ab.numberOfChannels; c++) {
      const d = ab.getChannelData(c);
      for (let i = 0; i < len; i++) out[i] += d[i];
    }
    return { data: out, sr: ab.sampleRate };
  } finally {
    ac.close();
  }
}

const percentile = (arr, p) => {
  const a = Float32Array.from(arr).sort();
  return a[Math.min(a.length - 1, Math.floor(a.length * p))] || 0;
};

/** 最初の一発の時刻（秒）。見つからなければ null */
export async function findFirstHit(v) {
  if (!v.audio) return null;
  const { data, sr } = await decodeMono(v, Math.min(ANALYZE_SEC, v.duration + 1));
  // キック帯域（〜150Hz）とスネア帯域（180〜2500Hz）の音量
  const aLow = Math.exp(-2 * Math.PI * 150 / sr);
  const aHp = Math.exp(-2 * Math.PI * 180 / sr);
  const aLp = Math.exp(-2 * Math.PI * 2500 / sr);
  const hop = Math.max(1, Math.round(HOP * sr));
  const nFrames = Math.floor(data.length / hop);
  const env = new Float32Array(nFrames);
  let low = 0, hpIn = 0, hp = 0, mid = 0;
  for (let f = 0; f < nFrames; f++) {
    let eL = 0, eM = 0;
    for (let i = f * hop, e = i + hop; i < e; i++) {
      const x = data[i];
      low = (1 - aLow) * x + aLow * low;
      hp = aHp * (hp + x - hpIn); hpIn = x;
      mid = (1 - aLp) * hp + aLp * mid;
      eL += low * low; eM += mid * mid;
    }
    env[f] = Math.sqrt(eL / hop) * 1.5 + Math.sqrt(eM / hop);
  }
  const p95 = percentile(env, 0.95), noise = percentile(env, 0.1);
  const thr = Math.max(noise * 4, p95 * 0.22);
  let hit = -1;
  for (let f = 2; f < nFrames; f++) {
    if (env[f] > thr && env[f] - env[f - 2] > p95 * 0.05) { hit = f; break; }
  }
  if (hit < 0) return null;
  // 立ち上がりの始まりまで戻る（最大 60ms）
  let s = hit;
  const floor = Math.max(noise * 2, thr * 0.3);
  while (s > 0 && hit - s < 0.06 / HOP && env[s - 1] > floor && env[s - 1] < env[s] + 1e-9) s--;
  return s * hop / sr;
}
