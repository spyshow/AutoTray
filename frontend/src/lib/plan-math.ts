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

/**
 * Calculates updated pan coordinates when zooming into an anchor point (e.g. mouse cursor or screen center)
 * such that the intrinsic point directly under the anchor stays stationary on the screen.
 * Mathematically invariant across all rotations (0°, 90°, 180°, 270°).
 */
export function calculateZoomPan(
  anchorScreen: Point,
  currentPan: Point,
  currentZoom: number,
  newZoom: number
): Point {
  if (currentZoom <= 0) return currentPan;
  const ratio = newZoom / currentZoom;
  return {
    x: anchorScreen.x - (anchorScreen.x - currentPan.x) * ratio,
    y: anchorScreen.y - (anchorScreen.y - currentPan.y) * ratio,
  };
}

/**
 * Calculates total length of a polyline in meters given an array of points and pixels-per-meter scale.
 */
export function calculatePolylineLength(points: Point[], pixelsPerMeter: number): number {
  if (!pixelsPerMeter || pixelsPerMeter <= 0 || points.length < 2) return 0;
  let totalPx = 0;
  for (let i = 0; i < points.length - 1; i++) {
    totalPx += calculateDistance(points[i], points[i + 1]);
  }
  return Math.round((totalPx / pixelsPerMeter) * 100) / 100;
}

/**
 * Calculates the midpoint along the cumulative length of a polyline and the tangent vector of the containing segment.
 */
export function getPolylineMidpoint(points: Point[]): {
  point: Point;
  dx: number;
  dy: number;
  segmentLen: number;
  totalLen: number;
} {
  if (points.length === 0) {
    return { point: { x: 0, y: 0 }, dx: 1, dy: 0, segmentLen: 0, totalLen: 0 };
  }
  if (points.length === 1) {
    return { point: points[0], dx: 1, dy: 0, segmentLen: 0, totalLen: 0 };
  }
  if (points.length === 2) {
    const dx = points[1].x - points[0].x;
    const dy = points[1].y - points[0].y;
    const d = Math.hypot(dx, dy);
    return {
      point: { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 },
      dx,
      dy,
      segmentLen: d,
      totalLen: d,
    };
  }

  // Calculate segment lengths and total length
  const segLengths: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const d = calculateDistance(points[i], points[i + 1]);
    segLengths.push(d);
    totalLen += d;
  }

  const halfLen = totalLen / 2;
  let accumulated = 0;
  for (let i = 0; i < segLengths.length; i++) {
    const d = segLengths[i];
    if (accumulated + d >= halfLen || i === segLengths.length - 1) {
      const remaining = halfLen - accumulated;
      const t = d > 0 ? remaining / d : 0.5;
      const p1 = points[i];
      const p2 = points[i + 1];
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      return {
        point: {
          x: p1.x + t * dx,
          y: p1.y + t * dy,
        },
        dx,
        dy,
        segmentLen: d,
        totalLen,
      };
    }
    accumulated += d;
  }

  return {
    point: points[Math.floor(points.length / 2)],
    dx: 1,
    dy: 0,
    segmentLen: 0,
    totalLen,
  };
}

export interface BranchBadgeLayout {
  isShortBranch: boolean;
  badgeX: number;
  badgeY: number;
  leader?: {
    lineStart: Point;
    lineEnd: Point;
    arrowTip: Point;
    arrowWing1: Point;
    arrowWing2: Point;
  };
}

export interface BranchBadgeInput {
  branchId: string;
  posA: Point;
  posB: Point;
  badgeW: number;
  badgeH?: number;
  isVertical?: boolean;
  waypoints?: Point[];
  badgeOffset?: Point;
}

/**
 * Computes a branch badge layout using an explicit user-dragged offset from the
 * polyline midpoint, drawing a dashed leader line + arrow when offset far enough.
 */
export function computeCustomOffsetBranchBadgeLayout(
  posA: Point,
  posB: Point,
  badgeOffset: Point,
  badgeW: number,
  badgeH: number = 16,
  isVertical: boolean = false,
  waypoints?: Point[]
): BranchBadgeLayout {
  const allPoints = waypoints && waypoints.length > 0 ? [posA, ...waypoints, posB] : [posA, posB];
  const { point: midPt } = getPolylineMidpoint(allPoints);
  const badgeX = Math.round(midPt.x + badgeOffset.x);
  const badgeY = Math.round(midPt.y + badgeOffset.y);
  const dist = Math.hypot(badgeOffset.x, badgeOffset.y);

  if (dist < 14) {
    return {
      isShortBranch: false,
      badgeX,
      badgeY,
    };
  }

  const ux = badgeOffset.x / dist;
  const uy = badgeOffset.y / dist;
  const halfH = badgeH / 2;

  const tipDist = isVertical ? 8 : 0;
  const arrowTip = {
    x: midPt.x + ux * tipDist,
    y: midPt.y + uy * tipDist,
  };

  const arrowLen = 7;
  const arrowHalfWidth = 3.5;
  const baseX = arrowTip.x + ux * arrowLen;
  const baseY = arrowTip.y + uy * arrowLen;

  const px = -uy * arrowHalfWidth;
  const py = ux * arrowHalfWidth;

  const arrowWing1 = { x: baseX + px, y: baseY + py };
  const arrowWing2 = { x: baseX - px, y: baseY - py };

  const lineStart = {
    x: badgeX - ux * halfH,
    y: badgeY - uy * halfH,
  };
  const lineEnd = { x: baseX, y: baseY };

  return {
    isShortBranch: true,
    badgeX,
    badgeY,
    leader: {
      lineStart,
      lineEnd,
      arrowTip,
      arrowWing1,
      arrowWing2,
    },
  };
}

function computeBranchBadgeLayoutInternal(
  posA: Point,
  posB: Point,
  badgeW: number,
  rotation: number = 0,
  offsetDistance: number = 38,
  isVertical: boolean = false,
  waypoints?: Point[],
  sideSign: 1 | -1 = 1,
  badgeH: number = 16,
  forceCallout: boolean = false
): BranchBadgeLayout {
  const allPoints = waypoints && waypoints.length > 0 ? [posA, ...waypoints, posB] : [posA, posB];
  const { point: midPt, dx, dy, segmentLen, totalLen } = getPolylineMidpoint(allPoints);
  const midX = midPt.x;
  const midY = midPt.y;
  const branchLen = totalLen;

  // Clearance threshold: badge width + 28px safety margin
  const clearanceThreshold = badgeW + 28;
  const isShortBranch = forceCallout || isVertical || branchLen < clearanceThreshold;

  if (!isShortBranch) {
    return {
      isShortBranch: false,
      badgeX: midX,
      badgeY: midY,
    };
  }

  // Calculate viewer "screen up" and "screen right" vectors in drawing coordinate space
  const rad = (rotation * Math.PI) / 180;
  const screenUp = { x: -Math.sin(rad), y: -Math.cos(rad) };
  const screenRight = { x: Math.cos(rad), y: -Math.sin(rad) };
  const halfH = badgeH / 2;

  // Special handling for vertical risers or zero-length branches (coincident nodes)
  if (branchLen < 1 || isVertical) {
    // Offset toward screen top-right (or opposite when sideSign = -1) so badge avoids node label
    const dirX = screenRight.x * 0.85 + screenUp.x * 0.55;
    const dirY = screenRight.y * 0.85 + screenUp.y * 0.55;
    const dirLen = Math.hypot(dirX, dirY) || 1;
    const effectiveN = {
      x: (dirX / dirLen) * sideSign,
      y: (dirY / dirLen) * sideSign,
    };

    const offset = Math.max(offsetDistance, 48);
    const badgeX = midX + effectiveN.x * offset;
    const badgeY = midY + effectiveN.y * offset;

    // Arrowhead points toward node perimeter (stopping 8px from node center)
    const tipDist = 8;
    const arrowTip = {
      x: midX + effectiveN.x * tipDist,
      y: midY + effectiveN.y * tipDist,
    };

    const arrowLen = 7;
    const arrowHalfWidth = 3.5;
    const baseX = arrowTip.x + effectiveN.x * arrowLen;
    const baseY = arrowTip.y + effectiveN.y * arrowLen;

    const px = -effectiveN.y * arrowHalfWidth;
    const py = effectiveN.x * arrowHalfWidth;

    const arrowWing1 = { x: baseX + px, y: baseY + py };
    const arrowWing2 = { x: baseX - px, y: baseY - py };

    const lineStart = {
      x: badgeX - effectiveN.x * halfH,
      y: badgeY - effectiveN.y * halfH,
    };
    const lineEnd = { x: baseX, y: baseY };

    return {
      isShortBranch: true,
      badgeX,
      badgeY,
      leader: {
        lineStart,
        lineEnd,
        arrowTip,
        arrowWing1,
        arrowWing2,
      },
    };
  }

  // Calculate unit tangent and normal vectors along the midpoint segment (avoiding polyline distortion)
  const segLen = segmentLen > 0 ? segmentLen : Math.hypot(dx, dy) || branchLen;
  const tx = dx / segLen;
  const ty = dy / segLen;

  // Two candidate normals perpendicular to the branch
  const n1 = { x: -ty, y: tx };
  const n2 = { x: ty, y: -tx };

  // Select the normal that points more toward the top of the viewer screen
  const dot1 = n1.x * screenUp.x + n1.y * screenUp.y;
  const dot2 = n2.x * screenUp.x + n2.y * screenUp.y;

  let chosenN: Point;
  if (Math.abs(dot1 - dot2) > 0.001) {
    chosenN = dot1 > dot2 ? n1 : n2;
  } else {
    // Tie-breaker: pick the one pointing toward screen right
    const dotR1 = n1.x * screenRight.x + n1.y * screenRight.y;
    chosenN = dotR1 >= 0 ? n1 : n2;
  }

  const effectiveN = {
    x: chosenN.x * sideSign,
    y: chosenN.y * sideSign,
  };

  const badgeX = midX + effectiveN.x * offsetDistance;
  const badgeY = midY + effectiveN.y * offsetDistance;

  // Leader line & arrow geometry
  const lx = -effectiveN.x;
  const ly = -effectiveN.y;

  // Arrowhead pointing at (midX, midY)
  const arrowLen = 7;
  const arrowHalfWidth = 3.5;
  const baseX = midX - lx * arrowLen;
  const baseY = midY - ly * arrowLen;

  // Perpendicular to leader vector
  const px = -ly * arrowHalfWidth;
  const py = lx * arrowHalfWidth;

  const arrowTip = { x: midX, y: midY };
  const arrowWing1 = { x: baseX + px, y: baseY + py };
  const arrowWing2 = { x: baseX - px, y: baseY - py };

  // Leader line connects badge boundary to arrowhead base
  const lineStart = {
    x: badgeX - effectiveN.x * halfH,
    y: badgeY - effectiveN.y * halfH,
  };
  const lineEnd = { x: baseX, y: baseY };

  return {
    isShortBranch: true,
    badgeX,
    badgeY,
    leader: {
      lineStart,
      lineEnd,
      arrowTip,
      arrowWing1,
      arrowWing2,
    },
  };
}

/**
 * Calculates badge placement and optional leader line/arrowhead when branch length
 * is too short to display the badge directly over the tray run.
 * Supports multi-segment polylines with bends/waypoints and alternating callout sides.
 */
export function calculateBranchBadgeLayout(
  posA: Point,
  posB: Point,
  badgeW: number,
  rotation: number = 0,
  offsetDistance: number = 38,
  isVertical: boolean = false,
  waypoints?: Point[],
  sideSign: 1 | -1 = 1,
  badgeH: number = 16
): BranchBadgeLayout {
  return computeBranchBadgeLayoutInternal(
    posA,
    posB,
    badgeW,
    rotation,
    offsetDistance,
    isVertical,
    waypoints,
    sideSign,
    badgeH,
    false
  );
}

interface PlacedBadgeBox {
  cx: number;
  cy: number;
  w: number;
  h: number;
}

function computeBoxOverlapArea(
  cx: number,
  cy: number,
  w: number,
  h: number,
  placed: PlacedBadgeBox[]
): number {
  let area = 0;
  for (const box of placed) {
    const overlapX = (w + box.w) / 2 + 6 - Math.abs(cx - box.cx);
    const overlapY = (h + box.h) / 2 + 4 - Math.abs(cy - box.cy);
    if (overlapX > 0 && overlapY > 0) {
      area += overlapX * overlapY;
    }
  }
  return area;
}

/**
 * Computes collision-free badge layouts for all visible branches on a floor level.
 * Alternates neighboring short branch callouts above/below the tray run and staggers
 * leader distances when both sides are crowded so badges never stack on top of each other.
 */
export function calculateLevelBranchBadgeLayouts(
  branches: BranchBadgeInput[],
  rotation: number = 0,
  baseHorizontalOffset: number = 28,
  baseVerticalOffset: number = 42
): Record<string, BranchBadgeLayout> {
  const result: Record<string, BranchBadgeLayout> = {};
  const placedBoxes: PlacedBadgeBox[] = [];
  const origin: Point = { x: 0, y: 0 };

  branches.forEach((branch, idx) => {
    const badgeH = branch.badgeH ?? 16;
    const isVertical = Boolean(branch.isVertical);
    const baseOffset = isVertical ? baseVerticalOffset : baseHorizontalOffset;

    if (branch.badgeOffset) {
      const customLayout = computeCustomOffsetBranchBadgeLayout(
        branch.posA,
        branch.posB,
        branch.badgeOffset,
        branch.badgeW,
        badgeH,
        isVertical,
        branch.waypoints
      );
      const customScreen = intrinsicToScreen(
        { x: customLayout.badgeX, y: customLayout.badgeY },
        origin,
        1,
        rotation
      );
      placedBoxes.push({
        cx: customScreen.x,
        cy: customScreen.y,
        w: branch.badgeW,
        h: badgeH,
      });
      result[`${branch.branchId}-${idx}`] = customLayout;
      if (!(branch.branchId in result)) {
        result[branch.branchId] = customLayout;
      }
      return;
    }

    const initial = computeBranchBadgeLayoutInternal(
      branch.posA,
      branch.posB,
      branch.badgeW,
      rotation,
      baseOffset,
      isVertical,
      branch.waypoints,
      1,
      badgeH,
      false
    );

    const initialScreen = intrinsicToScreen(
      { x: initial.badgeX, y: initial.badgeY },
      origin,
      1,
      rotation
    );

    let chosenLayout: BranchBadgeLayout | null = null;
    let chosenScreen: Point | null = null;

    if (!initial.isShortBranch) {
      const overlapArea = computeBoxOverlapArea(
        initialScreen.x,
        initialScreen.y,
        branch.badgeW,
        badgeH,
        placedBoxes
      );
      if (overlapArea === 0) {
        chosenLayout = initial;
        chosenScreen = initialScreen;
      }
    }

    if (!chosenLayout) {
      // Determine screen normal direction to compute safe clearance for vertical segments & risers
      const allPoints =
        branch.waypoints && branch.waypoints.length > 0
          ? [branch.posA, ...branch.waypoints, branch.posB]
          : [branch.posA, branch.posB];
      const { point: midPt } = getPolylineMidpoint(allPoints);
      const probe = computeBranchBadgeLayoutInternal(
        branch.posA,
        branch.posB,
        branch.badgeW,
        rotation,
        10,
        isVertical,
        branch.waypoints,
        1,
        badgeH,
        true
      );
      const midScreen = intrinsicToScreen(midPt, origin, 1, rotation);
      const probeScreen = intrinsicToScreen(
        { x: probe.badgeX, y: probe.badgeY },
        origin,
        1,
        rotation
      );
      const snx = probeScreen.x - midScreen.x;
      const sny = probeScreen.y - midScreen.y;
      const snLen = Math.hypot(snx, sny) || 1;
      const unitScreenN = { x: snx / snLen, y: sny / snLen };

      const effectiveBaseOffset = isVertical
        ? Math.max(baseVerticalOffset, 48)
        : Math.max(
            baseHorizontalOffset,
            Math.abs(unitScreenN.x) * (branch.badgeW / 2 + 12)
          );

      const stepX =
        Math.abs(unitScreenN.x) > 0.1
          ? (branch.badgeW + 8) / Math.abs(unitScreenN.x)
          : Infinity;
      const stepY =
        Math.abs(unitScreenN.y) > 0.1
          ? (badgeH + 6) / Math.abs(unitScreenN.y)
          : Infinity;
      const step = Math.max(22, Math.min(stepX, stepY));

      const candidates: Array<{ sideSign: 1 | -1; offset: number }> = [
        { sideSign: 1, offset: effectiveBaseOffset },
        { sideSign: -1, offset: effectiveBaseOffset },
        { sideSign: 1, offset: effectiveBaseOffset + step },
        { sideSign: -1, offset: effectiveBaseOffset + step },
        { sideSign: 1, offset: effectiveBaseOffset + step * 2 },
        { sideSign: -1, offset: effectiveBaseOffset + step * 2 },
      ];

      let bestLayout: BranchBadgeLayout | null = null;
      let bestScreen: Point | null = null;
      let minOverlapArea = Infinity;

      for (const candidate of candidates) {
        const layout = computeBranchBadgeLayoutInternal(
          branch.posA,
          branch.posB,
          branch.badgeW,
          rotation,
          candidate.offset,
          isVertical,
          branch.waypoints,
          candidate.sideSign,
          badgeH,
          true
        );
        const screenCenter = intrinsicToScreen(
          { x: layout.badgeX, y: layout.badgeY },
          origin,
          1,
          rotation
        );
        const area = computeBoxOverlapArea(
          screenCenter.x,
          screenCenter.y,
          branch.badgeW,
          badgeH,
          placedBoxes
        );

        if (area === 0) {
          chosenLayout = layout;
          chosenScreen = screenCenter;
          break;
        }
        if (area < minOverlapArea) {
          minOverlapArea = area;
          bestLayout = layout;
          bestScreen = screenCenter;
        }
      }

      if (!chosenLayout) {
        chosenLayout = bestLayout || initial;
        chosenScreen = bestScreen || initialScreen;
      }
    }

    placedBoxes.push({
      cx: chosenScreen!.x,
      cy: chosenScreen!.y,
      w: branch.badgeW,
      h: badgeH,
    });

    result[`${branch.branchId}-${idx}`] = chosenLayout;
    if (!(branch.branchId in result)) {
      result[branch.branchId] = chosenLayout;
    }
  });

  return result;
}

export interface EquipmentDropItem {
  nodeId: string;
  branchId?: string;
  lengthM?: number;
  extraCableM?: number;
  elevationM?: number;
  racewayType?: 'tray' | 'conduit';
  conduitType?: 'EMT' | 'RGS' | 'PVC' | 'FMC';
}

export interface EquipmentDropGroup {
  parentNodeId: string;
  parentPosition: Point;
  boxPosition: Point;
  drops: EquipmentDropItem[];
  branchIds: string[];
  boxWidth: number;
  boxHeight: number;
  headerHeight: number;
  rowHeight: number;
}

/**
 * Computes a default intrinsic position for a rectangular equipment drop box beside its parent node,
 * preferring right -> left -> down -> up in screen coordinates (accounting for floor plan rotation)
 * and clamping within the drawing canvas bounds when `drawingSize` is provided.
 */
export function computeDefaultDropBoxPosition(
  parentPos: Point,
  boxWidth: number,
  boxHeight: number,
  drawingSize?: { width: number; height: number },
  rotation: number = 0
): Point {
  const offsetX = Math.max(75, Math.round(boxWidth / 2 + 15));
  const offsetY = Math.max(55, Math.round(boxHeight / 2 + 15));

  const screenOffsets: Point[] = [
    { x: offsetX, y: 0 },
    { x: -offsetX, y: 0 },
    { x: 0, y: offsetY },
    { x: 0, y: -offsetY },
  ];

  const candidates = screenOffsets.map((off) => {
    const intrinsicOff = screenToIntrinsic(off, { x: 0, y: 0 }, 1, rotation);
    return {
      x: parentPos.x + intrinsicOff.x,
      y: parentPos.y + intrinsicOff.y,
    };
  });

  if (!drawingSize || drawingSize.width <= 0 || drawingSize.height <= 0) {
    return {
      x: Math.round(candidates[0].x) || 0,
      y: Math.round(candidates[0].y) || 0,
    };
  }

  const normRot = ((rotation % 360) + 360) % 360;
  const isSideways = normRot === 90 || normRot === 270;
  const halfW = isSideways ? boxHeight / 2 : boxWidth / 2;
  const halfH = isSideways ? boxWidth / 2 : boxHeight / 2;
  const pad = 8;

  const minX = Math.min(drawingSize.width / 2, halfW + pad);
  const maxX = Math.max(drawingSize.width / 2, drawingSize.width - halfW - pad);
  const minY = Math.min(drawingSize.height / 2, halfH + pad);
  const maxY = Math.max(drawingSize.height / 2, drawingSize.height - halfH - pad);

  const fitting = candidates.find(
    (c) => c.x >= minX && c.x <= maxX && c.y >= minY && c.y <= maxY
  );
  if (fitting) {
    return {
      x: Math.round(fitting.x) || 0,
      y: Math.round(fitting.y) || 0,
    };
  }

  return {
    x: Math.round(Math.min(Math.max(candidates[0].x, minX), maxX)) || 0,
    y: Math.round(Math.min(Math.max(candidates[0].y, minY), maxY)) || 0,
  };
}

/**
 * Groups equipment drop endpoints attached to parent tray nodes on the active floor level.
 * Detects drops either via explicit `parent_node_id` on `nodePositions` or via same-level
 * vertical branches terminating at leaf equipment nodes (nodes with no horizontal tray branches).
 */
export function groupLevelEquipmentDrops(
  nodePositions: Record<
    string,
    { x: number; y: number; level: string; elevation_m?: number; parent_node_id?: string }
  >,
  branches: Array<{
    branch_id: string;
    node_from: string;
    node_to: string;
    level: string;
    branch_type: string;
    length_m: number;
    extra_cable_m?: number;
    raceway_type?: 'tray' | 'conduit';
    conduit_type?: 'EMT' | 'RGS' | 'PVC' | 'FMC';
  }>,
  activeLevel: string,
  options?: { drawingSize?: { width: number; height: number }; rotation?: number }
): {
  groups: EquipmentDropGroup[];
  groupedDropNodeIds: Set<string>;
  groupedVerticalBranchIds: Set<string>;
} {
  const groupsMap = new Map<string, Map<string, EquipmentDropItem>>();
  const groupedDropNodeIds = new Set<string>();
  const groupedVerticalBranchIds = new Set<string>();

  // Identify nodes that participate in horizontal tray branches (main tray network nodes)
  const horizontalNodes = new Set<string>();
  branches.forEach((b) => {
    if (b.branch_type === 'horizontal') {
      if (b.node_from) horizontalNodes.add(b.node_from);
      if (b.node_to) horizontalNodes.add(b.node_to);
    }
  });

  const addDropToParent = (parentId: string, item: EquipmentDropItem) => {
    if (!parentId || parentId === item.nodeId) return;
    const parentPos = nodePositions[parentId];
    if (!parentPos || parentPos.level !== activeLevel) return;

    if (!groupsMap.has(parentId)) {
      groupsMap.set(parentId, new Map());
    }
    const parentDrops = groupsMap.get(parentId)!;
    const existing = parentDrops.get(item.nodeId);
    parentDrops.set(item.nodeId, {
      nodeId: item.nodeId,
      branchId: item.branchId ?? existing?.branchId,
      lengthM: item.lengthM ?? existing?.lengthM,
      extraCableM: item.extraCableM ?? existing?.extraCableM,
      elevationM: item.elevationM ?? existing?.elevationM,
      racewayType: item.racewayType ?? existing?.racewayType,
      conduitType: item.conduitType ?? existing?.conduitType,
    });
    groupedDropNodeIds.add(item.nodeId);
    if (item.branchId) {
      groupedVerticalBranchIds.add(item.branchId);
    }
  };

  // 1. Explicit parent_node_id associations on activeLevel
  for (const [nodeId, pos] of Object.entries(nodePositions)) {
    if (pos.level !== activeLevel) continue;
    if (pos.parent_node_id && pos.parent_node_id !== nodeId) {
      const parentPos = nodePositions[pos.parent_node_id];
      if (parentPos && parentPos.level === activeLevel) {
        addDropToParent(pos.parent_node_id, {
          nodeId,
          elevationM: pos.elevation_m,
        });
      }
    }
  }

  // 2. Same-level vertical drop branches connecting a parent node to a leaf drop node
  branches.forEach((b) => {
    if (b.level !== activeLevel || b.branch_type !== 'vertical') return;
    const posFrom = nodePositions[b.node_from];
    const posTo = nodePositions[b.node_to];
    if (!posFrom || !posTo) return;
    if (posFrom.level !== activeLevel || posTo.level !== activeLevel) return;

    // Case A: node_to explicitly points to node_from as parent, or node_to is a leaf (no horizontal branches)
    if (
      posTo.parent_node_id === b.node_from ||
      (!posFrom.parent_node_id && !horizontalNodes.has(b.node_to))
    ) {
      addDropToParent(b.node_from, {
        nodeId: b.node_to,
        branchId: b.branch_id,
        lengthM: b.length_m,
        extraCableM: b.extra_cable_m,
        elevationM: posTo.elevation_m,
        racewayType: b.raceway_type,
        conduitType: b.conduit_type,
      });
    } else if (posFrom.parent_node_id === b.node_to) {
      addDropToParent(b.node_to, {
        nodeId: b.node_from,
        branchId: b.branch_id,
        lengthM: b.length_m,
        extraCableM: b.extra_cable_m,
        elevationM: posFrom.elevation_m,
        racewayType: b.raceway_type,
        conduitType: b.conduit_type,
      });
    }
  });

  // Build final EquipmentDropGroup array with rectangular layout metrics
  const headerHeight = 20;
  const rowHeight = 20;
  const paddingY = 6;
  const groups: EquipmentDropGroup[] = [];

  for (const [parentNodeId, dropsMap] of groupsMap.entries()) {
    const parentPos = nodePositions[parentNodeId];
    if (!parentPos || dropsMap.size === 0) continue;

    const drops = Array.from(dropsMap.values());
    const branchIds = drops.map((d) => d.branchId).filter((id): id is string => Boolean(id));

    const maxChars = Math.max(12, ...drops.map((d) => d.nodeId.length));
    const boxWidth = Math.max(120, Math.round(maxChars * 6.6 + 52));
    const boxHeight = headerHeight + drops.length * rowHeight + paddingY;

    // Anchor rectangle at the first drop's position, or place beside parent within bounds if missing/coincident
    const firstDropPos = nodePositions[drops[0].nodeId];
    let boxPos: Point = firstDropPos
      ? { x: firstDropPos.x, y: firstDropPos.y }
      : computeDefaultDropBoxPosition(
          parentPos,
          boxWidth,
          boxHeight,
          options?.drawingSize,
          options?.rotation ?? 0
        );

    if (calculateDistance(parentPos, boxPos) < 15) {
      boxPos = computeDefaultDropBoxPosition(
        parentPos,
        boxWidth,
        boxHeight,
        options?.drawingSize,
        options?.rotation ?? 0
      );
    }

    groups.push({
      parentNodeId,
      parentPosition: { x: parentPos.x, y: parentPos.y },
      boxPosition: boxPos,
      drops,
      branchIds,
      boxWidth,
      boxHeight,
      headerHeight,
      rowHeight,
    });
  }

  return {
    groups,
    groupedDropNodeIds,
    groupedVerticalBranchIds,
  };
}

/**
 * Returns the default elevation (in meters) for nodes placed on `activeLevel`.
 * Uses explicit `levelDefaultElevationM` when provided; otherwise falls back to
 * the last entered elevation for nodes placed on `activeLevel`, preferring
 * primary tray nodes (without `parent_node_id`) in insertion order.
 */
export function getLastLevelElevation(
  nodePositions:
    | Record<string, { level: string; elevation_m?: number; parent_node_id?: string }>
    | undefined,
  activeLevel: string,
  levelDefaultElevationM?: number
): number | undefined {
  if (typeof levelDefaultElevationM === 'number' && !Number.isNaN(levelDefaultElevationM)) {
    return levelDefaultElevationM;
  }
  if (!nodePositions) return undefined;
  let lastPrimaryElevation: number | undefined;
  let lastAnyElevation: number | undefined;

  for (const pos of Object.values(nodePositions)) {
    if (pos.level !== activeLevel) continue;
    if (typeof pos.elevation_m === 'number' && !Number.isNaN(pos.elevation_m)) {
      lastAnyElevation = pos.elevation_m;
      if (!pos.parent_node_id) {
        lastPrimaryElevation = pos.elevation_m;
      }
    }
  }

  return lastPrimaryElevation ?? lastAnyElevation;
}

export interface LevelAlignmentMetadata {
  referenceOrigin?: Point;
  pixelsPerMeter?: number;
  rotation?: number;
}

/**
 * Maps a 2D point from `sourcePlan` to `targetPlan` using each level's `referenceOrigin`,
 * `pixelsPerMeter` scale factor, and `rotation`.
 * Falls back to raw `(sourcePoint.x, sourcePoint.y)` if either level lacks a `referenceOrigin`.
 */
export function mapPointBetweenLevels(
  sourcePoint: Point,
  sourcePlan?: LevelAlignmentMetadata,
  targetPlan?: LevelAlignmentMetadata
): Point {
  if (!sourcePlan?.referenceOrigin || !targetPlan?.referenceOrigin) {
    return {
      x: Math.round(sourcePoint.x),
      y: Math.round(sourcePoint.y),
    };
  }

  const dx1 = sourcePoint.x - sourcePlan.referenceOrigin.x;
  const dy1 = sourcePoint.y - sourcePlan.referenceOrigin.y;

  const ppm1 = sourcePlan.pixelsPerMeter && sourcePlan.pixelsPerMeter > 0 ? sourcePlan.pixelsPerMeter : 0;
  const ppm2 = targetPlan.pixelsPerMeter && targetPlan.pixelsPerMeter > 0 ? targetPlan.pixelsPerMeter : 0;
  const scaleRatio = ppm1 > 0 && ppm2 > 0 ? ppm2 / ppm1 : 1;

  const rot1 = sourcePlan.rotation || 0;
  const rot2 = targetPlan.rotation || 0;
  const deltaRotDeg = rot1 - rot2;
  const rad = (deltaRotDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const rotatedDx = dx1 * cos - dy1 * sin;
  const rotatedDy = dx1 * sin + dy1 * cos;

  return {
    x: Math.round(targetPlan.referenceOrigin.x + rotatedDx * scaleRatio),
    y: Math.round(targetPlan.referenceOrigin.y + rotatedDy * scaleRatio),
  };
}

/**
 * Returns all unique levels across branches, floorPlans, and nodePositions,
 * sorted by explicit `floorPlans[level].order` (ascending) first, then natural alphanumeric order.
 */
export function getOrderedLevels(
  branches: Array<{ level?: string }> = [],
  floorPlans?: Record<string, { order?: number }>,
  nodePositions?: Record<string, { level?: string }>
): string[] {
  const set = new Set<string>();
  if (floorPlans) {
    Object.keys(floorPlans).forEach((l) => {
      if (l?.trim()) set.add(l.trim());
    });
  }
  branches.forEach((b) => {
    if (b.level?.trim()) set.add(b.level.trim());
  });
  if (nodePositions) {
    Object.values(nodePositions).forEach((p) => {
      if (p.level?.trim()) set.add(p.level.trim());
    });
  }
  if (set.size === 0) set.add('Level 1');

  return Array.from(set).sort((a, b) => {
    const orderA = floorPlans?.[a]?.order;
    const orderB = floorPlans?.[b]?.order;
    const hasOrderA = typeof orderA === 'number' && !Number.isNaN(orderA);
    const hasOrderB = typeof orderB === 'number' && !Number.isNaN(orderB);

    if (hasOrderA && hasOrderB && orderA !== orderB) {
      return orderA - orderB;
    }
    if (hasOrderA !== hasOrderB) {
      return hasOrderA ? -1 : 1;
    }
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  });
}

export interface ManagedLevelItem {
  oldName: string;
  newName: string;
  defaultElevationM?: number;
}

/**
 * Applies level renames and custom select-menu ordering across branches, floor_plans,
 * node_positions, and activeLevel.
 */
export function applyLevelOrderAndRenames<
  TBranch extends { level: string },
  TPlan extends {
    level: string;
    fileName: string;
    pageNumber: number;
    pixelsPerMeter: number;
    knownDistanceM: number;
    imageWidth: number;
    imageHeight: number;
    order?: number;
    defaultElevationM?: number;
  },
  TNodePos extends { level: string }
>(params: {
  orderedItems: ManagedLevelItem[];
  branches: TBranch[];
  floorPlans?: Record<string, TPlan>;
  nodePositions?: Record<string, TNodePos>;
  activeLevel: string;
}): {
  branches: TBranch[];
  floorPlans: Record<string, TPlan>;
  nodePositions: Record<string, TNodePos>;
  activeLevel: string;
  renamedPairs: Array<{ oldName: string; newName: string }>;
} {
  const { orderedItems, branches, floorPlans = {}, nodePositions = {}, activeLevel } = params;
  const renameMap = new Map<string, string>();
  const renamedPairs: Array<{ oldName: string; newName: string }> = [];

  orderedItems.forEach((item) => {
    const cleanOld = item.oldName.trim();
    const cleanNew = item.newName.trim();
    if (!cleanNew) return;
    if (cleanOld) {
      renameMap.set(cleanOld, cleanNew);
      if (cleanOld !== cleanNew) {
        renamedPairs.push({ oldName: cleanOld, newName: cleanNew });
      }
    }
  });

  const updatedBranches = branches.map((b) => {
    const trimmed = b.level?.trim() || '';
    const mapped = renameMap.get(trimmed);
    if (mapped && mapped !== b.level) {
      return { ...b, level: mapped };
    }
    return b;
  });

  const updatedNodePositions: Record<string, TNodePos> = {};
  for (const [nodeId, pos] of Object.entries(nodePositions)) {
    const mapped = renameMap.get(pos.level?.trim() || '');
    updatedNodePositions[nodeId] = mapped && mapped !== pos.level ? { ...pos, level: mapped } : pos;
  }

  const updatedFloorPlans: Record<string, TPlan> = {};
  orderedItems.forEach((item, index) => {
    const cleanOld = item.oldName.trim();
    const cleanNew = item.newName.trim();
    if (!cleanNew) return;

    const hasElevProp = 'defaultElevationM' in item;
    const hasValidElev =
      typeof item.defaultElevationM === 'number' && !Number.isNaN(item.defaultElevationM);

    const existingPlan = (cleanOld ? floorPlans[cleanOld] : undefined) || floorPlans[cleanNew];
    if (existingPlan) {
      const nextPlan: TPlan = {
        ...existingPlan,
        level: cleanNew,
        order: index,
      };
      if (hasElevProp) {
        if (hasValidElev) {
          nextPlan.defaultElevationM = item.defaultElevationM;
        } else {
          delete nextPlan.defaultElevationM;
        }
      }
      updatedFloorPlans[cleanNew] = nextPlan;
    } else {
      updatedFloorPlans[cleanNew] = {
        level: cleanNew,
        fileName: '',
        pageNumber: 1,
        pixelsPerMeter: 0,
        knownDistanceM: 0,
        imageWidth: 2000,
        imageHeight: 1500,
        order: index,
        ...(hasValidElev ? { defaultElevationM: item.defaultElevationM } : {}),
      } as TPlan;
    }
  });

  const nextActiveLevel =
    renameMap.get(activeLevel.trim()) ||
    orderedItems[0]?.newName.trim() ||
    activeLevel;

  return {
    branches: updatedBranches,
    floorPlans: updatedFloorPlans,
    nodePositions: updatedNodePositions,
    activeLevel: nextActiveLevel,
    renamedPairs,
  };
}

function incrementNodeIdentifier(str: string): string {
  if (!str) return '1';
  const match = str.match(/^(.*?)(\d+)(\D*)$/);
  if (!match) {
    return `${str}_1`;
  }
  const prefix = match[1];
  const numStr = match[2];
  const suffix = match[3];
  const nextNum = parseInt(numStr, 10) + 1;
  const padded = String(nextNum).padStart(numStr.length, '0');
  return `${prefix}${padded}${suffix}`;
}

/**
 * Returns the last node identifier added, prioritizing:
 * 1) `explicitLastAddedNodeId` (if non-empty and present in `nodePositions` or `nodePositions` is undefined),
 * 2) the last primary tray node (`!parent_node_id`) on `activeLevel`,
 * 3) the last primary tray node on any level,
 * 4) the last node of any kind on `activeLevel`,
 * 5) the last node of any kind across any level.
 */
export function getLastAddedNodeId(
  nodePositions:
    | Record<string, { level: string; parent_node_id?: string }>
    | undefined,
  activeLevel: string,
  explicitLastAddedNodeId?: string
): string | undefined {
  const trimmedExplicit = explicitLastAddedNodeId?.trim();
  if (trimmedExplicit) {
    if (!nodePositions) {
      return trimmedExplicit;
    }
    const matchedKey = Object.keys(nodePositions).find(
      (k) => k.trim().toLowerCase() === trimmedExplicit.toLowerCase()
    );
    if (matchedKey) {
      return matchedKey.trim();
    }
  }

  if (!nodePositions) return undefined;

  let lastPrimaryOnLevel: string | undefined;
  let lastPrimaryAny: string | undefined;
  let lastAnyOnLevel: string | undefined;
  let lastAny: string | undefined;

  for (const [nodeId, pos] of Object.entries(nodePositions)) {
    const cleanId = nodeId.trim();
    if (!cleanId) continue;
    lastAny = cleanId;
    if (pos.level === activeLevel) {
      lastAnyOnLevel = cleanId;
    }
    if (!pos.parent_node_id) {
      lastPrimaryAny = cleanId;
      if (pos.level === activeLevel) {
        lastPrimaryOnLevel = cleanId;
      }
    }
  }

  return lastPrimaryOnLevel ?? lastPrimaryAny ?? lastAnyOnLevel ?? lastAny;
}

/**
 * Computes the next default node identifier by incrementing the last added node name by 1
 * (preserving zero-padding or appending `_1`), skipping over any existing placed node IDs.
 */
export function getNextDefaultNodeId(
  nodePositions:
    | Record<string, { level: string; parent_node_id?: string }>
    | undefined,
  activeLevel: string,
  explicitLastAddedNodeId?: string
): string {
  const baseId = getLastAddedNodeId(nodePositions, activeLevel, explicitLastAddedNodeId);
  if (!baseId) return 'N01';

  const existingLower = new Set(
    Object.keys(nodePositions || {}).map((id) => id.trim().toLowerCase())
  );

  let candidate = incrementNodeIdentifier(baseId);
  while (existingLower.has(candidate.toLowerCase())) {
    candidate = incrementNodeIdentifier(candidate);
  }
  return candidate;
}

/**
 * Resolves a node label's intrinsic offset from the node center so it renders
 * cleanly above or below the node marker on screen (never covering the node dot),
 * accounting for floor plan rotation.
 */
export function resolveNodeLabelOffset(
  labelOffset: Point | undefined,
  rotation: number = 0,
  labelWidth: number = 44,
  defaultDistance: number = 16
): Point {
  if (!labelOffset) {
    const intrinsicPt = screenToIntrinsic(
      { x: 0, y: -defaultDistance },
      { x: 0, y: 0 },
      1,
      rotation
    );
    return {
      x: Math.round(intrinsicPt.x) || 0,
      y: Math.round(intrinsicPt.y) || 0,
    };
  }

  const screenPt = intrinsicToScreen(labelOffset, { x: 0, y: 0 }, 1, rotation);
  const halfW = labelWidth / 2 + 6;
  const minClearY = defaultDistance - 1;

  if (Math.abs(screenPt.x) < halfW && Math.abs(screenPt.y) < minClearY) {
    const safeScreenY = screenPt.y > 0.5 ? defaultDistance : -defaultDistance;
    const safeIntrinsic = screenToIntrinsic(
      { x: screenPt.x, y: safeScreenY },
      { x: 0, y: 0 },
      1,
      rotation
    );
    return {
      x: Math.round(safeIntrinsic.x) || 0,
      y: Math.round(safeIntrinsic.y) || 0,
    };
  }

  return {
    x: Math.round(labelOffset.x) || 0,
    y: Math.round(labelOffset.y) || 0,
  };
}

/**
 * Resolves the two canvas endpoints of a branch for rendering on `activeLevel`.
 * Cross-level vertical risers have endpoints on different levels; when viewed on one of those
 * levels, anchor both endpoints at the active level node so the riser marker & badge render there.
 */
export function resolveLevelBranchEndpoints<T extends Point & { level: string }>(
  posA: T,
  posB: T,
  activeLevel: string
): { posA: T; posB: T; isVerticalAnchor: boolean } {
  if (posA.level !== posB.level) {
    const anchor = posA.level === activeLevel ? posA : posB;
    return { posA: anchor, posB: anchor, isVerticalAnchor: true };
  }
  return { posA, posB, isVerticalAnchor: false };
}

export interface ComputeRiserTargetElevationOpts {
  isSameLevel: boolean;
  dropDirection: 'up' | 'down';
  sourceElev: number;
  height: number;
  targetLevelDefaultElev?: number;
  activeLevelOrderIdx?: number;
  targetLevelOrderIdx?: number;
}

/**
 * Computes target elevation (m) for same-level equipment drops (supporting negative basement depths)
 * and cross-level vertical risers (honoring level default elevation and level stack order).
 */
export function computeRiserTargetElevation(opts: ComputeRiserTargetElevationOpts): number {
  const {
    isSameLevel,
    dropDirection,
    sourceElev,
    height,
    targetLevelDefaultElev,
    activeLevelOrderIdx,
    targetLevelOrderIdx,
  } = opts;

  if (isSameLevel) {
    const raw = dropDirection === 'down' ? sourceElev - height : sourceElev + height;
    return Math.round(raw * 100) / 100;
  }

  if (targetLevelDefaultElev !== undefined && !Number.isNaN(targetLevelDefaultElev)) {
    return targetLevelDefaultElev;
  }

  const goingDown =
    activeLevelOrderIdx !== undefined &&
    targetLevelOrderIdx !== undefined &&
    activeLevelOrderIdx >= 0 &&
    targetLevelOrderIdx >= 0 &&
    targetLevelOrderIdx < activeLevelOrderIdx;

  const raw = goingDown ? sourceElev - height : sourceElev + height;
  return Math.round(raw * 100) / 100;
}

export function formatBranchBadgeText(
  shortName: string,
  lenStr: string,
  isConduit: boolean
): string {
  return `${shortName} · ${lenStr}${isConduit ? ' [C]' : ''}`;
}

export function estimateBranchBadgeWidth(fullLabel: string): number {
  return Math.max(48, Math.round(fullLabel.length * 5.2 + 12));
}





