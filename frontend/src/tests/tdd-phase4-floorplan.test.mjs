import test from 'node:test';
import assert from 'node:assert/strict';
import { registerTsHooks } from './_ts-loader.mjs';

registerTsHooks();

const planMath = await import('../lib/plan-math.ts');
const planStorage = await import('../lib/plan-storage.ts');

test('Bug #8: renamePlanBlobsBatch preserves both blobs on swap L1 <-> L2 and chain L1->L2, L2->L3', async () => {
  assert.equal(typeof planStorage.renamePlanBlobsBatch, 'function');

  // Test Swap: L1 <-> L2
  const storeSwap = new Map([
    ['PRJ1::L1', { blob: 'blob-L1', mimeType: 'image/png' }],
    ['PRJ1::L2', { blob: 'blob-L2', mimeType: 'image/pdf' }],
  ]);
  const makeAdapter = (store) => ({
    get: async (pid, lvl) => store.get(`${pid}::${lvl}`) ?? null,
    save: async (pid, lvl, blob, mimeType) => {
      store.set(`${pid}::${lvl}`, { blob, mimeType });
    },
    del: async (pid, lvl) => {
      store.delete(`${pid}::${lvl}`);
    },
  });

  await planStorage.renamePlanBlobsBatch(
    'PRJ1',
    [
      { oldName: 'L1', newName: 'L2' },
      { oldName: 'L2', newName: 'L1' },
    ],
    makeAdapter(storeSwap)
  );
  assert.equal(storeSwap.get('PRJ1::L1')?.blob, 'blob-L2');
  assert.equal(storeSwap.get('PRJ1::L2')?.blob, 'blob-L1');

  // Test Chain: L1 -> L2, L2 -> L3
  const storeChain = new Map([
    ['PRJ1::L1', { blob: 'blob-L1', mimeType: 'image/png' }],
    ['PRJ1::L2', { blob: 'blob-L2', mimeType: 'image/pdf' }],
  ]);
  await planStorage.renamePlanBlobsBatch(
    'PRJ1',
    [
      { oldName: 'L1', newName: 'L2' },
      { oldName: 'L2', newName: 'L3' },
    ],
    makeAdapter(storeChain)
  );
  assert.equal(storeChain.has('PRJ1::L1'), false);
  assert.equal(storeChain.get('PRJ1::L2')?.blob, 'blob-L1');
  assert.equal(storeChain.get('PRJ1::L3')?.blob, 'blob-L2');
});

test('Bug #9: resolveLevelBranchEndpoints anchors cross-level vertical risers at the node on activeLevel', () => {
  assert.equal(typeof planMath.resolveLevelBranchEndpoints, 'function');

  const posA = { x: 100, y: 200, level: 'Level 1' };
  const posB = { x: 500, y: 600, level: 'Level 2' };

  // When viewing Level 1, both ends anchor at posA so riser pill appears at Level 1 node
  const onL1 = planMath.resolveLevelBranchEndpoints(posA, posB, 'Level 1');
  assert.deepEqual(onL1, { posA, posB: posA, isVerticalAnchor: true });

  // When viewing Level 2, both ends anchor at posB so riser pill appears at Level 2 node
  const onL2 = planMath.resolveLevelBranchEndpoints(posA, posB, 'Level 2');
  assert.deepEqual(onL2, { posA: posB, posB, isVerticalAnchor: true });

  // Same-level branch returns normal endpoints without vertical anchor collapse
  const sameL1 = planMath.resolveLevelBranchEndpoints(posA, { x: 300, y: 200, level: 'Level 1' }, 'Level 1');
  assert.equal(sameL1.isVerticalAnchor, false);
  assert.deepEqual(sameL1.posA, posA);
  assert.deepEqual(sameL1.posB, { x: 300, y: 200, level: 'Level 1' });
});

test('Bug #41: computeRiserTargetElevation allows negative basement drops and uses level order / default elevations', () => {
  assert.equal(typeof planMath.computeRiserTargetElevation, 'function');

  // Same-level downward drop from -3.0m by 2.0m -> -5.0m (must NOT clamp to 0)
  const basementDrop = planMath.computeRiserTargetElevation({
    isSameLevel: true,
    dropDirection: 'down',
    sourceElev: -3.0,
    height: 2.0,
  });
  assert.equal(basementDrop, -5.0);

  // Cross-level riser going DOWN from Level 2 (elev 4.0, orderIdx 2) to Level 1 (orderIdx 1, no default elev)
  const downLevelRiser = planMath.computeRiserTargetElevation({
    isSameLevel: false,
    dropDirection: 'up',
    sourceElev: 4.0,
    height: 3.5,
    activeLevelOrderIdx: 2,
    targetLevelOrderIdx: 1,
  });
  assert.equal(downLevelRiser, 0.5);

  // Cross-level riser prefers explicit targetLevelDefaultElev when provided
  const withDefaultElev = planMath.computeRiserTargetElevation({
    isSameLevel: false,
    dropDirection: 'up',
    sourceElev: 4.0,
    height: 3.5,
    targetLevelDefaultElev: -1.5,
    activeLevelOrderIdx: 2,
    targetLevelOrderIdx: 0,
  });
  assert.equal(withDefaultElev, -1.5);
});

test('Bug #42: formatBranchBadgeText and estimateBranchBadgeWidth account for [C] conduit suffix', () => {
  assert.equal(typeof planMath.formatBranchBadgeText, 'function');
  assert.equal(typeof planMath.estimateBranchBadgeWidth, 'function');

  const trayText = planMath.formatBranchBadgeText('BR_01', '12.5m', false);
  const conduitText = planMath.formatBranchBadgeText('BR_01', '12.5m', true);

  assert.equal(trayText, 'BR_01 · 12.5m');
  assert.equal(conduitText, 'BR_01 · 12.5m [C]');

  const trayW = planMath.estimateBranchBadgeWidth(trayText);
  const conduitW = planMath.estimateBranchBadgeWidth(conduitText);
  assert.ok(conduitW > trayW + 15, `Expected conduit badge width (${conduitW}) > tray badge width (${trayW}) + 15`);
});
