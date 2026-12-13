import test from 'node:test';
import assert from 'node:assert/strict';
import { groupLevelEquipmentDrops } from '../lib/plan-math.ts';

const NEC_CONDUIT_TRADE_SIZES = ['1/2"', '3/4"', '1"', '1-1/4"', '1-1/2"', '2"', '2-1/2"', '3"', '3-1/2"', '4"'];

const NEC_CONDUIT_INTERNAL_AREA_MM2 = {
  EMT: {
    '1/2"': 196, '3/4"': 343, '1"': 556, '1-1/4"': 968, '1-1/2"': 1314,
    '2"': 2165, '2-1/2"': 3783, '3"': 5701, '3-1/2"': 7451, '4"': 9521,
  },
  RGS: {
    '1/2"': 204, '3/4"': 353, '1"': 573, '1-1/4"': 984, '1-1/2"': 1333,
    '2"': 2198, '2-1/2"': 3137, '3"': 4840, '3-1/2"': 6461, '4"': 8316,
  },
};

function necFillLimitPct(count) {
  if (count <= 1) return 53.0;
  if (count === 2) return 31.0;
  return 40.0;
}

function sizeConduit(ods, conduitType = 'EMT') {
  const table = NEC_CONDUIT_INTERNAL_AREA_MM2[conduitType];
  const maxArea = table['4"'];
  const areas = ods.map(od => (Math.PI * od * od) / 4).sort((a, b) => b - a);
  let n = 1;
  let buckets = [];
  while (true) {
    const cand = Array.from({ length: n }, () => []);
    const sums = Array(n).fill(0);
    for (const a of areas) {
      let minIdx = 0;
      for (let i = 1; i < n; i++) if (sums[i] < sums[minIdx]) minIdx = i;
      cand[minIdx].push(a);
      sums[minIdx] += a;
    }
    const ok = cand.every((b, i) => b.length === 0 || sums[i] <= maxArea * (necFillLimitPct(b.length) / 100));
    if (ok || n >= areas.length) {
      buckets = cand.filter(b => b.length > 0);
      break;
    }
    n++;
  }
  return buckets.map(b => {
    const sum = b.reduce((s, v) => s + v, 0);
    const limit = necFillLimitPct(b.length) / 100;
    const ts = NEC_CONDUIT_TRADE_SIZES.find(sz => sum <= table[sz] * limit) || '4"';
    return { tradeSize: ts, count: b.length };
  });
}

test('NEC Chapter 9 fill limits select proper trade sizes for 1, 2, and 3+ cables', () => {
  assert.equal(sizeConduit([12], 'EMT')[0].tradeSize, '3/4"');
  assert.equal(sizeConduit([12, 12], 'EMT')[0].tradeSize, '1-1/4"');
  assert.equal(sizeConduit([12, 12, 12], 'EMT')[0].tradeSize, '1-1/4"');
});

test('Parallel conduit splitting occurs when bundle exceeds 4-inch NEC fill', () => {
  const res = sizeConduit([48, 48, 48, 48, 48, 48], 'RGS');
  assert.equal(res.length, 6);
  assert.ok(res.every(r => r.tradeSize === '3"'));
});

test('groupLevelEquipmentDrops preserves raceway_type and conduit_type per drop', () => {
  const nodePositions = {
    N1: { x: 100, y: 100, level: 'Level 1', elevation_m: 3.5 },
    EQ1: { x: 175, y: 100, level: 'Level 1', elevation_m: 0.5, parent_node_id: 'N1' },
  };
  const branches = [
    {
      branch_id: 'BR_CDT_1',
      node_from: 'N1',
      node_to: 'EQ1',
      level: 'Level 1',
      branch_type: 'vertical',
      length_m: 3.0,
      extra_cable_m: 2.0,
      raceway_type: 'conduit',
      conduit_type: 'RGS',
    },
  ];
  const { groups } = groupLevelEquipmentDrops(nodePositions, branches, 'Level 1');
  assert.equal(groups.length, 1);
  assert.equal(groups[0].drops[0].racewayType, 'conduit');
  assert.equal(groups[0].drops[0].conduitType, 'RGS');
  assert.equal(groups[0].drops[0].extraCableM, 2.0);
});
