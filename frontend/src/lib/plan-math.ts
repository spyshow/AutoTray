export interface Point {
  x: number;
  y: number;
}

export type DistanceUnit = 'm' | 'mm';

/**
 * Calculates Euclidean distance between two points in intrinsic pixel coordinates.
 */
export function calculateDistance(p1: Point, p2: Point): number {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Calculates pixels-per-meter calibration scale factor based on 2 known points.
 * Enforces a minimum 20px threshold to avoid severe scale distortion.
 */
export function calculatePixelsPerMeter(
  p1: Point,
  p2: Point,
  distance: number,
  unit: DistanceUnit = 'm'
): { pixelsPerMeter: number; pixelDistance: number } {
  const pixelDistance = calculateDistance(p1, p2);

  if (pixelDistance < 20) {
    throw new Error('Calibration distance is too short (minimum 20 pixels required for accurate scaling).');
  }

  if (!distance || distance <= 0) {
    throw new Error('Reference dimension must be greater than zero.');
  }

  const distanceMeters = unit === 'mm' ? distance / 1000 : distance;
  const pixelsPerMeter = pixelDistance / distanceMeters;

  return {
    pixelsPerMeter: Number(pixelsPerMeter.toFixed(4)),
    pixelDistance: Number(pixelDistance.toFixed(2)),
  };
}

/**
 * Calculates horizontal branch length in meters from two 2D points and pixel scale.
 */
export function calculateBranchLength(
  p1: Point,
  p2: Point,
  pixelsPerMeter: number
): number {
  if (!pixelsPerMeter || pixelsPerMeter <= 0) return 0;
  const pxDist = calculateDistance(p1, p2);
  const lengthM = pxDist / pixelsPerMeter;
  return Math.round(lengthM * 100) / 100;
}

/**
 * Applies angle snap when holding Shift key during drawing.
 * Snaps to 0°, 45°, 90°, 135°, 180°, -135°, -90°, -45°.
 */
export function applyOrthogonalSnap(
  p1: Point,
  current: Point,
  snapAngles: number[] = [0, 45, 90, 135, 180, 225, 270, 315]
): Point {
  const dx = current.x - p1.x;
  const dy = current.y - p1.y;
  const distance = Math.sqrt(dx * dx + dy * dy);
  if (distance === 0) return { ...current };

  // Angle in degrees (-180 to 180)
  let angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  if (angleDeg < 0) angleDeg += 360;

  // Find closest snap angle
  let closestAngle = snapAngles[0];
  let minDiff = 360;

  for (const targetAngle of snapAngles) {
    let diff = Math.abs(angleDeg - targetAngle);
    if (diff > 180) diff = 360 - diff;
    if (diff < minDiff) {
      minDiff = diff;
      closestAngle = targetAngle;
    }
  }

  const rad = (closestAngle * Math.PI) / 180;
  return {
    x: Math.round(p1.x + distance * Math.cos(rad)),
    y: Math.round(p1.y + distance * Math.sin(rad)),
  };
}

/**
 * Finds the nearest node within snap radius in pixel space.
 */
export function findNearestNode(
  point: Point,
  nodePositions: Record<string, { x: number; y: number; level: string }>,
  activeLevel: string,
  snapRadiusPx: number = 15
): string | null {
  let nearestId: string | null = null;
  let minDistance = snapRadiusPx;

  for (const [nodeId, pos] of Object.entries(nodePositions)) {
    if (pos.level !== activeLevel) continue;
    const dist = calculateDistance(point, { x: pos.x, y: pos.y });
    if (dist <= minDistance) {
      minDistance = dist;
      nearestId = nodeId;
    }
  }

  return nearestId;
}

/**
 * Converts screen/client coordinates (relative to viewer container)
 * to intrinsic drawing coordinates, taking pan, zoom, and rotation into account.
 */
export function screenToIntrinsic(
  screenPoint: Point,
  pan: Point,
  zoom: number,
  rotation: number = 0
): Point {
  const dx = screenPoint.x - pan.x;
  const dy = screenPoint.y - pan.y;
  const unscaledX = dx / zoom;
  const unscaledY = dy / zoom;

  if (!rotation || rotation === 0) {
    return { x: unscaledX, y: unscaledY };
  }

  // Rotate by -rotation degrees around origin
  const rad = (-rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  return {
    x: unscaledX * cos - unscaledY * sin,
    y: unscaledX * sin + unscaledY * cos,
  };
}

/**
 * Converts intrinsic drawing coordinates to screen/client coordinates (relative to viewer container).
 */
export function intrinsicToScreen(
  intrinsicPoint: Point,
  pan: Point,
  zoom: number,
  rotation: number = 0
): Point {
  if (!rotation || rotation === 0) {
    return {
      x: pan.x + intrinsicPoint.x * zoom,
      y: pan.y + intrinsicPoint.y * zoom,
    };
  }

  const rad = (rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rotX = intrinsicPoint.x * cos - intrinsicPoint.y * sin;
  const rotY = intrinsicPoint.x * sin + intrinsicPoint.y * cos;

  return {
    x: pan.x + rotX * zoom,
    y: pan.y + rotY * zoom,
  };
}

/**
 * Calculates the rotated center offset of the drawing.
 */
export function calculateRotatedCenter(
  width: number,
  height: number,
  rotation: number = 0
): Point {
  const cx = width / 2;
  const cy = height / 2;
  if (!rotation || rotation === 0) return { x: cx, y: cy };

  const rad = (rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  return {
    x: cx * cos - cy * sin,
    y: cx * sin + cy * cos,
  };
}

