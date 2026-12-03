// 動画を開く（端末内のみ）
import { Input, BlobSource, ALL_FORMATS } from '../vendor/mediabunny.mjs';

export async function openVideo(file, videoEl) {
  if (videoEl.src) URL.revokeObjectURL(videoEl.src);
  videoEl.src = URL.createObjectURL(file);
  await new Promise((res, rej) => {
    videoEl.onloadeddata = res;
    videoEl.onerror = () => rej(new Error('この動画は読み込めませんでした'));
    videoEl.load();
  });
  const v = { file, width: videoEl.videoWidth, height: videoEl.videoHeight, duration: videoEl.duration, fps: 30, input: null, audio: null };
  try {
    v.input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    const track = await v.input.getPrimaryVideoTrack();
    v.audio = await v.input.getPrimaryAudioTrack();
    const st = await track.computePacketStats(100);
    if (st.averagePacketRate > 1) v.fps = st.averagePacketRate;
  } catch (e) {
    console.warn(e); // fps が分からなくても 30 とみなして続ける
  }
  return v;
}
