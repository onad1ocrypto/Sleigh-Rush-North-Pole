import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FINISH_ARCH_OFFSET_M,
  START_ARCH_COURSE_Z,
  chromaKeyMagentaRgba,
  computeArchGateTransform,
} from './archKeying';
import { COURSE_FINISH_DISTANCE } from '../shared/gameCore';

test('chromaKeyMagentaRgba removes magenta background while preserving red ribbon, pine, wood, gold, and snow', () => {
  // 8x4 synthetic image with magenta backdrop, pillars, red ribbon, green letters, gold bell, and snow
  const w = 8;
  const h = 4;
  const data = new Uint8ClampedArray(w * h * 4);
  const setPx = (x: number, y: number, r: number, g: number, b: number) => {
    const idx = (y * w + x) * 4;
    data[idx] = r;
    data[idx + 1] = g;
    data[idx + 2] = b;
    data[idx + 3] = 255;
  };

  // Fill entire image with vivid magenta background matching reference JPG (#cd1280)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      setPx(x, y, 205, 18, 128);
    }
  }

  // Place arch foreground pixels inside x=[1..6], y=[1..3]
  setPx(1, 1, 245, 248, 252); // White snow cap
  setPx(2, 1, 185, 24, 28);   // Deep red satin ribbon (must NOT be keyed!)
  setPx(3, 1, 38, 92, 46);    // Evergreen pine / NETLIFY green lettering
  setPx(4, 1, 224, 184, 92);  // Golden brass bell
  setPx(5, 1, 118, 82, 52);   // Rustic wooden log bark
  setPx(6, 1, 46, 108, 186);  // Blue ornament

  // Left & right pillars on bottom rows with transparent magenta opening in between
  for (let y = 2; y <= 3; y++) {
    setPx(1, y, 112, 76, 48);
    setPx(6, y, 112, 76, 48);
  }

  const bounds = chromaKeyMagentaRgba(data, w, h);

  // Corner & center opening magenta pixels must become fully transparent
  assert.equal(data[(0 * w + 0) * 4 + 3], 0);
  assert.equal(data[(3 * w + 3) * 4 + 3], 0);
  assert.equal(data[(3 * w + 4) * 4 + 3], 0);

  // Foreground colors (snow, red ribbon, green pine, gold bell, bark, blue ornament) must stay opaque
  assert.equal(data[(1 * w + 1) * 4 + 3], 255);
  assert.equal(data[(1 * w + 2) * 4 + 3], 255);
  assert.equal(data[(1 * w + 3) * 4 + 3], 255);
  assert.equal(data[(1 * w + 4) * 4 + 3], 255);
  assert.equal(data[(1 * w + 5) * 4 + 3], 255);
  assert.equal(data[(1 * w + 6) * 4 + 3], 255);

  // Tight crop bounds should hug x=[1..6], y=[1..3]
  assert.equal(bounds.minX, 1);
  assert.equal(bounds.maxX, 6);
  assert.equal(bounds.minY, 1);
  assert.equal(bounds.maxY, 3);
  assert.equal(bounds.width, 6);
  assert.equal(bounds.height, 3);
});

test('chromaKeyMagentaRgba despills semi-magenta anti-aliased edge pixels', () => {
  const data = new Uint8ClampedArray([
    190, 148, 178, 255, // Semi-magenta edge pixel (r-g=42, b-g=30 -> magentaMetric=42)
  ]);
  chromaKeyMagentaRgba(data, 1, 1);
  // Alpha should be smoothly feathered between 0 and 255
  assert.ok(data[3] > 0 && data[3] < 255, `Expected feathered alpha, got ${data[3]}`);
  // Magenta blue-red excess must be suppressed so no pink halo remains
  assert.ok(data[2] <= data[1] + 8, `Expected despilled blue channel, got R=${data[0]} G=${data[1]} B=${data[2]}`);
});

test('computeArchGateTransform places Start Arch at launch and Finish Arch at course end', () => {
  // Hidden on title screen when run is not active
  assert.equal(computeArchGateTransform(0, START_ARCH_COURSE_Z, false).visible, false);

  // Start Arch appears ahead at launch (distance = 0)
  const atStart = computeArchGateTransform(0, START_ARCH_COURSE_Z, true);
  assert.equal(atStart.visible, true);
  assert.equal(atStart.worldZ, -START_ARCH_COURSE_Z);

  // Start Arch moves behind sleigh and hides once well past camera
  const passedStart = computeArchGateTransform(START_ARCH_COURSE_Z + 25, START_ARCH_COURSE_Z, true);
  assert.equal(passedStart.visible, false);

  // Finish Arch is hidden at distance = 0, visible 120m before finish, and sits right over the sleigh at finish
  const finishCourseZ = COURSE_FINISH_DISTANCE + FINISH_ARCH_OFFSET_M;
  assert.equal(computeArchGateTransform(0, finishCourseZ, true).visible, false);

  const approachingFinish = computeArchGateTransform(COURSE_FINISH_DISTANCE - 110, finishCourseZ, true);
  assert.equal(approachingFinish.visible, true);
  assert.ok(approachingFinish.worldZ < -100 && approachingFinish.worldZ > -120);

  const atFinish = computeArchGateTransform(COURSE_FINISH_DISTANCE, finishCourseZ, true);
  assert.equal(atFinish.visible, true);
  assert.equal(atFinish.worldZ, -FINISH_ARCH_OFFSET_M);
});
