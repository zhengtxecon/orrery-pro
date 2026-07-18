export type RgbColor = Readonly<{
  r: number;
  g: number;
  b: number;
}>;

// LineSegments duplicates the shared junction of adjacent segments. Give both
// copies the same interpolated colour so the GPU renders one continuous curve.
export function writeEdgeGradient(
  output: Float32Array,
  startVertex: number,
  segmentCount: number,
  source: RgbColor,
  target: RgbColor,
  intensity: number
): void {
  if (segmentCount <= 0) return;

  const step = 1 / segmentCount;
  const dr = target.r - source.r;
  const dg = target.g - source.g;
  const db = target.b - source.b;
  let offset = startVertex * 3;

  for (let segment = 0; segment < segmentCount; segment++) {
    const startT = segment * step;
    const endT = (segment + 1) * step;

    output[offset++] = (source.r + dr * startT) * intensity;
    output[offset++] = (source.g + dg * startT) * intensity;
    output[offset++] = (source.b + db * startT) * intensity;
    output[offset++] = (source.r + dr * endT) * intensity;
    output[offset++] = (source.g + dg * endT) * intensity;
    output[offset++] = (source.b + db * endT) * intensity;
  }
}
