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
});

