import test from 'node:test';
import assert from 'node:assert/strict';
import { registerTsHooks } from './_ts-loader.mjs';

registerTsHooks();

// Mock minimal browser localStorage for project-storage.ts tests
const memStorage = new Map();
globalThis.window = globalThis;
globalThis.localStorage = {
  getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
  setItem: (k, v) => { memStorage.set(k, String(v)); },
  removeItem: (k) => { memStorage.delete(k); },
  clear: () => { memStorage.clear(); },
};

const excelMod = await import('../lib/excel.ts');
const storageMod = await import('../lib/project-storage.ts');
const fittingsMod = await import('../lib/fittings-engine.ts');
const utilsMod = await import('../lib/utils.ts');

test('Bug #6: isCableMissingOdSpec ignores cables that already have explicit od_mm > 0', () => {
  assert.equal(typeof excelMod.isCableMissingOdSpec, 'function', 'isCableMissingOdSpec must be exported');
  const explicitPower = { cable_tag: 'C1', source_node: 'A', dest_node: 'B', cable_type: 'Power', od_mm: 42.5, count: 1 };
  const missingCustom = { cable_tag: 'C2', source_node: 'A', dest_node: 'B', cable_type: '24x1.5 mm²', count: 1 };
  const catalogMatch = { cable_tag: 'C3', source_node: 'A', dest_node: 'B', cable_type: '4x50 mm²', count: 1 };
  const ruleMatch = { cable_tag: 'C4', source_node: 'A', dest_node: 'B', cable_type: 'MY_CUSTOM mm²', count: 1 };

  assert.equal(excelMod.isCableMissingOdSpec(explicitPower, {}), false);
  assert.equal(excelMod.isCableMissingOdSpec(missingCustom, {}), true);
  assert.equal(excelMod.isCableMissingOdSpec(catalogMatch, {}), false);
  assert.equal(excelMod.isCableMissingOdSpec(ruleMatch, { 'my_custom': 18.0 }), false);
});

test('Bug #7: syncStoredProjects & upsertStoredProject allow offline updateStoredProject on DB-loaded projects', () => {
  memStorage.clear();
  assert.equal(typeof storageMod.syncStoredProjects, 'function', 'syncStoredProjects must be exported');
  assert.equal(typeof storageMod.upsertStoredProject, 'function', 'upsertStoredProject must be exported');

  const dbProj = {
    id: 'PRJ_DB_100',
    name: 'Refinery',
    code: 'REF-100',
    parameters: {},
    branches: [{ branch_id: 'B1', node_from: 'A', node_to: 'B', level: 'Level 1', branch_type: 'horizontal', length_m: 10 }],
    cables: [],
  };
  storageMod.syncStoredProjects([dbProj]);

  const updated = storageMod.updateStoredProject('PRJ_DB_100', {
    cables: [{ cable_tag: 'C1', source_node: 'A', dest_node: 'B', cable_type: '4x50', count: 1 }],
  });
  assert.ok(updated, 'updateStoredProject must succeed offline after DB sync');
  assert.equal(updated.cables.length, 1);
});

test('Bug #26: applyCatalogRulesToCables updates all matching cables across multiple selected items in one pass', () => {
  assert.equal(typeof excelMod.applyCatalogRulesToCables, 'function', 'applyCatalogRulesToCables must be exported');
  const cables = [
    { cable_tag: 'C1', source_node: 'A', dest_node: 'B', cable_type: '4x50 mm²', od_mm: 10, count: 1 },
    { cable_tag: 'C2', source_node: 'A', dest_node: 'B', cable_type: '4x240', od_mm: 10, count: 1 },
  ];
  const updated = excelMod.applyCatalogRulesToCables(cables, { '4x50': 32.1, '4x240': 70.2 });
  assert.equal(updated[0].od_mm, 32.1);
  assert.equal(updated[1].od_mm, 70.2);
});

test('Bug #27: computeFittingMultiplierForType preserves multi-tier factor for 90° and 45° fittings', () => {
  assert.equal(typeof fittingsMod.computeFittingMultiplierForType, 'function', 'computeFittingMultiplierForType must be exported');
  assert.equal(fittingsMod.computeFittingMultiplierForType('horizontal_tee', 2), 2);
  assert.equal(fittingsMod.computeFittingMultiplierForType('horizontal_elbow_45', 2), 4);
  assert.equal(fittingsMod.computeFittingMultiplierForType('horizontal_elbow_90', 1), 1);
});

test('Bugs #29 & #30: parsePositiveNumberInput rejects <= 0 / NaN and getNextUniqueCableTag avoids collisions', () => {
  assert.equal(typeof utilsMod.parsePositiveNumberInput, 'function', 'parsePositiveNumberInput must be exported');
  assert.equal(typeof utilsMod.getNextUniqueCableTag, 'function', 'getNextUniqueCableTag must be exported');

  assert.equal(utilsMod.parsePositiveNumberInput('-5'), null);
  assert.equal(utilsMod.parsePositiveNumberInput('0'), null);
  assert.equal(utilsMod.parsePositiveNumberInput('abc'), null);
  assert.equal(utilsMod.parsePositiveNumberInput('12.5'), 12.5);

  const existing = [{ cable_tag: 'C_NEW_1' }, { cable_tag: 'C_NEW_3' }];
  const tag = utilsMod.getNextUniqueCableTag(existing);
  assert.ok(tag !== 'C_NEW_1' && tag !== 'C_NEW_3', `Generated colliding tag: ${tag}`);
});

test('Bug #31: Excel import preserves parallel runs count, comma decimals, and Cable Size header mapping', () => {
  // 1. Cable Size header containing 4x50 mm² should map to cableTypeCol
  const det = excelMod.autoDetectCablesMapping(['Tag', 'From', 'To', 'Cable Size', 'Qty']);
  assert.equal(det.cableTypeCol, 'Cable Size');

  // 2. Parallel runs Qty=3 with Cross Section=50 must NOT become 3x50 with count=1
  const rows = [
    ['Tag', 'From', 'To', 'Cross Section', 'Qty', 'OD (mm)'],
    ['C_1', 'A', 'B', '50', '3', '14,5'],
  ];
  const map1 = excelMod.autoDetectCablesMapping(rows[0]);
  const cables = excelMod.mapRawDataToCables(rows, 0, map1);
  assert.equal(cables[0].count, 3);
  assert.equal(cables[0].od_mm, 14.5);

  // 3. Branch European comma decimals in length_m and tray_height_mm
  const bRows = [
    ['Branch ID', 'From', 'To', 'Length (m)', 'Tray Height (mm)'],
    ['B1', 'A', 'B', '12,5', '75,5'],
  ];
  const bMap = excelMod.autoDetectBranchesMapping(bRows[0]);
  const branches = excelMod.mapRawDataToBranches(bRows, 0, bMap);
  assert.equal(branches[0].length_m, 12.5);
  assert.equal(branches[0].tray_height_mm, 75.5);
});
