import test from 'node:test';
import assert from 'node:assert/strict';
import { FLIGHT_CAMERA_CONFIG, computeFlightCameraPose } from './flightCamera';
import { LEVEL10_CONFIG } from './level10Core';

function projectPitchDeg(camY: number, camZ: number, targetY: number, targetZ: number): number {
  const dz = camZ - targetZ;
  const dy = targetY - camY;
  return (Math.atan2(dy, dz) * 180) / Math.PI;
}

test('flight camera framing keeps sleigh, Santa, lantern, and reindeer below center-lane forward sightlines across all 3 altitudes', () => {
  // Player targetFlightY values across LOW (0), MID (1), HIGH (2): altOffset - 0.52
  const bands = [
    { name: 'LOW', altOffset: -2.8 },
    { name: 'MID', altOffset: 0.0 },
    { name: 'HIGH', altOffset: 2.8 },
  ];

  // Player rig world-space bounds relative to visualY (ensemble scale 0.34):
  // - Santa hat tip at z=0: +1.84m
  // - Sleigh lantern core at z=-1.80: +1.96m
  // - Lead reindeer antlers at z=-4.80: +1.45m
  const santaTopRelY = 1.84;
  const lanternCoreRelY = 1.96;
  const deerTopRelY = 1.45;

  for (const band of bands) {
    const visualY = band.altOffset - 0.52;
    const pose = computeFlightCameraPose({ visualX: 0, visualY });

    // Camera must remain cleanly above Santa & sleigh lantern even at HIGH altitude
    assert.ok(
      pose.camY > visualY + lanternCoreRelY + 2.0,
      `${band.name}: camera Y (${pose.camY.toFixed(2)}) must sit >=2m above Santa lantern`,
    );

    const camCenterPitch = projectPitchDeg(pose.camY, pose.camZ, pose.lookY, pose.lookZ);
    const santaTopPitch = projectPitchDeg(pose.camY, pose.camZ, visualY + santaTopRelY, 0);
    const lanternPitch = projectPitchDeg(pose.camY, pose.camZ, visualY + lanternCoreRelY, -1.8);
    const deerTopPitch = projectPitchDeg(pose.camY, pose.camZ, visualY + deerTopRelY, -4.8);
    const playerMaxPitch = Math.max(santaTopPitch, lanternPitch, deerTopPitch);

    // Player silhouette must stay cleanly below viewport center (lower half of screen)
    assert.ok(
      playerMaxPitch < camCenterPitch - 2.0,
      `${band.name}: player silhouette pitch (${playerMaxPitch.toFixed(2)}deg) must stay well below camera center (${camCenterPitch.toFixed(2)}deg)`,
    );

    // Upcoming center-lane obstacles at same altitude (y = band.altOffset) from z=-20m..-180m
    // must project strictly ABOVE the highest point of the player sleigh/reindeer silhouette
    for (const obsZ of [-20, -45, -90, -150, -180]) {
      const obsCenterPitch = projectPitchDeg(pose.camY, pose.camZ, band.altOffset, obsZ);
      assert.ok(
        obsCenterPitch > playerMaxPitch + 2.0,
        `${band.name} z=${obsZ}: center-lane obstacle (${obsCenterPitch.toFixed(2)}deg) must sit strictly above sleigh/reindeer silhouette (${playerMaxPitch.toFixed(2)}deg)`,
      );
      // And must remain inside desktop vertical half-FOV (28 deg) with comfortable HUD margin
      assert.ok(
        Math.abs(obsCenterPitch - camCenterPitch) < 16,
        `${band.name} z=${obsZ}: obstacle must remain comfortably inside vertical FOV`,
      );
    }
  }
});

test('flight camera lateral tracking keeps forward corridor aligned in Left, Center, and Right lanes and provides >=5s lookahead at peak speed', () => {
  for (const laneX of [-3.6, 0, 3.6]) {
    const pose = computeFlightCameraPose({ visualX: laneX, visualY: -0.52 });
    const lateralOffset = Math.abs(pose.camX - laneX);
    assert.ok(
      lateralOffset <= 1.1,
      `laneX=${laneX}: camera lateral offset (${lateralOffset.toFixed(2)}m) should track lane tightly enough to avoid diagonal sleigh occlusion`,
    );
  }

  const reactionTimeSec =
    FLIGHT_CAMERA_CONFIG.OBSTACLE_VISIBLE_AHEAD_M / LEVEL10_CONFIG.MAX_FLIGHT_SPEED;
  assert.ok(
    reactionTimeSec >= 5.0,
    `Expected >= 5.0s forward visibility lead time at Level 10 peak speed, got ${reactionTimeSec.toFixed(2)}s`,
  );
});
