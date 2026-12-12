export interface LoopPoint { id: string; stamp: number }
export interface LoopCue extends LoopPoint { time: number }
export interface LoopBounds { start: number; end: number }

export function findLoopBounds(timeline: LoopCue[], first: LoopPoint, last: LoopPoint, duration: number): LoopBounds | null {
  const start = timeline.find(cue => cue.id === first.id && cue.stamp === first.stamp)?.time;
  const lastStart = timeline.find(cue => cue.id === last.id && cue.stamp === last.stamp)?.time;
  if (start === undefined || lastStart === undefined || lastStart < start || lastStart >= duration) return null;

  const a = Math.max(0, start);
  const b = Math.min(duration, timeline.find(cue => cue.time > lastStart)?.time ?? duration);
  return a < b ? { start: a, end: b } : null;
}
