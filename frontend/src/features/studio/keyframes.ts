export interface ScalarKeyframe { time: number; value: number; easing?: 'linear' | 'ease_in' | 'ease_out' | 'ease_in_out' | 'step' }

export function evaluateScalarKeyframes(frames: ScalarKeyframe[], time: number, fallback: number): number {
  const sorted = [...frames].sort((a, b) => a.time - b.time)
  if (!sorted.length) return fallback
  if (time <= sorted[0].time) return sorted[0].value
  for (let index = 1; index < sorted.length; index++) {
    const right = sorted[index], left = sorted[index - 1]
    if (time >= right.time) continue
    const p = Math.max(0, Math.min(1, (time - left.time) / (right.time - left.time)))
    if (right.easing === 'step') return left.value
    const eased = right.easing === 'ease_in' ? p * p
      : right.easing === 'ease_out' ? 1 - (1 - p) ** 2
        : right.easing === 'ease_in_out' ? (p < .5 ? 2 * p * p : 1 - ((-2 * p + 2) ** 2) / 2) : p
    return left.value + (right.value - left.value) * eased
  }
  return sorted[sorted.length - 1].value
}

export function upsertScalarKeyframe(frames: ScalarKeyframe[], frame: ScalarKeyframe, duration = Infinity, limit = Infinity): ScalarKeyframe[] {
  const rounded = Math.max(0, Math.min(duration, Math.round(frame.time * 100) / 100))
  const existing = frames.find(item => Math.abs(item.time - frame.time) <= .001 || Math.abs(item.time - rounded) <= .001)
  if (!existing && frames.length >= limit) return frames
  const time = existing?.time ?? rounded
  return [...frames.filter(item => item !== existing), { ...frame, time }].sort((a, b) => a.time - b.time)
}

export function scalarCurve(frames: ScalarKeyframe[], duration: number, min: number, max: number): string {
  if (duration <= 0 || !frames.length) return ''
  const y = (value: number) => 100 * (max - value) / (max - min)
  const point = (time: number, value: number) => `${300 * time / duration},${y(value)}`
  const points = [point(0, frames[0].value), point(frames[0].time, frames[0].value)]
  for (let index = 1; index < frames.length; index++) {
    const left = frames[index - 1]
    const right = frames[index]
    if (right.easing === 'step') points.push(point(right.time, left.value))
    else {
      for (let sample = 1; sample < 12; sample++) {
        const time = left.time + (right.time - left.time) * sample / 12
        points.push(point(time, evaluateScalarKeyframes([left, right], time, left.value)))
      }
    }
    points.push(point(right.time, right.value))
  }
  points.push(point(duration, frames[frames.length - 1].value))
  return points.join(' ')
}
