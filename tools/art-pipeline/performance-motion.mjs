import { createPerformance, demoTarget, duration } from '../../plugins/multiview/performance.mjs';

// One linear interval per simulation sample. The final key repeats frame
// zero exactly so a player can interpolate through the loop boundary.
export function performanceMotion() {
  const fps = 60;
  const end = duration * fps;
  const motion = createPerformance();
  const first = motion.advance(demoTarget(0), 0);
  const Curves = Object.entries(first).map(([Id, value]) => ({
    Target: 'Parameter', Id, Segments: [0, value],
  }));
  for (let i = 1; i <= end; ++i) {
    const time = i / fps;
    const sample = i === end ? first : motion.advance(demoTarget(time), 1 / fps);
    for (const { Id, Segments } of Curves) {
      Segments.push(0, time, Math.round(sample[Id] * 1e6) / 1e6);
    }
  }
  return {
    Version: 3,
    Meta: {
      Duration: duration, Fps: fps, Loop: true, AreBeziersRestricted: true,
      FadeInTime: 0, FadeOutTime: 0, CurveCount: Curves.length,
      TotalSegmentCount: end * Curves.length, TotalPointCount: (end + 1) * Curves.length,
      UserDataCount: 0, TotalUserDataSize: 0,
    },
    Curves, UserData: [],
  };
}
