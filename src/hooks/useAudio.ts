import { useCallback, useEffect, useRef, useState } from 'react';
import type { AudioFile } from '../desktop';
export type { AudioFile } from '../desktop';

export function useAudio(report: (message: string) => void) {
  const element = useRef<HTMLAudioElement>(null);
  const [file, setFile] = useState<AudioFile | null>(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [rate, setRate] = useState(1);
  const [volume, setVolume] = useState(0.8);
  const settings = useRef({ rate, volume });
  useEffect(() => { settings.current = { rate, volume }; }, [rate, volume]);

  useEffect(() => {
    const audio = element.current;
    if (!audio) return;
    let frame = 0;
    const sample = () => {
      setTime(audio.currentTime);
      if (!audio.paused) frame = requestAnimationFrame(sample);
    };
    const play = () => { setPlaying(true); cancelAnimationFrame(frame); sample(); };
    const pause = () => { setPlaying(false); cancelAnimationFrame(frame); setTime(audio.currentTime); };
    const progress = () => { setTime(audio.currentTime); };
    const metadata = () => {
      if (audio.readyState < HTMLMediaElement.HAVE_METADATA) return;
      const valid = Number.isFinite(audio.duration) && audio.duration > 0;
      setDuration(valid ? audio.duration : 0);
      setReady(valid);
      audio.playbackRate = settings.current.rate;
      audio.volume = settings.current.volume;
      if (!valid) report('音訊未提供可用的播放長度。第一版僅支援可定位的本機音訊，請選擇其他檔案。');
    };
    const failed = () => {
      setReady(false);
      setPlaying(false);
      cancelAnimationFrame(frame);
      report('音訊無法播放，檔案可能已移動、損毀，或目前解碼器不支援此格式。請改選音訊；MP3、WAV 通常有較好的相容性。');
    };
    const events: [string, EventListener][] = [
      ['play', play], ['pause', pause], ['ended', pause], ['timeupdate', progress],
      ['loadedmetadata', metadata], ['durationchange', metadata], ['error', failed]
    ];
    for (const [name, handler] of events) audio.addEventListener(name, handler);
    return () => {
      cancelAnimationFrame(frame);
      for (const [name, handler] of events) audio.removeEventListener(name, handler);
      audio.pause();
    };
  }, [report]);

  useEffect(() => { if (element.current) element.current.playbackRate = rate; }, [rate, file]);
  useEffect(() => { if (element.current) element.current.volume = volume; }, [volume, file]);

  const load = useCallback((next: AudioFile) => {
    element.current?.pause();
    setReady(false);
    setTime(0);
    setDuration(0);
    setPlaying(false);
    setFile(next);
  }, []);

  const seek = useCallback((value: number) => {
    const audio = element.current;
    if (!audio || !Number.isFinite(audio.duration) || !Number.isFinite(value)) return;
    audio.currentTime = Math.min(audio.duration, Math.max(0, value));
    setTime(audio.currentTime);
  }, []);

  const toggle = useCallback(async () => {
    const audio = element.current;
    if (!audio || !ready) return;
    if (!audio.paused) audio.pause();
    else {
      try { await audio.play(); }
      catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) report('播放失敗，請重新開啟音訊或選擇其他格式。'); }
    }
  }, [ready, report]);

  const playFrom = useCallback(async (value: number) => {
    const audio = element.current;
    if (!audio || !ready || !Number.isFinite(value)) return;
    try {
      seek(value);
      await audio.play();
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) report('重播失敗，請重新開啟音訊或選擇其他格式。');
    }
  }, [ready, seek, report]);

  const stop = useCallback(() => {
    element.current?.pause();
    seek(0);
  }, [seek]);

  const clear = useCallback(() => {
    element.current?.pause();
    setFile(null);
    setReady(false);
    setTime(0);
    setDuration(0);
    setPlaying(false);
  }, []);

  return { element, file, time, duration, playing, ready, rate, volume, setRate, setVolume, load, seek, toggle, playFrom, stop, clear };
}
