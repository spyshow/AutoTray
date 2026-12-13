import test from 'node:test';
import assert from 'node:assert/strict';
import { registerTsHooks } from './_ts-loader.mjs';

registerTsHooks();

const { solveRoutingAndSizingClient, getEffectiveCableOd } = await import('../lib/client-calculator.ts');
const { calculateNetworkNodeFittings, generateFittingsAndReducersBom } = await import('../lib/fittings-engine.ts');
const { lookupCatalogCableOd } = await import('../lib/cable-catalog.ts');
const { resolveCableWeightKgM } = await import('../lib/structural-engine.ts');

test('Bug #1: signal and bus cables are sized in tray and conduit branches', () => {
  const params = {
    spare_margin_pct: 0,
    control_fill_pct: 40,
    default_tray_height_mm: 60,
    add_metallic_divider: true,
    divider_width_mm: 15,
    default_power_od_mm: 25,
    default_control_od_mm: 14,
    default_signal_od_mm: 10,
    default_data_od_mm: 8.5,
    default_global_od_mm: 15,
  };
  const branches = [
    { branch_id: 'BR_TRAY', node_from: 'A', node_to: 'B', level: 'Level 1', branch_type: 'horizontal', raceway_type: 'tray', length_m: 10 },
    { branch_id: 'BR_CDT', node_from: 'B', node_to: 'C', level: 'Level 1', branch_type: 'horizontal', raceway_type: 'conduit', conduit_type: 'EMT', length_m: 5 },
  ];
  const cables = [
    { cable_tag: 'C_PWR', source_node: 'A', dest_node: 'B', cable_type: 'Power', od_mm: 20, count: 1, category: 'power' },
    { cable_tag: 'C_SIG', source_node: 'A', dest_node: 'C', cable_type: 'Signal', od_mm: 12, count: 6, category: 'signal' },
    { cable_tag: 'C_BUS', source_node: 'A', dest_node: 'C', cable_type: 'Bus', od_mm: 10, count: 4, category: 'bus' },
  ];
  const resp = solveRoutingAndSizingClient(params, branches, cables);

  const bTray = resp.branches.find(b => b.branch_id === 'BR_TRAY');
  assert.equal(bTray.control_cables_count, 6);
  assert.equal(bTray.data_cables_count, 4);
  assert.ok(bTray.control_width_mm > 0);
  assert.ok(bTray.data_width_mm > 0);
  assert.equal(bTray.barrier_width_mm, 15);
  assert.ok(bTray.calculated_width_mm > 55);

  const bCdt = resp.branches.find(b => b.branch_id === 'BR_CDT');
  assert.ok(bCdt.conduits.length >= 2);
  assert.ok(bCdt.conduit_summary);
  assert.ok(bCdt.fill_ratio_pct > 0);
  assert.ok(resp.bom.conduits.length >= 1);
});

test('Bug #2: case-differing node names merge in supports, cover, and node fittings', () => {
  const params = {
    spare_margin_pct: 0,
    control_fill_pct: 40,
    default_tray_height_mm: 60,
    add_metallic_divider: false,
    divider_width_mm: 15,
    default_power_od_mm: 25,
    default_control_od_mm: 14,
    default_signal_od_mm: 10,
    default_data_od_mm: 8.5,
    default_global_od_mm: 15,
  };
  const branches = [
    { branch_id: 'BR_1', node_from: 'MCC_1', node_to: 'JB_1', level: 'Level 1', branch_type: 'horizontal', length_m: 10 },
    { branch_id: 'BR_2', node_from: 'jb_1', node_to: 'MTR_1', level: 'Level 1', branch_type: 'horizontal', length_m: 10 },
  ];
  const cables = [
    { cable_tag: 'C1', source_node: 'MCC_1', dest_node: 'MTR_1', cable_type: 'power', od_mm: 20, count: 1 },
  ];
  const nodeConfigs = {
    jb_1: { node_id: 'jb_1', include_cover: true },
  };
  const resp = solveRoutingAndSizingClient(params, branches, cables, nodeConfigs);
  const jbNodes = resp.nodes.filter(n => n.node_id.toUpperCase() === 'JB_1');
  assert.equal(jbNodes.length, 1);
  assert.equal(jbNodes[0].detected_fitting_type, 'horizontal_elbow_90');
  assert.equal(jbNodes[0].include_cover, true);
});

test('Bug #3: fittings-engine does not floor 50mm/75mm width at 100mm or zero quantity on null multiplier', () => {
  const branches = [
    { branch_id: 'BR_1', node_from: 'N1', node_to: 'N2', level: 'Level 1', branch_type: 'horizontal', length_m: 5, tray_height_mm: 60 },
    { branch_id: 'BR_2', node_from: 'N2', node_to: 'N3', level: 'Level 1', branch_type: 'horizontal', length_m: 5, tray_height_mm: 60 },
  ];
  const branchResults = [
    { branch_id: 'BR_1', recommended_commercial_width_mm: 50, tray_height_mm: 60, tray_tiers: 1 },
    { branch_id: 'BR_2', recommended_commercial_width_mm: 50, tray_height_mm: 60, tray_tiers: 1 },
  ];
  const userConfigs = {
    N2: { node_id: 'N2', notes: 'Saved from backend', quantity_multiplier: null },
  };
  const nodes = calculateNetworkNodeFittings(branches, branchResults, userConfigs, 100);
  const n2 = nodes.find(n => n.node_id === 'N2');
  assert.equal(n2.width_mm, 50);
  assert.equal(n2.height_mm, 60);
  assert.equal(Object.keys(n2.reducers).length, 0);
  assert.equal(n2.quantity_multiplier, 1);

  const bom = generateFittingsAndReducersBom(nodes);
  assert.equal(bom.fittings.find(f => f.fitting_type === 'horizontal_elbow_90').quantity, 1);
});

test('Bug #20: custom_od_by_type avoids substring hijacking and empty string matches', () => {
  const params = {
    spare_margin_pct: 0,
    control_fill_pct: 40,
    default_tray_height_mm: 60,
    add_metallic_divider: false,
    divider_width_mm: 15,
    default_power_od_mm: 25,
    default_control_od_mm: 14,
    default_signal_od_mm: 10,
    default_data_od_mm: 8.5,
    default_global_od_mm: 15,
    custom_od_by_type: { '2x1.5': 9.0, '4x5': 12.0 },
  };
  assert.equal(getEffectiveCableOd({ cable_tag: 'C1', source_node: 'A', dest_node: 'B', cable_type: '12x1.5', count: 1 }, params), 14.8);
  assert.equal(getEffectiveCableOd({ cable_tag: 'C2', source_node: 'A', dest_node: 'B', cable_type: '4x50', count: 1 }, params), 32.1);
  assert.equal(getEffectiveCableOd({ cable_tag: 'C3', source_node: 'A', dest_node: 'B', cable_type: 'mm', count: 1 }, params), 15.0);
});

test('Bug #22 & #23: structural weight uses resolved effOd and BOM uses explicit cable weight', () => {
  const params = {
    spare_margin_pct: 0,
    control_fill_pct: 40,
    default_tray_height_mm: 60,
    add_metallic_divider: false,
    divider_width_mm: 15,
    default_power_od_mm: 30,
    default_control_od_mm: 14,
    default_signal_od_mm: 10,
    default_data_od_mm: 8.5,
    default_global_od_mm: 15,
  };
  const branches = [{ branch_id: 'B1', node_from: 'A', node_to: 'B', level: 'Level 1', branch_type: 'horizontal', length_m: 10 }];
  const cables = [
    { cable_tag: 'C_WT', source_node: 'A', dest_node: 'B', cable_type: 'Custom Heavy', od_mm: 20, count: 1, weight_kg_m: 5.0 },
    { cable_tag: 'C_NO_OD', source_node: 'A', dest_node: 'B', cable_type: 'Power', count: 1 },
  ];
  const resp = solveRoutingAndSizingClient(params, branches, cables);
  // 30mm power cable empirical density = 30 * 30 * 0.0022 = 1.98 kg/m (not 15mm = 0.495)
  assert.equal(resolveCableWeightKgM({ cable_type: 'Power' }, 30), 1.98);
  assert.equal(resp.branches[0].cable_load_kg_m, 6.98);
  assert.equal(resp.bom.total_cable_weight_kg, 69.8);
});

test('Bug #24: catalog lookup strips voltage prefix and rejects multi-quad 3x4x0.5', () => {
  assert.equal(lookupCatalogCableOd('0.6/1kV 4x50'), 32.1);
  assert.equal(lookupCatalogCableOd('450/750V 1x16'), 9.2);
  assert.equal(lookupCatalogCableOd('3x4x0.5'), null);
});
