import test from 'node:test';
import assert from 'node:assert/strict';
import { chromaKeyCloudMagentaRgba } from './level2CloudKeying';

test('chromaKeyCloudMagentaRgba removes solid magenta while preserving white, cool-blue, and warm-lit cloud pixels', () => {
  // 5x1 pixel strip: [magenta, white cloud, cool shadow cloud, warm highlight cloud, magenta edge]
  const buf = new Uint8ClampedArray([
    255, 0, 255, 255,
    244, 246, 250, 255,
    176, 198, 222, 255,
    248, 240, 226, 255,
    240, 180, 238, 255,
  ]);

  const bounds = chromaKeyCloudMagentaRgba(buf, 5, 1);

  // Pixel 0: pure magenta -> fully transparent
  assert.equal(buf[3], 0);
  // Pixel 1: bright white cloud -> opaque
  assert.equal(buf[7], 255);
  // Pixel 2: cool blue shadow -> opaque & blue preserved
  assert.equal(buf[11], 255);
  assert.ok(buf[10] > buf[8], 'cool blue tint should remain intact');
  // Pixel 3: warm moonlit cloud highlight -> opaque & warm highlight preserved
  assert.equal(buf[15], 255);
  assert.ok(buf[12] >= buf[14], 'warm highlight should remain intact');
  // Pixel 4: heavy magenta edge (r-g=60, b-g=58) -> keyed out cleanly
  assert.equal(buf[19], 0);

  assert.equal(bounds.minX, 1);
  assert.equal(bounds.maxX, 3);
  assert.equal(bounds.width, 3);
});

test('chromaKeyCloudMagentaRgba despills semi-transparent magenta fringe along soft cumulus borders', () => {
  // Soft edge pixel blended with magenta: r=228, g=200, b=230 -> magentaMetric = 28
  const buf = new Uint8ClampedArray([228, 200, 230, 255]);
  chromaKeyCloudMagentaRgba(buf, 1, 1);

  assert.ok(buf[3] > 0 && buf[3] < 200, `expected semi-transparent edge alpha, got ${buf[3]}`);
  assert.ok(buf[0] <= buf[1] + 4, `expected red fringe despilled near green, got R=${buf[0]} G=${buf[1]}`);
});
