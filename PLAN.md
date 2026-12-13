# Implementation Plan: Audit Critical & High Bug Fixes via TDD (#1–#42)

## Goal
Resolve all verified Critical and High audit findings (#1–#42 across calculation parity, backend DB/API/Excel export, frontend state/tables/Excel import, and floor plan/geometry) on branch `fix/audit-critical-high-tdd` using strict Red → Green → Refactor TDD.

## Steps & Proof

1. **[DONE] Phase 0: Branch Setup & Baseline Commit (`92623b0`)**
   - Created `fix/audit-critical-high-tdd` and committed existing conduit/max-tray-width changes (33 files, excluding `.agents/`, `.antigravity/`, `ROADMAP.md`, `docs/`, `*.db`).

2. **[DONE] Phase 1: Calculation, Structural, Fittings & Catalog Parity (`827835b` — #1, #2, #3, #11, #20, #21, #22, #23, #24)**
   - **RED → GREEN**: Added TDD tests in `backend/tests/test_routing_engine.py` and `frontend/src/tests/tdd-phase1-calc.test.mjs`; fixed `signal`/`bus` bucket mapping, case-insensitive node canonicalization across `G.degree` & fittings, frontend 100mm/null-multiplier fitting bugs, `Branch.conduit_type = None` inheritance, safe `custom_od_by_type` matching, category auto-classification parity, `weight_kg_m` propagation & BOM weight, and catalog regex voltage/quad parsing.

3. **[DONE] Phase 2: Backend DB, Migrations, API, Excel Exporter & Env (`6691b7a` — #10, #12–#19)**
   - **RED → GREEN**: Added TDD tests in `backend/tests/test_database_crud.py`, `test_api.py`, and `test_excel_exporter.py`; fixed `DATABASE_URL` anchoring & `.env` loading, `PRAGMA foreign_keys=ON`, `init_and_migrate_db()` dialect guard/logging, `structural_safety_margin_pct=0.0`, `Branch.badge_offset` persistence, Alembic `c58966ac67f5` migration + DB stamp, empty lists on `/calculate-sizing`, CORS & `__main__`, and Excel formula sanitization + `Data Width (mm)` column.

4. **[DONE] Phase 3: Frontend State, Storage, Excel Import, Tooling & UI (`97dacd9` — #6, #7, #25–#32)**
   - **RED → GREEN**: Added TDD tests in `frontend/src/tests/tdd-phase3-frontend.test.mjs`; fixed `npm run lint`, `MissingSpecOdModal` explicit OD protection, `page.tsx` & `project-storage.ts` autosave/switch/calc races & offline cache, `DefaultsSettingsTab` pagination & batch rules, `NodesFittingsTab` multi-tier multiplier, `MappingModal` scope/reset/columns/preview, `BranchesTable`/`CablesTable` validation/row IDs/bulk delete/category sync, `excel.ts` decimal commas & parallel-run count, and conduit/structural UI labels.

5. **[DONE] Phase 4: Floor Plan & Geometry Fixes (`7b7bc94` — #4, #5, #8, #9, #33–#42)**
   - **RED → GREEN**: Added TDD tests in `frontend/src/tests/plan-math.test.mjs` (#33) and `frontend/src/tests/tdd-phase4-floorplan.test.mjs` (#8, #9, #41, #42); fixed polyline midpoint normal divisor (`segmentLen`), atomic `renamePlanBlobsBatch`, `handleUpdateFromFloorPlan` cable/fitting cascade & project key reset, `EditNodeModal` synchronous extra-cable & re-render resets, cross-level riser display, calibration modal/state, level-switch tracing reset, PDF.js worker/page/loadingTask cleanup, keyboard shortcut guards, `LevelDrawer` unplaced node ID, `PdfPagePickerModal` sync/cancellation, same-level drop candidate filtering, negative/order-aware riser elevation (`computeRiserTargetElevation`), and conduit badge width/`traceConduitType` sync.

6. **[DONE] Phase 5: Full Verification, Push & PR**
   - `backend`: `.\.venv\Scripts\python.exe -m pytest -v` → **70 passed**
   - `backend`: `.\.venv\Scripts\python.exe -m alembic current` → **`c58966ac67f5 (head)`**
   - `frontend`: `npm test` → **177 passed, 0 failed**
   - `frontend`: `npx tsc --noEmit` → **0 errors**
   - `frontend`: `npm run lint` → **0 errors**
   - `frontend`: `npm run build` → **Next.js 16.3.8 production build succeeded**
