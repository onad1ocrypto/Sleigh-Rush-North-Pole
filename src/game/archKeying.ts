export interface ArchCropBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  innerLeftRatio: number;
  innerRightRatio: number;
  pillarLeftCenterRatio: number;
  pillarRightCenterRatio: number;
}

export interface ArchGateTransform {
  visible: boolean;
  worldZ: number;
}

/**
 * Course distances (in meters) for the Start and Finish North Pole NETLIFY arches.
 * - Start Arch stands 24m ahead of the sleigh at distance = 0 so the player sees the
 *   full snow-capped arch immediately on launch and rides cleanly underneath it before
 *   the first welcome gift trail (z = 34m).
 * - Finish Arch stands at the exact finish line (COURSE_FINISH_DISTANCE + 1.5m) at the
 *   end of the clear 42m victory straightaway, framing Santa as the run completes.
 */
export const START_ARCH_COURSE_Z = 28;
export const FINISH_ARCH_OFFSET_M = 1.5;

/**
 * Pure magenta chroma-key + edge despill operating on RGBA pixel buffers.
 * Exploits the fact that magenta is the ONLY color in the arch image where BOTH
 * red AND blue channels sit far above green:
 *   - Red satin ribbons & berries have high R, low G, LOW B -> preserved 100%
 *   - Pine needles & embossed green NETLIFY letters have high G -> preserved 100%
 *   - White snow has R ≈ G ≈ B -> preserved 100%
 *   - Wood bark & golden bells have R > G > B -> preserved 100%
 *   - Blue ornaments have B > G > R -> preserved 100%
 */
export function chromaKeyMagentaRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): ArchCropBounds {
  const totalPixels = width * height;
  const lowThreshold = 18;
  const highThreshold = 58;
  const invRange = 1 / (highThreshold - lowThreshold);

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];

    const rExcess = r - g;
    const bExcess = b - g;
    // Magenta has BOTH r > g and b > g simultaneously
    const magentaMetric = Math.min(rExcess, bExcess * 1.45);

    if (magentaMetric >= highThreshold) {
      data[idx + 3] = 0;
      continue;
    }

    if (magentaMetric > lowThreshold) {
      const t = (magentaMetric - lowThreshold) * invRange;
      const alpha = Math.round(255 * (1 - t));
      data[idx + 3] = alpha;

      // Despill magenta fringe along anti-aliased snow, pine, and bark edges
      const spill = Math.min(rExcess, bExcess) * 0.9;
      data[idx] = Math.max(0, Math.round(r - spill * 0.72));
      data[idx + 2] = Math.max(0, Math.round(b - spill * 0.94));
      if (alpha < 40) continue;
    } else if (rExcess > 14 && bExcess > 10 && b > g + 10) {
      // Gentle residual magenta bounce-light suppression on dark bark/snow edges
      const softSpill = Math.min(rExcess - 14, bExcess - 10) * 0.55;
      data[idx] = Math.max(0, Math.round(r - softSpill * 0.5));
      data[idx + 2] = Math.max(0, Math.round(b - softSpill * 0.85));
    }

    const x = i % width;
    const y = (i - x) / width;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  // Fallback to full frame if input was blank
  if (maxX < minX || maxY < minY) {
    return {
      minX: 0,
      minY: 0,
      maxX: Math.max(0, width - 1),
      maxY: Math.max(0, height - 1),
      width,
      height,
      innerLeftRatio: 0.21,
      innerRightRatio: 0.79,
      pillarLeftCenterRatio: 0.145,
      pillarRightCenterRatio: 0.855,
    };
  }

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;

  // Measure exact pillar spans along the lower archway opening (72% down the cropped arch)
  const sampleY = Math.min(maxY, Math.max(minY, minY + Math.round(cropH * 0.72)));
  let leftOuter = minX;
  let leftInner = minX + Math.round(cropW * 0.22);
  let rightOuter = maxX;
  let rightInner = maxX - Math.round(cropW * 0.22);

  for (let x = minX; x <= maxX; x++) {
    if (data[(sampleY * width + x) * 4 + 3] > 128) {
      leftOuter = x;
      break;
    }
  }
  for (let x = leftOuter; x <= maxX; x++) {
    if (data[(sampleY * width + x) * 4 + 3] <= 64) {
      leftInner = x;
      break;
    }
  }
  for (let x = maxX; x >= minX; x--) {
    if (data[(sampleY * width + x) * 4 + 3] > 128) {
      rightOuter = x;
      break;
    }
  }
  for (let x = rightOuter; x >= minX; x--) {
    if (data[(sampleY * width + x) * 4 + 3] <= 64) {
      rightInner = x;
      break;
    }
  }

  const validOpening = rightInner - leftInner > cropW * 0.35;
  const innerLeftRatio = validOpening ? (leftInner - minX) / cropW : 0.21;
  const innerRightRatio = validOpening ? (rightInner - minX) / cropW : 0.79;
  const pillarLeftCenterRatio = validOpening
    ? ((leftOuter + leftInner) * 0.5 - minX) / cropW
    : 0.145;
  const pillarRightCenterRatio = validOpening
    ? ((rightOuter + rightInner) * 0.5 - minX) / cropW
    : 0.855;

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: cropW,
    height: cropH,
    innerLeftRatio,
    innerRightRatio,
    pillarLeftCenterRatio,
    pillarRightCenterRatio,
  };
}

/**
 * Computes world Z placement and visibility for a course-anchored archway gate.
 * Negative Z is ahead of the sleigh; positive Z is behind the sleigh toward the camera.
 */
export function computeArchGateTransform(
  currentDistance: number,
  archCourseZ: number,
  isRunActive: boolean,
): ArchGateTransform {
  if (!isRunActive) {
    return { visible: false, worldZ: -200 };
  }
  const worldZ = -(archCourseZ - currentDistance);
  // Visible from 145m ahead down the road until 16m past the sleigh (behind the chase camera at z=9.25)
  const visible = worldZ >= -145 && worldZ <= 16;
  return { visible, worldZ };
}
