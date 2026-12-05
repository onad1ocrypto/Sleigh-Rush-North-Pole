export const FLIGHT_CAMERA_CONFIG = {
  CAM_X_FOLLOW: 0.72,
  LOOK_X_FOLLOW: 0.58,
  CAM_Y_OFFSET: 4.55,
  CAM_Y_ALT_PARALLAX: 0.94,
  LOOK_Y_OFFSET: 1.15,
  LOOK_Y_ALT_PARALLAX: 0.92,
  CAM_Z: 11.6,
  LOOK_Z: -24.5,
  OBSTACLE_VISIBLE_AHEAD_M: 195,
  OBSTACLE_VISIBLE_BEHIND_M: 18,
} as const;

export interface FlightCameraInput {
  visualX: number;
  visualY: number;
  shakeX?: number;
  shakeY?: number;
}

export interface FlightCameraPose {
  camX: number;
  camY: number;
  camZ: number;
  lookX: number;
  lookY: number;
  lookZ: number;
}

/**
 * Computes elevated third-person chase framing for airborne flight in Levels 2, 4, 6, and 10.
 * Keeps Santa, the sleigh, lantern, and four reindeer anchored cleanly in the lower viewport
 * across LOW / MID / HIGH altitude bands and Left / Center / Right lanes so upcoming obstacles
 * in the route ahead remain unobstructed and legible early enough to react.
 */
export function computeFlightCameraPose(input: FlightCameraInput): FlightCameraPose {
  const shakeX = input.shakeX ?? 0;
  const shakeY = input.shakeY ?? 0;
  return {
    camX: input.visualX * FLIGHT_CAMERA_CONFIG.CAM_X_FOLLOW + shakeX,
    camY:
      FLIGHT_CAMERA_CONFIG.CAM_Y_OFFSET +
      input.visualY * FLIGHT_CAMERA_CONFIG.CAM_Y_ALT_PARALLAX +
      shakeY,
    camZ: FLIGHT_CAMERA_CONFIG.CAM_Z,
    lookX: input.visualX * FLIGHT_CAMERA_CONFIG.LOOK_X_FOLLOW,
    lookY:
      FLIGHT_CAMERA_CONFIG.LOOK_Y_OFFSET +
      input.visualY * FLIGHT_CAMERA_CONFIG.LOOK_Y_ALT_PARALLAX,
    lookZ: FLIGHT_CAMERA_CONFIG.LOOK_Z,
  };
}
