import test from 'node:test';
import assert from 'node:assert/strict';

import {
  calculateDistance,
  calculatePixelsPerMeter,
  calculateBranchLength,
  applyOrthogonalSnap,
  findNearestNode,
  screenToIntrinsic,
  intrinsicToScreen,
  calculateBranchBadgeLayout,
  calculateLevelBranchBadgeLayouts,
  calculateZoomPan,
  calculatePolylineLength,
  getPolylineMidpoint,
  groupLevelEquipmentDrops,
  computeDefaultDropBoxPosition,
  getLastLevelElevation,
  getLastAddedNodeId,
  getNextDefaultNodeId,
  resolveNodeLabelOffset,
  mapPointBetweenLevels,
  getOrderedLevels,
  applyLevelOrderAndRenames,
  computeCustomOffsetBranchBadgeLayout,
} from '../lib/plan-math.ts';

test('calculateDistance returns correct Euclidean distance', () => {
  const p1 = { x: 0, y: 0 };
  const p2 = { x: 30, y: 40 };
  const d = calculateDistance(p1, p2);
  assert.equal(d, 50);
});

test('calculatePixelsPerMeter calculates scale in meters and millimeters', () => {
  const p1 = { x: 0, y: 0 };
  const p2 = { x: 100, y: 0 };

  // 100px represents 2 meters -> 50 px/m
  const scaleM = calculatePixelsPerMeter(p1, p2, 2.0, 'm');
  assert.equal(scaleM.pixelDistance, 100);
  assert.equal(scaleM.pixelsPerMeter, 50);

  // 100px represents 2000 mm -> 50 px/m
  const scaleMm = calculatePixelsPerMeter(p1, p2, 2000, 'mm');
  assert.equal(scaleMm.pixelDistance, 100);
  assert.equal(scaleMm.pixelsPerMeter, 50);
});

test('calculatePixelsPerMeter throws if distance is less than 20px threshold', () => {
  const p1 = { x: 0, y: 0 };
  const p2 = { x: 10, y: 10 }; // ~14.14px < 20px

  assert.throws(
    () => calculatePixelsPerMeter(p1, p2, 5.0, 'm'),
    /minimum 20 pixels required/
  );
});

test('calculatePixelsPerMeter throws if reference distance is non-positive', () => {
  const p1 = { x: 0, y: 0 };
  const p2 = { x: 100, y: 0 };

  assert.throws(
    () => calculatePixelsPerMeter(p1, p2, 0, 'm'),
    /greater than zero/
  );
});

test('calculateBranchLength computes rounded meters from pixels', () => {
  const p1 = { x: 100, y: 100 };
  const p2 = { x: 450, y: 100 }; // 350px
  const ppm = 50; // 50 px = 1m -> 350px = 7.00m

  const len = calculateBranchLength(p1, p2, ppm);
  assert.equal(len, 7.0);

  // Zero scale factor
  assert.equal(calculateBranchLength(p1, p2, 0), 0);
});

test('applyOrthogonalSnap locks to 0°, 45°, and 90° directions', () => {
  const origin = { x: 100, y: 100 };

  // Near horizontal (angle ~ 6°) -> snaps to 0°
  const nearHoriz = { x: 200, y: 110 };
  const snappedHoriz = applyOrthogonalSnap(origin, nearHoriz);
  assert.equal(snappedHoriz.y, 100);
  assert.ok(snappedHoriz.x > 100);

  // Near 45° (angle ~ 40°) -> snaps to 45°
  const nearDiag = { x: 200, y: 184 };
  const snappedDiag = applyOrthogonalSnap(origin, nearDiag);
  // At 45°, dx should equal dy
  assert.equal(snappedDiag.x - origin.x, snappedDiag.y - origin.y);

  // Near vertical (angle ~ 84°) -> snaps to 90°
  const nearVert = { x: 110, y: 200 };
  const snappedVert = applyOrthogonalSnap(origin, nearVert);
  assert.equal(snappedVert.x, 100);
  assert.ok(snappedVert.y > 100);
});

test('findNearestNode finds node within snap radius on matching level only', () => {
  const nodes = {
    N01: { x: 100, y: 100, level: 'Level 1' },
    N02: { x: 300, y: 300, level: 'Level 1' },
    N03: { x: 105, y: 105, level: 'Level 2' }, // Same pos but Level 2
  };

  // Click at (108, 108) on Level 1 -> dist to N01 is sqrt(64+64) = 11.3px (< 15px snap radius)
  const hit = findNearestNode({ x: 108, y: 108 }, nodes, 'Level 1', 15);
  assert.equal(hit, 'N01');

  // Click at same position on Level 2 -> hits N03
  const hitL2 = findNearestNode({ x: 108, y: 108 }, nodes, 'Level 2', 15);
  assert.equal(hitL2, 'N03');

  // Click too far (> 15px) -> returns null
  const miss = findNearestNode({ x: 150, y: 150 }, nodes, 'Level 1', 15);
  assert.equal(miss, null);
});

test('screenToIntrinsic and intrinsicToScreen invert accurately across 0°, 90°, 180°, and 270° rotations', () => {
  const pan = { x: 120, y: 80 };
  const zoom = 1.5;
  const originalIntrinsic = { x: 340, y: 560 };

  for (const rotation of [0, 90, 180, 270]) {
    // Forward: intrinsic -> screen
    const screenPt = intrinsicToScreen(originalIntrinsic, pan, zoom, rotation);

    // Inverse: screen -> intrinsic
    const recoveredIntrinsic = screenToIntrinsic(screenPt, pan, zoom, rotation);

    assert.ok(
      Math.abs(recoveredIntrinsic.x - originalIntrinsic.x) < 0.001,
      `X mismatch for rotation ${rotation}: expected ${originalIntrinsic.x}, got ${recoveredIntrinsic.x}`
    );
    assert.ok(
      Math.abs(recoveredIntrinsic.y - originalIntrinsic.y) < 0.001,
      `Y mismatch for rotation ${rotation}: expected ${originalIntrinsic.y}, got ${recoveredIntrinsic.y}`
    );
  }
});

test('calculateBranchBadgeLayout places badge on line for long branches and offsets with arrow for short branches', () => {
  const badgeW = 56;

  // 1. Long branch (300px > 56 + 28 = 84px)
  const pA = { x: 0, y: 0 };
  const pB = { x: 300, y: 0 };
  const longLayout = calculateBranchBadgeLayout(pA, pB, badgeW, 0);
  assert.equal(longLayout.isShortBranch, false);
  assert.equal(longLayout.badgeX, 150);
  assert.equal(longLayout.badgeY, 0);
  assert.equal(longLayout.leader, undefined);

  // 2. Short horizontal branch (40px < 84px) at rotation = 0°
  const pShortA = { x: 0, y: 0 };
  const pShortB = { x: 40, y: 0 };
  const shortLayout = calculateBranchBadgeLayout(pShortA, pShortB, badgeW, 0, 38);
  assert.equal(shortLayout.isShortBranch, true);
  assert.equal(shortLayout.badgeX, 20);
  // Badge must be positioned ABOVE the horizontal line (y < 0)
  assert.ok(shortLayout.badgeY < 0, `Expected badgeY < 0, got ${shortLayout.badgeY}`);
  assert.equal(shortLayout.badgeY, -38);

  // Arrow must point directly at midpoint (20, 0)
  assert.ok(shortLayout.leader !== undefined);
  assert.equal(shortLayout.leader.arrowTip.x, 20);
  assert.equal(shortLayout.leader.arrowTip.y, 0);

  // 3. Short vertical branch at rotation = 0°
  const pVertA = { x: 50, y: 0 };
  const pVertB = { x: 50, y: 40 };
  const vertLayout = calculateBranchBadgeLayout(pVertA, pVertB, badgeW, 0, 38);
  assert.equal(vertLayout.isShortBranch, true);
  assert.equal(vertLayout.badgeY, 20);
  // Badge must be positioned to the right of the vertical line (x > 50)
  assert.ok(vertLayout.badgeX > 50, `Expected badgeX > 50, got ${vertLayout.badgeX}`);
  assert.equal(vertLayout.badgeX, 50 + 38);
  assert.equal(vertLayout.leader.arrowTip.x, 50);
  assert.equal(vertLayout.leader.arrowTip.y, 20);

  // 4. Vertical Riser / Zero-length branch (posA === posB)
  const pRiserA = { x: 100, y: 100 };
  const pRiserB = { x: 100, y: 100 };
  const riserLayout = calculateBranchBadgeLayout(pRiserA, pRiserB, badgeW, 0, 48, true);
  assert.equal(riserLayout.isShortBranch, true);
  assert.ok(riserLayout.leader !== undefined, 'Riser badge must have leader line and arrowhead');
  // Badge must be clearly offset away from node (midX, midY)
  const distFromNode = Math.hypot(riserLayout.badgeX - 100, riserLayout.badgeY - 100);
  assert.ok(distFromNode >= 45, `Expected offset >= 45px, got ${distFromNode}`);
  // Badge must be top-right of node: badgeX > 100 and badgeY < 100
  assert.ok(riserLayout.badgeX > 100, `Expected badgeX > 100, got ${riserLayout.badgeX}`);
  assert.ok(riserLayout.badgeY < 100, `Expected badgeY < 100, got ${riserLayout.badgeY}`);
  // Arrow tip must point towards the node perimeter
  const tipDist = Math.hypot(riserLayout.leader.arrowTip.x - 100, riserLayout.leader.arrowTip.y - 100);
  assert.ok(tipDist <= 12, `Expected arrow tip near node perimeter (<= 12px), got ${tipDist}`);
});

test('calculateZoomPan keeps anchor point stationary on screen across 0°, 90°, 180°, and 270° rotations', () => {
  const currentPan = { x: 150, y: 220 };
  const currentZoom = 1.2;
  const newZoom = 2.4; // 2x zoom
  const anchorScreen = { x: 450, y: 350 }; // cursor location on screen

  const newPan = calculateZoomPan(anchorScreen, currentPan, currentZoom, newZoom);

  for (const rotation of [0, 90, 180, 270]) {
    // 1. Intrinsic point under cursor before zoom
    const intrinsicBefore = screenToIntrinsic(anchorScreen, currentPan, currentZoom, rotation);

    // 2. Where that same intrinsic point maps on screen after zoom with newPan
    const screenAfter = intrinsicToScreen(intrinsicBefore, newPan, newZoom, rotation);

    // 3. Anchor point must remain in the exact same screen position
    assert.ok(
      Math.abs(screenAfter.x - anchorScreen.x) < 0.0001,
      `X drifted for rotation ${rotation}: expected ${anchorScreen.x}, got ${screenAfter.x}`
    );
    assert.ok(
      Math.abs(screenAfter.y - anchorScreen.y) < 0.0001,
      `Y drifted for rotation ${rotation}: expected ${anchorScreen.y}, got ${screenAfter.y}`
    );
  }
});

test('calculatePolylineLength accurately sums multiple segments across bends/corners', () => {
  // Polyline: (0,0) -> (100,0) [100px] -> (100, 100) [100px] -> (300, 100) [200px] -> total 400px
  const points = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 300, y: 100 },
  ];
  const ppm = 50; // 50 px/m -> 400px = 8.00m

  const lenM = calculatePolylineLength(points, ppm);
  assert.equal(lenM, 8.0);

  // Single point or empty points returns 0
  assert.equal(calculatePolylineLength([{ x: 10, y: 10 }], ppm), 0);
  assert.equal(calculatePolylineLength([], ppm), 0);
});

test('getPolylineMidpoint locates the point at 50% cumulative distance along multiple segments', () => {
  // Segment 1: (0,0) to (100,0) [100px]
  // Segment 2: (100,0) to (100, 300) [300px]
  // Total length = 400px, 50% = 200px.
  // 100px is on segment 1, next 100px is 100px along segment 2 -> (100, 100)
  const points = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 300 },
  ];

  const mid = getPolylineMidpoint(points);
  assert.equal(mid.point.x, 100);
  assert.equal(mid.point.y, 100);
  assert.equal(mid.totalLen, 400);
});

test('calculateBranchBadgeLayout positions badge along polyline path when waypoints are present', () => {
  const badgeW = 56;
  const posA = { x: 0, y: 0 };
  const waypoints = [
    { x: 150, y: 0 },
    { x: 150, y: 150 },
  ];
  const posB = { x: 300, y: 150 };
  // Total length = 150 + 150 + 150 = 450px > badgeW + 28 -> long branch
  const layout = calculateBranchBadgeLayout(posA, posB, badgeW, 0, 38, false, waypoints);

  assert.equal(layout.isShortBranch, false);
  // Midpoint at 225px: 150px on seg 1, 75px down seg 2 -> (150, 75)
  assert.equal(layout.badgeX, 150);
  assert.equal(layout.badgeY, 75);
});

test('calculateBranchBadgeLayout correctly handles same-level vertical drop branches with offset nodes', () => {
  const badgeW = 60;
  // Node A is overhead tray tap, Node B is panel drop 35px away on same level
  const posTray = { x: 200, y: 150 };
  const posPanel = { x: 235, y: 150 };
  const midX = (200 + 235) / 2; // 217.5
  const midY = 150;

  const layout = calculateBranchBadgeLayout(posTray, posPanel, badgeW, 0, 48, true);

  assert.equal(layout.isShortBranch, true, 'Vertical branches must always have callout leader badges');
  assert.ok(layout.leader !== undefined, 'Must provide leader line and arrowhead');
  assert.ok(layout.badgeX > midX, `Badge X (${layout.badgeX}) must be offset to the right of branch center (${midX})`);
  assert.ok(layout.badgeY < midY, `Badge Y (${layout.badgeY}) must be offset upwards of branch center (${midY})`);

  // Arrow tip must point near the branch center perimeter
  const distFromCenter = Math.hypot(layout.leader.arrowTip.x - midX, layout.leader.arrowTip.y - midY);
  assert.ok(distFromCenter <= 12, `Arrow tip must point at branch center (<= 12px), got ${distFromCenter}`);
});

test('groupLevelEquipmentDrops consolidates multiple equipment drops from a single node into a rectangular callout group', () => {
  const nodePositions = {
    'L-39': { x: 400, y: 200, level: 'Level 1' },
    'L-310': { x: 400, y: 100, level: 'Level 1' },
    'RF05-145S1': { x: 470, y: 210, level: 'Level 1', parent_node_id: 'L-39' },
    'RF05-149S1': { x: 470, y: 210, level: 'Level 1', parent_node_id: 'L-39' },
    'RF05-156S1': { x: 470, y: 210, level: 'Level 1', parent_node_id: 'L-39' },
  };

  const branches = [
    {
      branch_id: 'BR_L1_01',
      node_from: 'L-310',
      node_to: 'L-39',
      level: 'Level 1',
      branch_type: 'horizontal',
      length_m: 4.5,
    },
    {
      branch_id: 'BR_L1_02',
      node_from: 'L-39',
      node_to: 'RF05-145S1',
      level: 'Level 1',
      branch_type: 'vertical',
      length_m: 3.5,
    },
    {
      branch_id: 'BR_L1_03',
      node_from: 'L-39',
      node_to: 'RF05-149S1',
      level: 'Level 1',
      branch_type: 'vertical',
      length_m: 3.5,
    },
    {
      branch_id: 'BR_L1_04',
      node_from: 'L-39',
      node_to: 'RF05-156S1',
      level: 'Level 1',
      branch_type: 'vertical',
      length_m: 3.5,
    },
  ];

  const result = groupLevelEquipmentDrops(nodePositions, branches, 'Level 1');
  assert.equal(result.groups.length, 1);

  const grp = result.groups[0];
  assert.equal(grp.parentNodeId, 'L-39');
  assert.equal(grp.drops.length, 3);
  assert.deepEqual(
    grp.drops.map((d) => d.nodeId),
    ['RF05-145S1', 'RF05-149S1', 'RF05-156S1']
  );
  assert.deepEqual(grp.branchIds, ['BR_L1_02', 'BR_L1_03', 'BR_L1_04']);
  assert.ok(result.groupedDropNodeIds.has('RF05-145S1'));
  assert.ok(result.groupedDropNodeIds.has('RF05-149S1'));
  assert.ok(result.groupedDropNodeIds.has('RF05-156S1'));
  assert.ok(!result.groupedDropNodeIds.has('L-39'));
  assert.ok(grp.boxWidth >= 120);
  assert.equal(grp.boxHeight, grp.headerHeight + 3 * grp.rowHeight + 6);
});

test('calculateBranchBadgeLayout flips callout to opposite side when sideSign is -1', () => {
  const posA = { x: 0, y: 0 };
  const posB = { x: 40, y: 0 };
  const badgeW = 74;

  const topLayout = calculateBranchBadgeLayout(posA, posB, badgeW, 0, 28, false, undefined, 1, 16);
  const bottomLayout = calculateBranchBadgeLayout(posA, posB, badgeW, 0, 28, false, undefined, -1, 16);

  assert.equal(topLayout.isShortBranch, true);
  assert.equal(topLayout.badgeX, 20);
  assert.equal(topLayout.badgeY, -28);
  assert.equal(topLayout.leader.lineStart.y, -20);
  assert.equal(topLayout.leader.arrowTip.y, 0);

  assert.equal(bottomLayout.isShortBranch, true);
  assert.equal(bottomLayout.badgeX, 20);
  assert.equal(bottomLayout.badgeY, 28);
  assert.equal(bottomLayout.leader.lineStart.y, 20);
  assert.equal(bottomLayout.leader.lineEnd.y, 7);
  assert.equal(bottomLayout.leader.arrowTip.x, 20);
  assert.equal(bottomLayout.leader.arrowTip.y, 0);
});

test('calculateLevelBranchBadgeLayouts alternates adjacent short horizontal branches above and below without overlap', () => {
  const badgeW = 74;
  const badgeH = 16;

  // Adjacent short branches along the same horizontal tray run (e.g. L-31 -> L-30 -> 1121_Plan-3)
  const layouts = calculateLevelBranchBadgeLayouts(
    [
      {
        branchId: 'BR_Plan_-3_02',
        posA: { x: 100, y: 200 },
        posB: { x: 145, y: 200 },
        badgeW,
        badgeH,
        isVertical: false,
      },
      {
        branchId: 'BR_Plan_-3_01',
        posA: { x: 145, y: 200 },
        posB: { x: 195, y: 200 },
        badgeW,
        badgeH,
        isVertical: false,
      },
    ],
    0
  );

  const first = layouts['BR_Plan_-3_02-0'];
  const second = layouts['BR_Plan_-3_01-1'];

  assert.ok(first && second, 'Both branch layouts should be returned');
  assert.equal(first.isShortBranch, true);
  assert.equal(second.isShortBranch, true);

  // First branch placed above tray line (y < 200), second flips below tray line (y > 200)
  assert.ok(first.badgeY < 200, `Expected first badge above line (y < 200), got ${first.badgeY}`);
  assert.ok(second.badgeY > 200, `Expected second badge below line (y > 200), got ${second.badgeY}`);

  // Verify bounding boxes do not overlap
  const overlapsX = Math.abs(first.badgeX - second.badgeX) < badgeW;
  const overlapsY = Math.abs(first.badgeY - second.badgeY) < badgeH;
  assert.equal(overlapsX && overlapsY, false, 'Adjacent badges must not overlap');
});

test('getLastLevelElevation returns undefined when no nodes or elevations exist on activeLevel', () => {
  assert.equal(getLastLevelElevation(undefined, 'Level 1'), undefined);
  assert.equal(
    getLastLevelElevation(
      {
        N01: { level: 'Level 1' },
        N02: { level: 'Level 2', elevation_m: 4.5 },
        N03: { level: 'Level 1', elevation_m: Number.NaN },
      },
      'Level 1'
    ),
    undefined
  );
});

test('getLastLevelElevation returns the elevation of the last node placed on activeLevel', () => {
  const positions = {
    N01: { level: 'Level 1', elevation_m: 3.2 },
    N02: { level: 'Level 2', elevation_m: 7.5 },
    N03: { level: 'Level 1', elevation_m: 3.8 },
    N04: { level: 'Level 1' }, // no elevation entered on this node
  };
  assert.equal(getLastLevelElevation(positions, 'Level 1'), 3.8);
  assert.equal(getLastLevelElevation(positions, 'Level 2'), 7.5);
});

test('getLastLevelElevation prefers primary tray nodes over equipment drop child nodes', () => {
  const positions = {
    N01: { level: 'Level 1', elevation_m: 3.6 },
    DROP1: { level: 'Level 1', elevation_m: 1.2, parent_node_id: 'N01' },
  };
  assert.equal(getLastLevelElevation(positions, 'Level 1'), 3.6);

  // Falls back to drop elevation if no primary node on activeLevel has an elevation
  const dropOnlyPositions = {
    N01: { level: 'Level 1' },
    DROP1: { level: 'Level 1', elevation_m: 1.2, parent_node_id: 'N01' },
  };
  assert.equal(getLastLevelElevation(dropOnlyPositions, 'Level 1'), 1.2);
});

test('mapPointBetweenLevels falls back to raw source coordinates when referenceOrigin is missing', () => {
  const src = { x: 420.4, y: 310.6 };
  assert.deepEqual(
    mapPointBetweenLevels(src, undefined, { referenceOrigin: { x: 100, y: 100 } }),
    { x: 420, y: 311 }
  );
  assert.deepEqual(
    mapPointBetweenLevels(src, { referenceOrigin: { x: 100, y: 100 } }, undefined),
    { x: 420, y: 311 }
  );
});

test('mapPointBetweenLevels aligns shifted PDF origins at equal scale', () => {
  const sourcePlan = { referenceOrigin: { x: 100, y: 200 }, pixelsPerMeter: 50, rotation: 0 };
  const targetPlan = { referenceOrigin: { x: 145, y: 170 }, pixelsPerMeter: 50, rotation: 0 };
  const riserOnSource = { x: 350, y: 400 }; // (+250, +200) from Grid A-1

  assert.deepEqual(mapPointBetweenLevels(riserOnSource, sourcePlan, targetPlan), {
    x: 395,
    y: 370,
  });
});

test('mapPointBetweenLevels accounts for both origin shift and scale difference', () => {
  const sourcePlan = { referenceOrigin: { x: 100, y: 100 }, pixelsPerMeter: 50, rotation: 0 };
  const targetPlan = { referenceOrigin: { x: 200, y: 150 }, pixelsPerMeter: 100, rotation: 0 };
  const riserOnSource = { x: 200, y: 150 }; // (+100px = 2m, +50px = 1m) from origin

  // Target has 100 px/m (2x scale), so 2m = 200px, 1m = 100px from (200, 150)
  assert.deepEqual(mapPointBetweenLevels(riserOnSource, sourcePlan, targetPlan), {
    x: 400,
    y: 250,
  });
});

test('mapPointBetweenLevels accounts for drawing rotation difference across levels', () => {
  // Source at 0° rotation, target rotated 90° clockwise (so screen-up vector aligns via rot1 - rot2 = -90°)
  const sourcePlan = { referenceOrigin: { x: 100, y: 100 }, pixelsPerMeter: 50, rotation: 0 };
  const targetPlan = { referenceOrigin: { x: 500, y: 500 }, pixelsPerMeter: 50, rotation: 90 };
  const riserOnSource = { x: 200, y: 100 }; // (+100, 0) in source

  // Rotated by -90°: (100, 0) -> (0, -100) in target intrinsic coordinates
  assert.deepEqual(mapPointBetweenLevels(riserOnSource, sourcePlan, targetPlan), {
    x: 500,
    y: 400,
  });
});

test('getOrderedLevels respects explicit order in floorPlans and falls back to natural sort', () => {
  const levels = getOrderedLevels(
    [{ level: 'Level 2' }, { level: 'Level 10' }, { level: 'Level 1' }],
    {
      'Level 10': { order: 0 },
      'Level 1': { order: 1 },
    },
    {
      N01: { level: 'Roof' },
    }
  );

  // Ordered items first (0: Level 10, 1: Level 1), then unordered items sorted naturally (Level 2, Roof)
  assert.deepEqual(levels, ['Level 10', 'Level 1', 'Level 2', 'Roof']);
});

test('applyLevelOrderAndRenames reorders levels and cascades renames across branches, nodes, plans, and activeLevel', () => {
  const result = applyLevelOrderAndRenames({
    orderedItems: [
      { oldName: 'Level 2', newName: 'First Floor' },
      { oldName: 'Level 1', newName: 'Ground Floor' },
      { oldName: '', newName: 'Roof' },
    ],
    branches: [
      { branch_id: 'B1', level: 'Level 1' },
      { branch_id: 'B2', level: 'Level 2' },
    ],
    floorPlans: {
      'Level 1': {
        level: 'Level 1',
        fileName: 'gnd.pdf',
        pageNumber: 1,
        pixelsPerMeter: 50,
        knownDistanceM: 5,
        imageWidth: 1000,
        imageHeight: 800,
      },
      'Level 2': {
        level: 'Level 2',
        fileName: 'lvl2.pdf',
        pageNumber: 2,
        pixelsPerMeter: 60,
        knownDistanceM: 5,
        imageWidth: 1000,
        imageHeight: 800,
      },
    },
    nodePositions: {
      N01: { level: 'Level 1' },
      N02: { level: 'Level 2' },
    },
    activeLevel: 'Level 1',
  });

  assert.deepEqual(
    result.branches.map((b) => b.level),
    ['Ground Floor', 'First Floor']
  );
  assert.equal(result.nodePositions.N01.level, 'Ground Floor');
  assert.equal(result.nodePositions.N02.level, 'First Floor');
  assert.equal(result.activeLevel, 'Ground Floor');
  assert.deepEqual(result.renamedPairs, [
    { oldName: 'Level 2', newName: 'First Floor' },
    { oldName: 'Level 1', newName: 'Ground Floor' },
  ]);
  assert.equal(result.floorPlans['First Floor'].order, 0);
  assert.equal(result.floorPlans['First Floor'].fileName, 'lvl2.pdf');
  assert.equal(result.floorPlans['Ground Floor'].order, 1);
  assert.equal(result.floorPlans['Ground Floor'].fileName, 'gnd.pdf');
  assert.equal(result.floorPlans['Roof'].order, 2);
  assert.equal(result.floorPlans['Roof'].fileName, '');

  const sortedAfter = getOrderedLevels(result.branches, result.floorPlans, result.nodePositions);
  assert.deepEqual(sortedAfter, ['First Floor', 'Ground Floor', 'Roof']);
});

test('computeCustomOffsetBranchBadgeLayout positions badge at custom offset with leader arrow when offset >= 14px', () => {
  const posA = { x: 100, y: 100 };
  const posB = { x: 300, y: 100 };

  const nearCenter = computeCustomOffsetBranchBadgeLayout(posA, posB, { x: 4, y: 5 }, 70, 16, false);
  assert.equal(nearCenter.isShortBranch, false);
  assert.equal(nearCenter.badgeX, 204);
  assert.equal(nearCenter.badgeY, 105);
  assert.equal(nearCenter.leader, undefined);

  const dragged = computeCustomOffsetBranchBadgeLayout(posA, posB, { x: 40, y: -30 }, 70, 16, true);
  assert.equal(dragged.isShortBranch, true);
  assert.equal(dragged.badgeX, 240);
  assert.equal(dragged.badgeY, 70);
  assert.ok(dragged.leader, 'Dragged badge far from midpoint should emit a leader arrow');
  assert.equal(dragged.leader.arrowTip.x, 200 + (40 / 50) * 8);
  assert.equal(dragged.leader.arrowTip.y, 100 + (-30 / 50) * 8);
});

test('calculateLevelBranchBadgeLayouts honors custom badgeOffset and avoids overlapping it with neighboring badges', () => {
  const layouts = calculateLevelBranchBadgeLayouts(
    [
      {
        branchId: 'BR-01',
        posA: { x: 100, y: 200 },
        posB: { x: 140, y: 200 },
        badgeW: 74,
        badgeH: 16,
        isVertical: true,
        badgeOffset: { x: 55, y: -45 },
      },
      {
        branchId: 'BR-02',
        posA: { x: 100, y: 200 },
        posB: { x: 140, y: 200 },
        badgeW: 74,
        badgeH: 16,
        isVertical: true,
      },
    ],
    0
  );

  const customLayout = layouts['BR-01-0'];
  const autoLayout = layouts['BR-02-1'];
  assert.equal(customLayout.badgeX, 175);
  assert.equal(customLayout.badgeY, 155);
  assert.equal(customLayout.isShortBranch, true);

  const overlapsX = Math.abs(customLayout.badgeX - autoLayout.badgeX) < 74;
  const overlapsY = Math.abs(customLayout.badgeY - autoLayout.badgeY) < 16;
  assert.equal(overlapsX && overlapsY, false, 'Auto badge must avoid user-dragged badge bounding box');
});

test('getLastLevelElevation returns explicit levelDefaultElevationM when set and falls back when undefined', () => {
  const positions = {
    N01: { level: 'Level 1', elevation_m: 3.2 },
  };

  assert.equal(getLastLevelElevation(undefined, 'Level 2', 4.5), 4.5);
  assert.equal(getLastLevelElevation(positions, 'Level 1', 3.8), 3.8);
  assert.equal(getLastLevelElevation(positions, 'Level 1', undefined), 3.2);
  assert.equal(getLastLevelElevation(positions, 'Level 1', Number.NaN), 3.2);
});

test('applyLevelOrderAndRenames sets, updates, preserves, and clears defaultElevationM', () => {
  const result = applyLevelOrderAndRenames({
    orderedItems: [
      { oldName: 'Level 1', newName: 'Ground Floor', defaultElevationM: 4.1 },
      { oldName: 'Level 2', newName: 'Level 2' },
      { oldName: 'Level 3', newName: 'Level 3', defaultElevationM: undefined },
      { oldName: '', newName: 'Roof', defaultElevationM: 12.5 },
    ],
    branches: [],
    floorPlans: {
      'Level 1': {
        level: 'Level 1',
        fileName: 'gnd.pdf',
        pageNumber: 1,
        pixelsPerMeter: 50,
        knownDistanceM: 5,
        imageWidth: 1000,
        imageHeight: 800,
        defaultElevationM: 3.0,
      },
      'Level 2': {
        level: 'Level 2',
        fileName: 'lvl2.pdf',
        pageNumber: 1,
        pixelsPerMeter: 50,
        knownDistanceM: 5,
        imageWidth: 1000,
        imageHeight: 800,
        defaultElevationM: 7.2,
      },
      'Level 3': {
        level: 'Level 3',
        fileName: 'lvl3.pdf',
        pageNumber: 1,
        pixelsPerMeter: 50,
        knownDistanceM: 5,
        imageWidth: 1000,
        imageHeight: 800,
        defaultElevationM: 10.0,
      },
    },
    nodePositions: {},
    activeLevel: 'Level 1',
  });

  assert.equal(result.floorPlans['Ground Floor'].defaultElevationM, 4.1);
  assert.equal(result.floorPlans['Level 2'].defaultElevationM, 7.2);
  assert.equal('defaultElevationM' in result.floorPlans['Level 3'], false);
  assert.equal(result.floorPlans['Roof'].defaultElevationM, 12.5);
});

test('getNextDefaultNodeId returns N01 when no nodes are placed', () => {
  assert.equal(getLastAddedNodeId(undefined, 'Level 1'), undefined);
  assert.equal(getLastAddedNodeId({}, 'Level 1'), undefined);
  assert.equal(getNextDefaultNodeId(undefined, 'Level 1'), 'N01');
  assert.equal(getNextDefaultNodeId({}, 'Level 1'), 'N01');
});

test('getNextDefaultNodeId takes the last added primary node on activeLevel and increments by 1 while ignoring drop nodes', () => {
  const positions = {
    Z999: { level: 'Level 1' },
    L10234: { level: 'Level 1' },
    DROP_1: { level: 'Level 1', parent_node_id: 'L10234' },
    L20500: { level: 'Level 2' },
  };

  assert.equal(getLastAddedNodeId(positions, 'Level 1'), 'L10234');
  assert.equal(getNextDefaultNodeId(positions, 'Level 1'), 'L10235');
});

test('getNextDefaultNodeId honors explicitLastAddedNodeId including pure numeric tags and skips existing placed IDs', () => {
  assert.equal(getNextDefaultNodeId(undefined, 'Level 1', '101'), '102');

  const positions = {
    '101': { level: 'Level 1' },
    '102': { level: 'Level 1' },
    '103': { level: 'Level 1' },
  };
  assert.equal(getLastAddedNodeId(positions, 'Level 1', '101'), '101');
  assert.equal(getNextDefaultNodeId(positions, 'Level 1', '101'), '104');
});

test('resolveNodeLabelOffset places default label directly above node on screen across all rotations', () => {
  for (const rot of [0, 90, 180, 270]) {
    const intrinsicOffset = resolveNodeLabelOffset(undefined, rot);
    const screenOffset = intrinsicToScreen(intrinsicOffset, { x: 0, y: 0 }, 1, rot);
    assert.equal(Math.round(screenOffset.x) || 0, 0, `Expected screenX=0 at rotation ${rot}`);
    assert.equal(Math.round(screenOffset.y) || 0, -16, `Expected screenY=-16 at rotation ${rot}`);
  }
});

test('resolveNodeLabelOffset pushes overlapping offsets above or under node while preserving far-dragged offsets', () => {
  // Intrinsic { x: 0, y: -12 } under 90°/270° rotation places screenY=0 right over the dot -> push to screenY=-16
  for (const rot of [90, 270]) {
    const pushed = resolveNodeLabelOffset({ x: 0, y: -12 }, rot, 48);
    const screenPushed = intrinsicToScreen(pushed, { x: 0, y: 0 }, 1, rot);
    assert.equal(Math.round(screenPushed.y) || 0, -16);
  }

  // Slight downward offset inside node dot -> push cleanly below node (screenY = +16)
  const under = resolveNodeLabelOffset({ x: 0, y: 3 }, 0, 48);
  assert.deepEqual(under, { x: 0, y: 16 });

  // Far-dragged offset outside dot clearance is preserved untouched
  const custom = resolveNodeLabelOffset({ x: 45, y: -28 }, 0, 48);
  assert.deepEqual(custom, { x: 45, y: -28 });
});

test('computeDefaultDropBoxPosition places to the right when room exists at rotation 0', () => {
  const pos = computeDefaultDropBoxPosition({ x: 400, y: 300 }, 130, 46, { width: 1000, height: 800 }, 0);
  // offsetX = Math.max(75, Math.round(130/2 + 15)) = 80
  assert.deepEqual(pos, { x: 480, y: 300 });
});

test('computeDefaultDropBoxPosition flips left when parent is near the right edge', () => {
  const pos = computeDefaultDropBoxPosition({ x: 950, y: 300 }, 130, 46, { width: 1000, height: 800 }, 0);
  // Right (1030) exceeds maxX = 1000 - 65 - 8 = 927; left (870) fits cleanly
  assert.deepEqual(pos, { x: 870, y: 300 });
});

test('computeDefaultDropBoxPosition stays inside bounds near top edge across rotation 0 and 270', () => {
  // At rotation 0 near top-right corner where right/left/up are tight or out of bounds, prefers down
  const posRot0 = computeDefaultDropBoxPosition({ x: 960, y: 20 }, 130, 46, { width: 1000, height: 800 }, 0);
  assert.ok(posRot0.x >= 73 && posRot0.x <= 927, `Expected x in [73, 927], got ${posRot0.x}`);
  assert.ok(posRot0.y >= 31 && posRot0.y <= 769, `Expected y in [31, 769], got ${posRot0.y}`);

  // At rotation 270, screen-right (+offsetX, 0) maps to intrinsic up (0, -offsetX), which would go negative near y=20!
  // It should flip to screen-left (intrinsic down: y = 20 + 80 = 100) and stay inside drawing bounds.
  const posRot270 = computeDefaultDropBoxPosition({ x: 400, y: 20 }, 130, 46, { width: 1000, height: 800 }, 270);
  // Sideways box extents: halfW = 46/2 = 23, halfH = 130/2 = 65 -> minY = 73, maxY = 727
  assert.ok(posRot270.x >= 31 && posRot270.x <= 969, `Expected x in [31, 969], got ${posRot270.x}`);
  assert.ok(posRot270.y >= 73 && posRot270.y <= 727, `Expected y in [73, 727], got ${posRot270.y}`);
});

test('computeDefaultDropBoxPosition clamps inside bounds in a tight corner or small canvas', () => {
  const pos = computeDefaultDropBoxPosition({ x: 990, y: 10 }, 160, 60, { width: 1000, height: 800 }, 0);
  // maxX = 1000 - 80 - 8 = 912, minY = 30 + 8 = 38
  assert.ok(pos.x >= 88 && pos.x <= 912, `Expected x in [88, 912], got ${pos.x}`);
  assert.ok(pos.y >= 38 && pos.y <= 762, `Expected y in [38, 762], got ${pos.y}`);
});

test('Bug #33: calculateBranchBadgeLayout uses midpoint segmentLen instead of totalLen for polyline unit normal', () => {
  // Polyline with 3 collinear segments: 50px + 10px (midpoint segment) + 50px = 110px total
  const posA = { x: 0, y: 100 };
  const posB = { x: 110, y: 100 };
  const waypoints = [{ x: 50, y: 100 }, { x: 60, y: 100 }];
  // branchTotalLen = 110px > 84px, so use isRiser=true or short distance or waypoints that pass midpoint segment of length 10
  // Even better: 3 segments totaling 60px (< 84px badgeW), middle segment 10px: (0,100)->(25,100)->(35,100)->(60,100)
  const shortA = { x: 0, y: 100 };
  const shortB = { x: 60, y: 100 };
  const shortWaypoints = [{ x: 25, y: 100 }, { x: 35, y: 100 }];
  const layout = calculateBranchBadgeLayout(shortA, shortB, 84, 0, 38, false, shortWaypoints);
  assert.equal(layout.isShortBranch, true);
  // Normal must have unit length, so badgeY offset from y=100 must be exact full 38px -> badgeY = 62
  assert.ok(
    Math.abs((100 - layout.badgeY) - 38) < 0.01,
    `Expected full 38px normal offset above branch (badgeY=62), got badgeY=${layout.badgeY}`
  );
  // Arrowhead length (distance from wing midpoint to tip) must remain 7px
  const wingMidX = (layout.leader.arrowWing1.x + layout.leader.arrowWing2.x) / 2;
  const wingMidY = (layout.leader.arrowWing1.y + layout.leader.arrowWing2.y) / 2;
  const arrowLen = Math.hypot(layout.leader.arrowTip.x - wingMidX, layout.leader.arrowTip.y - wingMidY);
  assert.ok(Math.abs(arrowLen - 7) < 0.05, `Expected arrowhead length ~7px, got ${arrowLen}`);
});












