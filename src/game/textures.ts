import * as THREE from 'three';

export interface ProceduralTexturePack {
  roadAlbedo: THREE.CanvasTexture;
  roadBump: THREE.CanvasTexture;
  snowBankAlbedo: THREE.CanvasTexture;
  woodAlbedo: THREE.CanvasTexture;
  fenceWoodAlbedo: THREE.CanvasTexture;
  roofShingleAlbedo: THREE.CanvasTexture;
  chimneyBrickAlbedo: THREE.CanvasTexture;
  barkAlbedo: THREE.CanvasTexture;
  windowPaneAlbedo: THREE.CanvasTexture;
  iceAlbedo: THREE.CanvasTexture;
  knitStripeAlbedo: THREE.CanvasTexture;
  stakeStripeAlbedo: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  warmGlowSprite: THREE.CanvasTexture;
  fairyGlowSprite: THREE.CanvasTexture;
  warmGroundPool: THREE.CanvasTexture;
  lightBeam: THREE.CanvasTexture;
  skyTexture: THREE.CanvasTexture;
  moonTexture: THREE.CanvasTexture;
  cloudTexture: THREE.CanvasTexture;
  mountainTexture: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

/**
 * Generates seamless realistic packed-snow road albedo + bump textures:
 * sculpted micro-relief drifts, compressed icy-blue sled runner grooves,
 * twin-pair hoof tracks for a 4-reindeer team, and soft lane-dividing snow ridges.
 */
function createSnowRoadTextures(maxAnisotropy: number): {
  albedo: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 512;
  const [albedoCanvas, ctx] = makeCanvas(w, h);
  const [bumpCanvas, bctx] = makeCanvas(w, h);

  // Cohesive packed-snow base with soft snowbank edge shadow depth and wide bright center
  const baseGrad = ctx.createLinearGradient(0, 0, w, 0);
  baseGrad.addColorStop(0.0, '#7c9fc0');
  baseGrad.addColorStop(0.07, '#a7c4df');
  baseGrad.addColorStop(0.18, '#c8ddf1');
  baseGrad.addColorStop(0.5, '#dbe9f7');
  baseGrad.addColorStop(0.82, '#c8ddf1');
  baseGrad.addColorStop(0.93, '#a7c4df');
  baseGrad.addColorStop(1.0, '#7c9fc0');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, w, h);

  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, w, h);

  // Layered packed-snow drifts, soft cross-wind ripples & powdery micro-depth (seamlessly tileable vertically)
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 1250; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const rx = 8 + rand() * 28;
    const ry = 4 + rand() * 14;
    const bright = rand() > 0.46;
    ctx.fillStyle = bright ? 'rgba(255,255,255,0.24)' : 'rgba(92,130,172,0.17)';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, (rand() - 0.5) * 0.22, 0, Math.PI * 2);
    ctx.fill();

    if (y - ry < 0 || y + ry > h) {
      ctx.beginPath();
      ctx.ellipse(x, y < h / 2 ? y + h : y - h, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    const bVal = Math.floor(bright ? 152 + rand() * 44 : 84 + rand() * 34);
    bctx.fillStyle = `rgba(${bVal},${bVal},${bVal},0.44)`;
    bctx.beginPath();
    bctx.ellipse(x, y, rx * 0.85, ry * 0.85, 0, 0, Math.PI * 2);
    bctx.fill();
  }

  // Subtle compressed-snow specular glints
  for (let i = 0; i < 520; i++) {
    const x = rand() * w;
    const y = rand() * h;
    ctx.fillStyle = 'rgba(255,255,255,0.52)';
    ctx.fillRect(x, y, 1.8, 1.8);
  }

  // Gentle sculpted packed-snow berms subtly defining the 3 lanes while keeping the center open & readable
  const laneCenters = [w * 0.21, w * 0.5, w * 0.79];
  const dividerXs = [w * 0.355, w * 0.645];

  for (const dx of dividerXs) {
    const ridgeGrad = ctx.createLinearGradient(dx - 22, 0, dx + 22, 0);
    ridgeGrad.addColorStop(0, 'rgba(84,122,168,0)');
    ridgeGrad.addColorStop(0.32, 'rgba(96,134,178,0.28)');
    ridgeGrad.addColorStop(0.5, 'rgba(250,254,255,0.72)');
    ridgeGrad.addColorStop(0.68, 'rgba(96,134,178,0.26)');
    ridgeGrad.addColorStop(1, 'rgba(84,122,168,0)');
    ctx.fillStyle = ridgeGrad;
    ctx.fillRect(dx - 22, 0, 44, h);

    const bRidge = bctx.createLinearGradient(dx - 16, 0, dx + 16, 0);
    bRidge.addColorStop(0, 'rgba(128,128,128,0)');
    bRidge.addColorStop(0.5, 'rgba(218,218,218,0.68)');
    bRidge.addColorStop(1, 'rgba(128,128,128,0)');
    bctx.fillStyle = bRidge;
    bctx.fillRect(dx - 16, 0, 32, h);
  }

  // Smooth carved sleigh runner grooves + subtle compacted snow tread along each lane
  for (const cx of laneCenters) {
    // Soft compacted snow channel in the middle of each lane
    const channelGrad = ctx.createLinearGradient(cx - 32, 0, cx + 32, 0);
    channelGrad.addColorStop(0, 'rgba(104,140,180,0)');
    channelGrad.addColorStop(0.25, 'rgba(116,152,190,0.14)');
    channelGrad.addColorStop(0.5, 'rgba(220,237,252,0.16)');
    channelGrad.addColorStop(0.75, 'rgba(116,152,190,0.14)');
    channelGrad.addColorStop(1, 'rgba(104,140,180,0)');
    ctx.fillStyle = channelGrad;
    ctx.fillRect(cx - 32, 0, 64, h);

    for (const offset of [-25, 25]) {
      const tx = cx + offset;
      // Outer bright snow lip + cool recessed sleigh runner groove
      const trackGrad = ctx.createLinearGradient(tx - 10, 0, tx + 10, 0);
      trackGrad.addColorStop(0, 'rgba(72,108,152,0)');
      trackGrad.addColorStop(0.22, 'rgba(248,253,255,0.45)');
      trackGrad.addColorStop(0.42, 'rgba(72,108,152,0.52)');
      trackGrad.addColorStop(0.52, 'rgba(182,216,246,0.48)');
      trackGrad.addColorStop(0.64, 'rgba(72,108,152,0.48)');
      trackGrad.addColorStop(0.82, 'rgba(248,253,255,0.38)');
      trackGrad.addColorStop(1, 'rgba(72,108,152,0)');
      ctx.fillStyle = trackGrad;
      ctx.fillRect(tx - 10, 0, 20, h);

      bctx.fillStyle = 'rgba(48,48,48,0.72)';
      bctx.fillRect(tx - 2.6, 0, 5.2, h);
    }

    // Subtle packed reindeer hoof impressions down each lane
    for (let y = 14; y < h; y += 34) {
      for (const pairX of [-12, 12]) {
        ctx.fillStyle = 'rgba(84,120,162,0.24)';
        ctx.beginPath();
        ctx.ellipse(cx + pairX - 2.5, y, 2.6, 4.4, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(cx + pairX + 2.5, y + 16, 2.6, 4.4, 0, 0, Math.PI * 2);
        ctx.fill();

        bctx.fillStyle = 'rgba(72,72,72,0.38)';
        bctx.beginPath();
        bctx.ellipse(cx + pairX - 2.5, y, 2.6, 4.4, 0, 0, Math.PI * 2);
        bctx.fill();
      }
    }
  }

  // Soft snowbank transition edge shading along both far borders of the road
  for (const edgeX of [0, w - 26]) {
    const edgeGrad = ctx.createLinearGradient(edgeX, 0, edgeX + 26, 0);
    if (edgeX === 0) {
      edgeGrad.addColorStop(0, 'rgba(76, 112, 154, 0.42)');
      edgeGrad.addColorStop(0.55, 'rgba(130, 168, 206, 0.16)');
      edgeGrad.addColorStop(1, 'rgba(130, 168, 206, 0)');
    } else {
      edgeGrad.addColorStop(0, 'rgba(130, 168, 206, 0)');
      edgeGrad.addColorStop(0.45, 'rgba(130, 168, 206, 0.16)');
      edgeGrad.addColorStop(1, 'rgba(76, 112, 154, 0.42)');
    }
    ctx.fillStyle = edgeGrad;
    ctx.fillRect(edgeX, 0, 26, h);
  }

  const albedo = new THREE.CanvasTexture(albedoCanvas);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.RepeatWrapping;
  albedo.repeat.set(1, 20);
  albedo.anisotropy = maxAnisotropy;

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(1, 20);
  bump.anisotropy = maxAnisotropy;

  return { albedo, bump };
}

function createSnowBankTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#d6e7f7';
  ctx.fillRect(0, 0, 256, 256);

  let s = 4242;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = 0; i < 460; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const rx = 10 + rand() * 28;
    const ry = 6 + rand() * 14;
    ctx.fillStyle = rand() > 0.45 ? 'rgba(255,255,255,0.32)' : 'rgba(136,172,212,0.22)';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 18);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Weathered rustic alpine cabin timber planks matching environment-house_b00bec21.jpg:
 * aged grey-brown horizontal boards with deep shadow seams, wood grain streaks, knots, and subtle frost dust.
 */
function createWoodTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#8b745d';
  ctx.fillRect(0, 0, 256, 256);

  let s = 2026;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  const plankHeight = 28;
  const rows = Math.ceil(256 / plankHeight);
  for (let row = 0; row < rows; row++) {
    const y = row * plankHeight;
    const toneShift = (rand() - 0.5) * 18;
    const baseR = Math.round(142 + toneShift);
    const baseG = Math.round(119 + toneShift * 0.85);
    const baseB = Math.round(96 + toneShift * 0.72);

    const grad = ctx.createLinearGradient(0, y, 0, y + plankHeight);
    grad.addColorStop(0.0, '#443528');
    grad.addColorStop(0.12, `rgb(${baseR + 18}, ${baseG + 16}, ${baseB + 14})`);
    grad.addColorStop(0.5, `rgb(${baseR}, ${baseG}, ${baseB})`);
    grad.addColorStop(0.86, `rgb(${baseR - 26}, ${baseG - 22}, ${baseB - 18})`);
    grad.addColorStop(1.0, '#2a2018');
    ctx.fillStyle = grad;
    ctx.fillRect(0, y, 256, plankHeight);

    // Weathered rustic grain lines & pale silver-frost wood fibers
    for (let g = 0; g < 11; g++) {
      const gy = y + 2 + g * 2.3;
      ctx.fillStyle =
        g % 3 === 0
          ? 'rgba(34, 24, 16, 0.24)'
          : g % 3 === 1
            ? 'rgba(196, 178, 158, 0.16)'
            : 'rgba(226, 236, 246, 0.12)';
      ctx.fillRect(0, gy, 256, 1.4);
    }

    // Occasional vertical plank butt joint + subtle timber knot
    const jx = ((row * 97 + 53) % 216) + 20;
    ctx.fillStyle = 'rgba(32, 22, 14, 0.48)';
    ctx.fillRect(jx, y, 2, plankHeight);

    const kx = ((row * 71 + 129) % 210) + 22;
    ctx.fillStyle = 'rgba(46, 32, 20, 0.42)';
    ctx.beginPath();
    ctx.ellipse(kx, y + plankHeight * 0.52, 6.5, 2.8, 0.08, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1.2, 1.2);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Weathered dark rustic split-rail fence timber texture with frost-kissed grain cracks.
 */
function createFenceWoodTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#533d2e';
  ctx.fillRect(0, 0, 256, 256);

  let s = 8821;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = 0; i < 320; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const w = 16 + rand() * 64;
    const h = 1.5 + rand() * 3.5;
    ctx.fillStyle =
      rand() > 0.55
        ? 'rgba(28, 18, 12, 0.44)'
        : rand() > 0.25
          ? 'rgba(128, 102, 82, 0.28)'
          : 'rgba(220, 232, 244, 0.16)';
    ctx.fillRect(x, y, w, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Weathered overlapping rustic cedar roof shingles with dark lap shadows & frost dusting
 * inspired by the exposed shingle roof patches in environment-house_b00bec21.jpg.
 */
function createRoofShingleTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#5c524a';
  ctx.fillRect(0, 0, 256, 256);

  const rowH = 26;
  const colW = 28;
  for (let r = 0; r < Math.ceil(256 / rowH); r++) {
    const y = r * rowH;
    const offset = (r % 2) * (colW / 2);
    for (let x = -colW; x < 256 + colW; x += colW) {
      const shade = 86 + ((r * 23 + x * 11) % 34);
      ctx.fillStyle = `rgb(${shade + 10}, ${shade + 2}, ${shade - 5})`;
      ctx.fillRect(x + offset + 1, y + 1, colW - 2, rowH - 2);

      // Crisp dark shingle overlap edge + frosty snow dusting on upper edge
      ctx.fillStyle = 'rgba(20, 16, 14, 0.72)';
      ctx.fillRect(x + offset, y + rowH - 3.5, colW, 3.5);
      ctx.fillStyle = 'rgba(20, 16, 14, 0.45)';
      ctx.fillRect(x + offset, y, 2, rowH);
      ctx.fillStyle = 'rgba(232, 242, 252, 0.34)';
      ctx.fillRect(x + offset + 2, y + 1, colW - 4, 3.5);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2.4, 2.4);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Weathered alpine fieldstone & rustic aged brick chimney masonry with pale frosty mortar
 * inspired by the exterior stepped gable chimney in environment-house_b00bec21.jpg.
 */
function createChimneyBrickTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  // Pale frosty stone mortar base
  ctx.fillStyle = '#b4b8be';
  ctx.fillRect(0, 0, 256, 256);

  const rowH = 22;
  const brickW = 42;
  for (let r = 0; r < Math.ceil(256 / rowH); r++) {
    const y = r * rowH;
    const offset = (r % 2) * (brickW / 2);
    for (let x = -brickW; x < 256 + brickW; x += brickW) {
      const hash = Math.abs(r * 37 + x * 13);
      const isStone = hash % 3 === 0;
      const v = hash % 28;
      ctx.fillStyle = isStone
        ? `rgb(${102 + v}, ${96 + v}, ${92 + v})`
        : `rgb(${122 + v}, ${88 + Math.floor(v * 0.7)}, ${74 + Math.floor(v * 0.55)})`;
      ctx.fillRect(x + offset + 2, y + 2, brickW - 4, rowH - 4);

      // Subtle snow frost clinging to top edge of bricks
      if (hash % 4 === 0) {
        ctx.fillStyle = 'rgba(235, 245, 255, 0.38)';
        ctx.fillRect(x + offset + 3, y + 2, brickW - 6, 3);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1.5, 2.5);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Deeply furrowed alpine pine bark texture for fallen logs and evergreen trunks.
 */
function createBarkTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#563622';
  ctx.fillRect(0, 0, 256, 256);

  let s = 7711;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = 0; i < 360; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const bw = 2 + rand() * 5;
    const bh = 18 + rand() * 44;
    ctx.fillStyle = rand() > 0.45 ? 'rgba(36,20,10,0.52)' : 'rgba(130,88,58,0.28)';
    ctx.fillRect(x, y, bw, bh);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Cozy 6-pane (2x3) rustic wooden cottage window matching environment-house_b00bec21.jpg:
 * warm golden-amber interior candlelight gradient, crisp timber sash & mullions, and frosted lower corners.
 */
function createWindowPaneTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 192);

  // Warm interior hearth/candlelight glow brightest near center-bottom
  const glow = ctx.createRadialGradient(64, 124, 10, 64, 96, 118);
  glow.addColorStop(0.0, '#fff7d6');
  glow.addColorStop(0.36, '#ffd272');
  glow.addColorStop(0.74, '#eb9234');
  glow.addColorStop(1.0, '#a64f18');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 128, 192);

  // Subtle vertical interior curtain warmth shading at edges
  const sideShade = ctx.createLinearGradient(0, 0, 128, 0);
  sideShade.addColorStop(0.0, 'rgba(92, 38, 10, 0.34)');
  sideShade.addColorStop(0.22, 'rgba(92, 38, 10, 0)');
  sideShade.addColorStop(0.78, 'rgba(92, 38, 10, 0)');
  sideShade.addColorStop(1.0, 'rgba(92, 38, 10, 0.34)');
  ctx.fillStyle = sideShade;
  ctx.fillRect(0, 0, 128, 192);

  // Delicate snow frost tucked along lower glass ledge
  ctx.fillStyle = 'rgba(238, 248, 255, 0.42)';
  ctx.fillRect(8, 174, 112, 10);

  // Chunky rustic timber outer sash + 2x3 wooden mullions
  ctx.fillStyle = '#473324';
  ctx.fillRect(0, 0, 128, 11);
  ctx.fillRect(0, 181, 128, 11);
  ctx.fillRect(0, 0, 11, 192);
  ctx.fillRect(117, 0, 11, 192);
  ctx.fillRect(60, 0, 8, 192);
  ctx.fillRect(0, 62, 128, 8);
  ctx.fillRect(0, 124, 128, 8);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Pale glossy cracked blue ice texture for slick ice-patch obstacles.
 * High readability against snow via cool pale-blue sheen, dark slate-blue fracture lines, and specular glints.
 */
function createIceTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);

  // Frosty pale-blue glossy surface with strong contrast against white snow (zero magenta)
  const grad = ctx.createRadialGradient(236, 224, 20, 256, 256, 300);
  grad.addColorStop(0.0, '#b2dff7');
  grad.addColorStop(0.45, '#8ac6e8');
  grad.addColorStop(0.82, '#67add8');
  grad.addColorStop(1.0, '#4f95c4');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle glossy sheen patches & frozen slush mottling
  let s = 31415;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = 0; i < 90; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const rx = 24 + rand() * 68;
    const ry = 14 + rand() * 44;
    ctx.fillStyle = rand() > 0.45 ? 'rgba(232, 248, 255, 0.32)' : 'rgba(64, 118, 162, 0.26)';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  // Diagonal glossy sky-reflection highlights
  ctx.save();
  ctx.rotate(-0.32);
  const sheen = ctx.createLinearGradient(0, 120, 0, 380);
  sheen.addColorStop(0.0, 'rgba(255,255,255,0)');
  sheen.addColorStop(0.35, 'rgba(240,251,255,0.44)');
  sheen.addColorStop(0.55, 'rgba(255,255,255,0.66)');
  sheen.addColorStop(0.75, 'rgba(232,248,255,0.24)');
  sheen.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(-140, 120, 820, 240);
  ctx.restore();

  // Prominent branching polygonal ice cracks (dark slate core + bright frost edge)
  const cracks: Array<Array<[number, number]>> = [
    [[28, 138], [134, 152], [228, 128], [326, 174], [438, 146], [492, 182]],
    [[44, 332], [156, 294], [248, 322], [358, 286], [472, 318]],
    [[148, 28], [178, 148], [156, 294], [192, 424], [164, 496]],
    [[334, 24], [326, 174], [286, 246], [358, 286], [388, 412], [346, 492]],
    [[228, 128], [262, 214], [248, 322], [292, 398]],
    [[74, 224], [162, 228], [262, 214], [368, 218], [468, 244]],
    [[96, 408], [192, 424], [292, 398], [388, 412], [456, 388]],
    [[220, 44], [254, 96], [228, 128]],
    [[388, 92], [344, 134], [326, 174]],
  ];

  // Bright frost bevel offset along each crack
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(246, 253, 255, 0.86)';
  ctx.lineWidth = 5.5;
  for (const pts of cracks) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0] + 2.5, pts[0][1] + 2.5);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i][0] + 2.5, pts[i][1] + 2.5);
    }
    ctx.stroke();
  }

  // Deep slate-blue fracture line
  ctx.strokeStyle = 'rgba(24, 62, 98, 0.94)';
  ctx.lineWidth = 3.4;
  for (const pts of cracks) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.stroke();
  }

  // Fine secondary hairline fractures
  ctx.strokeStyle = 'rgba(54, 102, 140, 0.56)';
  ctx.lineWidth = 1.4;
  const hairlines: Array<Array<[number, number]>> = [
    [[134, 152], [110, 194], [74, 224]],
    [[262, 214], [298, 198], [326, 174]],
    [[248, 322], [218, 362], [192, 424]],
    [[358, 286], [412, 266], [468, 244]],
  ];
  for (const pts of hairlines) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.stroke();
  }

  // Crisp bright ice-crystal glints
  for (let i = 0; i < 120; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.fillRect(x, y, 2.2, 2.2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Blue-and-white ribbed wool knit stripe texture for the snowman's beanie and scarf.
 */
function createKnitStripeTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  const stripeH = 32;
  for (let row = 0; row < 256 / stripeH; row++) {
    const isBlue = row % 2 === 0;
    ctx.fillStyle = isBlue ? '#2c62a6' : '#edf4fb';
    ctx.fillRect(0, row * stripeH, 256, stripeH);

    // Subtle wool yarn shading along stripe seam
    ctx.fillStyle = isBlue ? 'rgba(18, 44, 84, 0.30)' : 'rgba(148, 174, 204, 0.28)';
    ctx.fillRect(0, row * stripeH, 256, 3);
  }

  // Vertical knitted stitch ribbing
  for (let x = 0; x < 256; x += 8) {
    ctx.fillStyle = 'rgba(16, 36, 66, 0.16)';
    ctx.fillRect(x, 0, 2, 256);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.fillRect(x + 3, 0, 2, 256);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Weathered red-and-white striped wooden marker stake texture for snowdrift obstacles.
 */
function createStakeStripeTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 256);
  const bandH = 42;
  for (let i = 0; i < 7; i++) {
    const isRed = i % 2 === 0;
    ctx.fillStyle = isRed ? '#c8202c' : '#f1f5fa';
    ctx.fillRect(0, i * bandH, 128, bandH);
  }

  // Subtle vertical wood grain & weathered paint scuffs
  let s = 5150;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = 0; i < 95; i++) {
    const x = rand() * 128;
    const y = rand() * 256;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(68, 42, 24, 0.24)' : 'rgba(255, 255, 255, 0.22)';
    ctx.fillRect(x, y, 2 + rand() * 3, 12 + rand() * 26);
  }

  // Subtle edge shading for crisp wooden post faces
  const edgeGrad = ctx.createLinearGradient(0, 0, 128, 0);
  edgeGrad.addColorStop(0.0, 'rgba(30, 18, 12, 0.24)');
  edgeGrad.addColorStop(0.15, 'rgba(30, 18, 12, 0)');
  edgeGrad.addColorStop(0.85, 'rgba(30, 18, 12, 0)');
  edgeGrad.addColorStop(1.0, 'rgba(30, 18, 12, 0.24)');
  ctx.fillStyle = edgeGrad;
  ctx.fillRect(0, 0, 128, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  grad.addColorStop(0, 'rgba(10, 22, 44, 0.62)');
  grad.addColorStop(0.55, 'rgba(16, 32, 58, 0.28)');
  grad.addColorStop(1, 'rgba(16, 32, 58, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Luminous radial lantern bloom texture (hot white-gold core -> warm amber halo -> soft star rays)
 * designed for AdditiveBlending sprites with zero GPU post-processing cost.
 */
function createWarmGlowSpriteTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  ctx.clearRect(0, 0, 128, 128);

  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0.0, 'rgba(255, 252, 224, 1.0)');
  grad.addColorStop(0.18, 'rgba(255, 214, 96, 0.92)');
  grad.addColorStop(0.42, 'rgba(255, 158, 36, 0.52)');
  grad.addColorStop(0.72, 'rgba(255, 118, 18, 0.18)');
  grad.addColorStop(1.0, 'rgba(255, 100, 10, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  // Subtle crystalline 4-point cold-air star-flare around the lantern flame
  ctx.save();
  ctx.translate(64, 64);
  for (let i = 0; i < 2; i++) {
    ctx.rotate((i * Math.PI) / 2);
    const ray = ctx.createLinearGradient(-56, 0, 56, 0);
    ray.addColorStop(0.0, 'rgba(255, 190, 70, 0)');
    ray.addColorStop(0.35, 'rgba(255, 206, 100, 0.2)');
    ray.addColorStop(0.5, 'rgba(255, 248, 205, 0.65)');
    ray.addColorStop(0.65, 'rgba(255, 206, 100, 0.2)');
    ray.addColorStop(1.0, 'rgba(255, 190, 70, 0)');
    ctx.fillStyle = ray;
    ctx.fillRect(-56, -2.4, 112, 4.8);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Pure-white radial bokeh + delicate 4-point star sparkle texture tinted per-bulb
 * via vertex colors on AdditiveBlending fairy lights so red, green, blue, and gold
 * Christmas tree lights glow and twinkle vividly with minimal GPU cost.
 */
function createFairyGlowSpriteTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  ctx.clearRect(0, 0, 128, 128);

  // Hot luminous core fading smoothly into colored bokeh aura
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 60);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.16, 'rgba(255, 255, 255, 0.94)');
  grad.addColorStop(0.38, 'rgba(255, 255, 255, 0.48)');
  grad.addColorStop(0.68, 'rgba(255, 255, 255, 0.14)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  // Delicate festive 4-point diamond star rays for magical twinkling sparkle
  ctx.save();
  ctx.translate(64, 64);
  for (let i = 0; i < 2; i++) {
    ctx.rotate((i * Math.PI) / 2);
    const ray = ctx.createLinearGradient(-58, 0, 58, 0);
    ray.addColorStop(0.0, 'rgba(255, 255, 255, 0)');
    ray.addColorStop(0.32, 'rgba(255, 255, 255, 0.25)');
    ray.addColorStop(0.5, 'rgba(255, 255, 255, 0.92)');
    ray.addColorStop(0.68, 'rgba(255, 255, 255, 0.25)');
    ray.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = ray;
    ctx.fillRect(-58, -2.5, 116, 5);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Soft warm golden snow-spill pool projected onto the snowy road under lanterns & streetlamps.
 */
function createWarmGroundPoolTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  ctx.clearRect(0, 0, 128, 128);

  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0.0, 'rgba(255, 206, 92, 0.72)');
  grad.addColorStop(0.35, 'rgba(255, 172, 54, 0.42)');
  grad.addColorStop(0.7, 'rgba(255, 138, 32, 0.14)');
  grad.addColorStop(1.0, 'rgba(255, 120, 20, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Feathery vertical-fade volumetric light cone texture (zero hard polygon edges!).
 */
function createLightBeamTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(64, 128);
  ctx.clearRect(0, 0, 64, 128);

  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0.0, 'rgba(255, 224, 126, 0.58)');
  grad.addColorStop(0.28, 'rgba(255, 192, 78, 0.30)');
  grad.addColorStop(0.68, 'rgba(255, 160, 46, 0.10)');
  grad.addColorStop(1.0, 'rgba(255, 140, 30, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Magical Christmas Eve night sky dome texture:
 * deep velvety midnight-indigo zenith, luminous moonlit arctic horizon, gentle aurora borealis ribbons,
 * rich multi-size twinkling starfield, and radiant 4-point Bethlehem Christmas stars.
 */
function createNorthPoleSkyTexture(): THREE.CanvasTexture {
  const w = 1536;
  const h = 768;
  const [canvas, ctx] = makeCanvas(w, h);

  const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
  skyGrad.addColorStop(0.0, '#030816');
  skyGrad.addColorStop(0.18, '#07142e');
  skyGrad.addColorStop(0.34, '#0f234b');
  skyGrad.addColorStop(0.47, '#1d3c6d');
  skyGrad.addColorStop(0.54, '#325a8f');
  skyGrad.addColorStop(0.60, '#4670a3');
  skyGrad.addColorStop(1.0, '#203b63');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, w, h);

  // Soft silvery-blue & faint warm moonlit glow near the forward horizon
  const horizonGlow = ctx.createRadialGradient(w * 0.52, h * 0.53, 18, w * 0.52, h * 0.53, w * 0.36);
  horizonGlow.addColorStop(0, 'rgba(155, 204, 248, 0.36)');
  horizonGlow.addColorStop(0.45, 'rgba(92, 148, 212, 0.16)');
  horizonGlow.addColorStop(1, 'rgba(40, 82, 140, 0)');
  ctx.fillStyle = horizonGlow;
  ctx.fillRect(0, 0, w, h);

  // Magical Christmas Eve Aurora Borealis ribbons glowing gently across the visible alpine night sky
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (let band = 0; band < 4; band++) {
    const baseY = h * (0.32 + band * 0.034);
    const auroraGrad = ctx.createLinearGradient(0, baseY - 68, 0, baseY + 42);
    auroraGrad.addColorStop(0, 'rgba(45, 220, 178, 0)');
    auroraGrad.addColorStop(
      0.42,
      band === 1
        ? 'rgba(98, 228, 250, 0.20)'
        : band === 3
          ? 'rgba(148, 166, 255, 0.16)'
          : 'rgba(62, 236, 184, 0.22)',
    );
    auroraGrad.addColorStop(0.75, 'rgba(70, 214, 204, 0.09)');
    auroraGrad.addColorStop(1, 'rgba(45, 220, 178, 0)');

    ctx.fillStyle = auroraGrad;
    ctx.beginPath();
    ctx.moveTo(0, baseY + 42);
    for (let x = 0; x <= w; x += 24) {
      const wave =
        Math.sin((x / w) * Math.PI * 4 + band * 1.45) * 22 +
        Math.cos((x / w) * Math.PI * 6 - band * 0.9) * 12;
      ctx.lineTo(x, baseY + wave);
    }
    ctx.lineTo(w, baseY - 72);
    ctx.lineTo(0, baseY - 72);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Dense multi-tone starfield (cool sapphire-white, crisp snow-white, warm champagne-gold)
  let s = 9001;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = 0; i < 620; i++) {
    const x = rand() * w;
    const y = rand() * (h * 0.48);
    const radius = 0.55 + rand() * 1.55;
    const fadeHorizon = Math.max(0, 1 - y / (h * 0.49));
    const alpha = (0.28 + rand() * 0.72) * (0.35 + 0.65 * fadeHorizon);
    const tone = rand();
    const rgb =
      tone > 0.72 ? '255, 244, 210' : tone > 0.35 ? '238, 247, 255' : '192, 224, 255';
    ctx.fillStyle = `rgba(${rgb}, ${alpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  // Handful of sparkling 4-point Christmas Eve hero stars scattered across the night sky
  for (let i = 0; i < 24; i++) {
    const x = rand() * w;
    const y = h * (0.06 + rand() * 0.33);
    const r = 4.5 + rand() * 7.0;
    ctx.save();
    ctx.translate(x, y);
    const glow = ctx.createRadialGradient(0, 0, 0.5, 0, 0, r * 1.6);
    glow.addColorStop(0, 'rgba(255, 252, 232, 0.96)');
    glow.addColorStop(0.35, 'rgba(218, 238, 255, 0.42)');
    glow.addColorStop(1, 'rgba(218, 238, 255, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.6, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 252, 238, 0.85)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-r, 0);
    ctx.lineTo(r, 0);
    ctx.moveTo(0, -r);
    ctx.lineTo(0, r);
    ctx.stroke();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Detailed luminous full Christmas Eve moon with subtle lunar maria, soft craters,
 * warm ivory-silver glow, and crisp limb radiance.
 */
function createMoonTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.clearRect(0, 0, 256, 256);

  const cx = 128;
  const cy = 128;
  const r = 98;

  // Soft outer moonlight rim halo integrated right around the lunar edge
  const rimGlow = ctx.createRadialGradient(cx, cy, r * 0.82, cx, cy, 126);
  rimGlow.addColorStop(0.0, 'rgba(255, 250, 232, 0.75)');
  rimGlow.addColorStop(0.45, 'rgba(220, 238, 255, 0.28)');
  rimGlow.addColorStop(1.0, 'rgba(180, 218, 255, 0.0)');
  ctx.fillStyle = rimGlow;
  ctx.fillRect(0, 0, 256, 256);

  // Clip lunar surface details cleanly to the moon disc
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();

  // Warm radiant ivory-silver lunar sphere gradient
  const discGrad = ctx.createRadialGradient(cx - 22, cy - 22, 12, cx, cy, r * 1.08);
  discGrad.addColorStop(0.0, '#fffdf5');
  discGrad.addColorStop(0.55, '#f6f1de');
  discGrad.addColorStop(0.86, '#dce4ee');
  discGrad.addColorStop(1.0, '#c2d0e2');
  ctx.fillStyle = discGrad;
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

  // Soft realistic lunar maria (dark silvery-slate plains)
  const maria: Array<[number, number, number, number, number]> = [
    [98, 96, 36, 26, 0.25],
    [142, 86, 28, 22, -0.35],
    [154, 126, 30, 24, 0.18],
    [116, 146, 24, 18, -0.22],
    [82, 126, 22, 18, 0.4],
    [136, 162, 18, 12, 0.1],
  ];
  for (const [mx, my, rx, ry, rot] of maria) {
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(rot);
    ctx.scale(1, ry / rx);
    const mGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, rx);
    mGrad.addColorStop(0.0, 'rgba(136, 152, 176, 0.44)');
    mGrad.addColorStop(0.62, 'rgba(156, 170, 192, 0.22)');
    mGrad.addColorStop(1.0, 'rgba(162, 174, 194, 0.0)');
    ctx.fillStyle = mGrad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Delicate lunar craters & bright highland ejecta specks
  let seed = 4729;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 28; i++) {
    const a = rand() * Math.PI * 2;
    const d = Math.sqrt(rand()) * (r * 0.86);
    const x = cx + Math.cos(a) * d;
    const y = cy + Math.sin(a) * d;
    const cr = 3 + rand() * 8.5;
    ctx.fillStyle = 'rgba(134, 148, 170, 0.22)';
    ctx.beginPath();
    ctx.arc(x, y, cr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 253, 244, 0.34)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(x - 0.8, y - 0.8, cr * 0.92, -Math.PI * 0.8, Math.PI * 0.2);
    ctx.stroke();
  }

  // Luminous atmospheric inner limb highlight
  const limb = ctx.createRadialGradient(cx, cy, r * 0.72, cx, cy, r);
  limb.addColorStop(0, 'rgba(255, 252, 238, 0)');
  limb.addColorStop(0.85, 'rgba(255, 252, 238, 0.22)');
  limb.addColorStop(1, 'rgba(255, 255, 248, 0.55)');
  ctx.fillStyle = limb;
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Painterly volumetric Christmas Eve night cloud sprite:
 * sculpted billowy cumulus/stratus layers with luminous silver-moonlit crests
 * and rich velvety twilight-indigo shadowed bases so clouds read clearly across the night sky.
 */
function createCloudTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 256);
  ctx.clearRect(0, 0, 512, 256);

  // 1. Soft dark twilight-indigo shadowed cloud belly for true volumetric depth
  const basePuffs: Array<[number, number, number, number]> = [
    [104, 166, 86, 36],
    [192, 170, 118, 44],
    [296, 168, 126, 46],
    [396, 166, 86, 36],
    [252, 152, 146, 50],
  ];
  for (const [x, y, rx, ry] of basePuffs) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, ry / rx);
    const grad = ctx.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx);
    grad.addColorStop(0.0, 'rgba(54, 86, 138, 0.88)');
    grad.addColorStop(0.55, 'rgba(34, 60, 106, 0.62)');
    grad.addColorStop(0.85, 'rgba(20, 40, 76, 0.24)');
    grad.addColorStop(1.0, 'rgba(16, 30, 58, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 2. Mid-body moonlit silver-blue billowy cloud domes
  const midPuffs: Array<[number, number, number, number]> = [
    [136, 140, 78, 46],
    [212, 124, 92, 58],
    [294, 128, 88, 54],
    [368, 142, 74, 42],
    [254, 108, 86, 56],
    [94, 154, 58, 30],
    [418, 154, 56, 30],
  ];
  for (const [x, y, rx, ry] of midPuffs) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, ry / rx);
    const grad = ctx.createRadialGradient(0, -rx * 0.22, rx * 0.05, 0, rx * 0.08, rx);
    grad.addColorStop(0.0, 'rgba(228, 242, 255, 0.90)');
    grad.addColorStop(0.42, 'rgba(156, 192, 236, 0.72)');
    grad.addColorStop(0.75, 'rgba(74, 112, 166, 0.34)');
    grad.addColorStop(1.0, 'rgba(42, 70, 118, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 3. Luminous moonlight silver-lining highlights kissing the upper billow crests
  const rimHighlights: Array<[number, number, number, number]> = [
    [254, 86, 72, 30],
    [194, 100, 62, 26],
    [314, 104, 60, 26],
    [142, 124, 48, 22],
    [368, 126, 46, 22],
  ];
  for (const [x, y, rx, ry] of rimHighlights) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, ry / rx);
    const hGrad = ctx.createRadialGradient(0, 0, 3, 0, 0, rx);
    hGrad.addColorStop(0.0, 'rgba(255, 253, 245, 0.84)');
    hGrad.addColorStop(0.48, 'rgba(226, 242, 255, 0.44)');
    hGrad.addColorStop(1.0, 'rgba(200, 226, 255, 0.0)');
    ctx.fillStyle = hGrad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * High-detail monochrome alpine rock-striation & wind-scoured snowfield detail texture
 * multiplied over mountain vertex colors to give craggy geological texture to peaks & ridges.
 */
function createAlpineMountainDetailTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#dcdcdc';
  ctx.fillRect(0, 0, 256, 256);

  let seed = 6421;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Diagonal rocky alpine strata & snow-filled gully striations
  for (let i = 0; i < 420; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const len = 14 + rand() * 44;
    const thick = 1.5 + rand() * 4.5;
    const ang = (rand() > 0.5 ? 0.52 : -0.52) + (rand() - 0.5) * 0.28;
    const bright = rand() > 0.48;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.fillStyle = bright ? 'rgba(255, 255, 255, 0.24)' : 'rgba(52, 68, 92, 0.26)';
    ctx.fillRect(-len * 0.5, -thick * 0.5, len, thick);
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(18, 4);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createProceduralTexturePack(renderer: THREE.WebGLRenderer): ProceduralTexturePack {
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const road = createSnowRoadTextures(maxAniso);
  const snowBankAlbedo = createSnowBankTexture(maxAniso);
  const woodAlbedo = createWoodTexture(maxAniso);
  const fenceWoodAlbedo = createFenceWoodTexture(maxAniso);
  const roofShingleAlbedo = createRoofShingleTexture(maxAniso);
  const chimneyBrickAlbedo = createChimneyBrickTexture(maxAniso);
  const barkAlbedo = createBarkTexture(maxAniso);
  const windowPaneAlbedo = createWindowPaneTexture();
  const iceAlbedo = createIceTexture(maxAniso);
  const knitStripeAlbedo = createKnitStripeTexture(maxAniso);
  const stakeStripeAlbedo = createStakeStripeTexture(maxAniso);
  const contactShadow = createContactShadowTexture();
  const warmGlowSprite = createWarmGlowSpriteTexture();
  const fairyGlowSprite = createFairyGlowSpriteTexture();
  const warmGroundPool = createWarmGroundPoolTexture();
  const lightBeam = createLightBeamTexture();
  const skyTexture = createNorthPoleSkyTexture();
  const moonTexture = createMoonTexture();
  const cloudTexture = createCloudTexture();
  const mountainTexture = createAlpineMountainDetailTexture(maxAniso);

  return {
    roadAlbedo: road.albedo,
    roadBump: road.bump,
    snowBankAlbedo,
    woodAlbedo,
    fenceWoodAlbedo,
    roofShingleAlbedo,
    chimneyBrickAlbedo,
    barkAlbedo,
    windowPaneAlbedo,
    iceAlbedo,
    knitStripeAlbedo,
    stakeStripeAlbedo,
    contactShadow,
    warmGlowSprite,
    fairyGlowSprite,
    warmGroundPool,
    lightBeam,
    skyTexture,
    moonTexture,
    cloudTexture,
    mountainTexture,
    dispose() {
      road.albedo.dispose();
      road.bump.dispose();
      snowBankAlbedo.dispose();
      woodAlbedo.dispose();
      fenceWoodAlbedo.dispose();
      roofShingleAlbedo.dispose();
      chimneyBrickAlbedo.dispose();
      barkAlbedo.dispose();
      windowPaneAlbedo.dispose();
      iceAlbedo.dispose();
      knitStripeAlbedo.dispose();
      stakeStripeAlbedo.dispose();
      contactShadow.dispose();
      warmGlowSprite.dispose();
      fairyGlowSprite.dispose();
      warmGroundPool.dispose();
      lightBeam.dispose();
      skyTexture.dispose();
      moonTexture.dispose();
      cloudTexture.dispose();
      mountainTexture.dispose();
    },
  };
}
