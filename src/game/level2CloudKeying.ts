export interface CloudCropBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

/**
 * Pure magenta chroma-key + soft cumulus edge despill for Level 2 sky clouds.
 * Removes the solid #ff00ff background cleanly and neutralizes JPEG/anti-aliased
 * magenta fringe along wispy cloud borders into cool silver-white cloud mist.
 */
export function chromaKeyCloudMagentaRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): CloudCropBounds {
  const totalPixels = width * height;
  const lowThreshold = 5;
  const highThreshold = 46;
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
    // Solid or blended magenta always elevates BOTH red and blue simultaneously above green
    const magentaMetric = Math.min(rExcess, bExcess);

    if (magentaMetric >= highThreshold) {
      data[idx + 3] = 0;
      continue;
    }

    if (magentaMetric > lowThreshold) {
      const t = (magentaMetric - lowThreshold) * invRange;
      const alpha = Math.round(255 * Math.pow(Math.max(0, 1 - t), 1.35));
      data[idx + 3] = alpha;

      // Neutralize pink/magenta fringe completely so soft cloud edges fade cleanly into cool white mist
      const neutralR = Math.min(r, g + 3);
      const neutralB = Math.max(g, Math.round(b - magentaMetric * 0.88));
      data[idx] = Math.max(0, neutralR);
      data[idx + 2] = Math.max(0, neutralB);
      if (alpha < 14) continue;
    } else if (rExcess > 2 && bExcess > 2) {
      // Suppress faint JPEG chroma bleed along outer cloud highlights
      const softSpill = Math.min(rExcess, bExcess);
      data[idx] = Math.max(0, Math.round(r - softSpill * 0.85));
      data[idx + 2] = Math.max(0, Math.round(b - softSpill * 0.65));
    }

    const x = i % width;
    const y = (i - x) / width;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  if (maxX < minX || maxY < minY) {
    return {
      minX: 0,
      minY: 0,
      maxX: Math.max(0, width - 1),
      maxY: Math.max(0, height - 1),
      width,
      height,
    };
  }

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}
