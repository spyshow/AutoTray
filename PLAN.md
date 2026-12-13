# Implementation Plan: Configurable Max Tray Width (Default 600 mm) & Automatic Balanced Multi-Tier Tray Splitting

## Goal
Add configurable `max_tray_width_mm` (defaulting to `600` mm, selectable from `300` to `700` mm in Settings) and automatic balanced multi-tier tray splitting when a branch's `calculated_width_mm` exceeds the active maximum single tray width (`tray_tiers = ceil(calculated_width / max_std_width)`, `rec_width = smallest allowed commercial width >= calculated_width / tray_tiers`), while scaling structural loads, supports, couplers, BOM tray lengths/sections, node fittings, and port reducers, and updating UI/Excel labels.

## Steps & Proof

1. **Backend Models, DB Schema, Migration & CRUD (`backend/app/`)**
   - `models.py`: Add `max_tray_width_mm` (`600`) to `CalculationParameters`; add `tray_tiers` to `BranchSizingResult`, `tiers` to `ConnectedBranchInfo` and `CalculatedNodeFitting`, and `quantity` to `NodePortReducer`.
   - `db_models.py` & `database.py`: Add `max_tray_width_mm` column on `ProjectParametersModel` and `ALTER TABLE` SQLite migration.
   - `crud.py`: Persist and serialize `max_tray_width_mm`.
   - **Proof**: Unit test in `backend/tests/test_database_crud.py` creating, reading, and updating `max_tray_width_mm`.

2. **Backend Routing Engine, Structural Scaling, Fittings, BOM & Excel Export (`backend/app/`)**
   - `routing_engine.py`: Implement configurable `max_tray_width_mm` filtering on `STANDARD_COMMERCIAL_WIDTHS`, balanced multi-tier split calculation (`tray_tiers`, `rec_width`, `fill_ratio_pct`, `OVERFILL_SPLIT_TIER`), per-tier structural load span evaluation and scaled `tray_dead_load_kg_m` / `supports_count`, conduit `tray_tiers=0`, `tray_tiers` multiplication in `calculate_network_node_fittings` and `generate_bill_of_materials`, and `summary.total_tray_length_m = bom.total_tray_length_m`.
   - `excel_exporter.py`: Fix `Overfilled Branches (>900mm)` label to `Multi-Tier Split Branches` and format multi-tier tray sizes as `{tiers} × {width} mm`.
   - **Proof**: Unit tests in `backend/tests/test_routing_engine.py` and `backend/tests/test_excel_exporter.py` executed via `pytest`.

3. **Frontend Types, Client Calculator, Fittings Engine & UI (`frontend/src/`)**
   - `types.ts`, `sample-data.ts`, `client-calculator.ts`, `fittings-engine.ts`: Mirror `max_tray_width_mm` (default `600`), balanced multi-tier splitting, structural scaling, BOM scaling, and fittings/reducers scaling.
   - `defaults-settings-tab.tsx`, `results-table.tsx`, `kpi-cards.tsx`, `network-graph-view.tsx`, `nodes-fittings-tab.tsx`: Add Maximum Single Tray Width selector, dim widths above max in reference card, render multi-tier badges/sizes (`2 × 450 mm`, `2-Tier Split`), and replace stale `> 900mm` / `700mm` text.
   - **Proof**: Unit tests in `frontend/src/tests/` executed via `npm test` and production build via `npm run build`.
