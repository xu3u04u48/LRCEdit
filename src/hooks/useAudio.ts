import { useCallback, useEffect, useRef, useState } from 'react';
import type { AudioFile } from '../desktop';
import type { LoopBounds } from '../lib/playbackLoop';
export type { AudioFile } from '../desktop';

export function useAudio(report: (message: string) => void, onLoopExit: () => void) {
  const element = useRef<HTMLAudioElement>(null);
  const loop = useRef<LoopBounds | null>(null);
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
    const progress = () => {
      const bounds = loop.current;
      if (bounds && !audio.paused && !audio.ended && !audio.seeking &&
          (audio.currentTime + 0.001 < bounds.start || audio.currentTime >= bounds.end)) audio.currentTime = bounds.start;
      setTime(audio.currentTime);
    };
    const sample = () => {
      progress();
      if (!audio.paused) frame = requestAnimationFrame(sample);
    };
    const play = () => { setPlaying(true); cancelAnimationFrame(frame); sample(); };
    const pause = () => { setPlaying(false); cancelAnimationFrame(frame); setTime(audio.currentTime); };
    const ended = () => {
      if (!audio.ended) return;
      const bounds = loop.current;
      if (!bounds) { pause(); return; }
      audio.currentTime = bounds.start;
      setTime(audio.currentTime);
      void audio.play().catch(error => {
        if (loop.current !== bounds || (error instanceof DOMException && error.name === 'AbortError')) return;
        pause();
        loop.current = null;
        onLoopExit();
        report('無法繼續循環試聽。請重新播放音訊。');
      });
    };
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
      ['play', play], ['pause', pause], ['ended', ended], ['timeupdate', progress],
      ['loadedmetadata', metadata], ['durationchange', metadata], ['error', failed]
    ];
    for (const [name, handler] of events) audio.addEventListener(name, handler);
    return () => {
      cancelAnimationFrame(frame);
      for (const [name, handler] of events) audio.removeEventListener(name, handler);
      audio.pause();
    };
  }, [report, onLoopExit]);

  useEffect(() => { if (element.current) element.current.playbackRate = rate; }, [rate, file]);
  useEffect(() => { if (element.current) element.current.volume = volume; }, [volume, file]);

  const setLoop = useCallback((bounds: LoopBounds | null) => { loop.current = bounds; }, []);
  const exitLoop = useCallback(() => {
    loop.current = null;
    onLoopExit();
  }, [onLoopExit]);

  const load = useCallback((next: AudioFile) => {
    element.current?.pause();
    exitLoop();
    setReady(false);
    setTime(0);
    setDuration(0);
    setPlaying(false);
    setFile(next);
  }, [exitLoop]);

  const seek = useCallback((value: number) => {
    const audio = element.current;
    if (!audio || !Number.isFinite(audio.duration) || !Number.isFinite(value)) return;
    const target = Math.min(audio.duration, Math.max(0, value));
    const bounds = loop.current;
    if (bounds && (target < bounds.start || target >= bounds.end)) {
      audio.pause();
      exitLoop();
    }
    audio.currentTime = target;
    setTime(audio.currentTime);
  }, [exitLoop]);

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
    exitLoop();
    seek(0);
  }, [exitLoop, seek]);

  const clear = useCallback(() => {
    element.current?.pause();
    exitLoop();
    setFile(null);
    setReady(false);
    setTime(0);
    setDuration(0);
    setPlaying(false);
  }, [exitLoop]);

  return { element, file, time, duration, playing, ready, rate, volume, setRate, setVolume, setLoop, load, seek, toggle, playFrom, stop, clear };
}
