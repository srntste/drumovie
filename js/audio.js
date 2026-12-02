// 音声から「最初の一発（キックかスネア）」を見つける。音声そのものは加工しない（解析だけ）。
import { AudioBufferSink } from '../vendor/mediabunny.mjs';

export const HIT = {
  ANALYZE_SEC: 60,        // 先頭から何秒を調べるか
  HOP: 0.005,             // 解析の刻み（秒）
  LOW_HZ: 150,            // キック帯域（これ以下）
  MID_LO_HZ: 180,         // スネア帯域
  MID_HI_HZ: 2500,
  REL_THRESHOLD: 0.22,    // 大きい音（95パーセンタイル）に対するしきい値
  NOISE_MULT: 4,          // 無音部分の何倍でしきい値にするか
  DEFAULT_LEAD: 0.15,     // 一発の何秒前から始めるか（初期値）
  MAX_FILE_FOR_DECODE: 400e6, // WebAudio で丸ごと読む場合の上限
};

/** 先頭 maxSec 秒をモノラルで取り出す */
async function decodeMono(v, maxSec) {
  // 1) WebCodecs（mediabunny）
  try {
    if (v.input && typeof AudioDecoder !== 'undefined') {
      const at = await v.input.getPrimaryAudioTrack();
      if (at && await at.canDecode()) {
        const sink = new AudioBufferSink(at);
        const sr = at.sampleRate;
        const out = new Float32Array(Math.ceil(sr * maxSec) + sr);
        let len = 0;
        const t0 = await at.getFirstTimestamp();
        for await (const { buffer, timestamp } of sink.buffers(0, maxSec)) {
          const off = Math.max(0, Math.round((timestamp - t0) * sr));
          const n = Math.min(buffer.length, out.length - off);
          const chs = buffer.numberOfChannels;
          for (let c = 0; c < chs; c++) {
            const d = buffer.getChannelData(c);
            for (let i = 0; i < n; i++) out[off + i] += d[i] / chs;
          }
          len = Math.max(len, off + n);
        }
        if (len > 0) return { data: out.subarray(0, len), sampleRate: sr };
      }
    }
  } catch (e) {
    console.warn('WebCodecs での音声読み込みに失敗。WebAudio で読みます', e);
  }
  // 2) WebAudio
  if (v.file.size > HIT.MAX_FILE_FOR_DECODE) throw new Error('ファイルが大きすぎて音声を解析できません');
  const buf = await v.file.arrayBuffer();
  const AC = window.AudioContext || window.webkitAudioContext;
  const ac = new AC();
  try {
    const ab = await new Promise((res, rej) => ac.decodeAudioData(buf, res, rej));
    const sr = ab.sampleRate;
    const len = Math.min(ab.length, Math.ceil(sr * maxSec));
    const out = new Float32Array(len);
    for (let c = 0; c < ab.numberOfChannels; c++) {
      const d = ab.getChannelData(c);
      for (let i = 0; i < len; i++) out[i] += d[i] / ab.numberOfChannels;
    }
    return { data: out, sampleRate: sr };
  } finally {
    try { ac.close(); } catch { /* 無視 */ }
  }
}

function percentile(arr, p) {
  const a = Array.from(arr).sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.floor(a.length * p))] || 0;
}

/**
 * 最初の一発の時刻を返す。
 * @returns { time: 秒 | null, envelope: Float32Array, hop }
 */
export async function findFirstHit(v) {
  if (!v.hasAudio) return { time: null };
  const { data, sampleRate: sr } = await decodeMono(v, Math.min(HIT.ANALYZE_SEC, v.duration + 1));
  // 帯域ごとの音量（1次フィルタで十分）
  const aLow = Math.exp(-2 * Math.PI * HIT.LOW_HZ / sr);
  const aHp = Math.exp(-2 * Math.PI * HIT.MID_LO_HZ / sr);
  const aLp = Math.exp(-2 * Math.PI * HIT.MID_HI_HZ / sr);
  const hop = Math.max(1, Math.round(HIT.HOP * sr));
  const nFrames = Math.floor(data.length / hop);
  const env = new Float32Array(nFrames);
  let low = 0, hpPrevIn = 0, hpOut = 0, mid = 0;
  for (let f = 0; f < nFrames; f++) {
    let eL = 0, eM = 0;
    for (let i = f * hop, e = i + hop; i < e; i++) {
      const x = data[i];
      low = (1 - aLow) * x + aLow * low;
      hpOut = aHp * (hpOut + x - hpPrevIn); hpPrevIn = x;
      mid = (1 - aLp) * hpOut + aLp * mid;
      eL += low * low; eM += mid * mid;
    }
    env[f] = Math.sqrt(eL / hop) * 1.5 + Math.sqrt(eM / hop);
  }
  const p95 = percentile(env, 0.95);
  const noise = percentile(env, 0.1);
  const thr = Math.max(noise * HIT.NOISE_MULT, p95 * HIT.REL_THRESHOLD);
  let hit = -1;
  for (let f = 2; f < nFrames; f++) {
    if (env[f] > thr && env[f] - env[f - 2] > p95 * 0.05) { hit = f; break; }
  }
  if (hit < 0) return { time: null };
  // 立ち上がりの始まりまで戻る（最大 60ms）
  let s = hit;
  const floor = Math.max(noise * 2, thr * 0.3);
  while (s > 0 && hit - s < 0.06 / HIT.HOP && env[s - 1] > floor && env[s - 1] < env[s] + 1e-9) s--;
  return { time: s * hop / sr };
}
