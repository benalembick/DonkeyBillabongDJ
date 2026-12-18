/**
 * The audio-context time that is coming out of the speakers now.
 *
 * Deck position reports are stamped with the render clock (`currentTime`), and the UI extrapolates from them
 * using this value, so it must stay close to `currentTime`. `getOutputTimestamp()` is the accurate source, but on
 * some platforms (seen on macOS) its `contextTime` is stuck, lags by seconds or is nonsense, which pins the
 * extrapolated playhead at the start of the track. Anything further behind (or ahead of) the render clock than a
 * real output latency can be is rejected in favour of `currentTime` minus the reported latencies.
 */
export const MAX_OUTPUT_LAG_S = 0.5;

export function audibleTime(
  currentTime: number,
  stamp: { contextTime?: number } | undefined,
  outputLatency: number | undefined,
  baseLatency: number | undefined,
): number {
  const lag = currentTime - (stamp?.contextTime ?? 0);
  if (stamp && stamp.contextTime !== undefined && stamp.contextTime > 0 && Number.isFinite(lag) && lag >= -0.01 && lag <= MAX_OUTPUT_LAG_S) return stamp.contextTime;
  const reported = (Number.isFinite(outputLatency) ? outputLatency! : 0) + (Number.isFinite(baseLatency) ? baseLatency! : 0);
  return Math.max(0, currentTime - Math.min(Math.max(reported, 0), MAX_OUTPUT_LAG_S));
}
