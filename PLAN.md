# Implementation Plan: Visual Floor Plan Tracing & Scale Measurement

Based on approved design document:
`C:\Users\jihad.kherfan.MCGI\.gstack\projects\ct-cal\Jihad.Kherfan-main-design-20261014-095128.md`

## 1. Overview & Goal
Enable engineers to upload architectural floor plans (PDF or raster image) per elevation level, calibrate the scale using a 2-point reference dimension, drop nodes (auto-incremented or from the cable schedule), and trace cable tray branches directly on the plan. Traced runs automatically compute branch lengths in meters and sync in real time with the Branches table, sizing engine, and BOM, while protecting manually typed table lengths.

Tabs will be reordered to place **1. Cables Schedule** first, so equipment nodes are defined upfront and ready to be placed directly onto **2. Floor Plan & Tracing**.

---

## 2. Phased Execution Steps

### Phase 1: Data Model & Schema Extensions (Backend & Frontend)
- **Files Touched:**
  - `frontend/src/lib/types.ts`: Add `is_manual_length?: boolean` to `Branch`. Add `LevelPlanMetadata` and `NodeCanvasPosition` interfaces. Add `floor_plans?: Record<string, LevelPlanMetadata>` and `node_positions?: Record<string, NodeCanvasPosition>` to `Project`.
  - `backend/app/db_models.py`: Add `is_manual_length = Column(Boolean, default=False, nullable=False)` to `BranchModel`. Add `floor_plans` and `node_positions` JSON columns to `ProjectModel`.
  - `backend/app/models.py`: Add `is_manual_length: Optional[bool] = False` to `BranchBase`. Add `floor_plans` and `node_positions` to `ProjectBase`.
  - `backend/app/crud.py`: Ensure `floor_plans`, `node_positions`, and `is_manual_length` are properly updated and retrieved in SQLite.
- **Proof of Correctness:**
  - Run `.venv\Scripts\python -m pytest backend/tests/test_database_crud.py` asserting project creation, update, and retrieval with `floor_plans`, `node_positions`, and `is_manual_length`.

---

### Phase 2: PDF Parsing & Math Helpers
- **Files Created / Touched:**
  - `frontend/src/lib/plan-math.ts`: Pure geometric functions:
    - `calculatePixelsPerMeter(p1, p2, distance, unit: 'm' | 'mm')` (enforces $\ge 20\text{px}$ threshold).
    - `calculateBranchLength(p1, p2, pxPerMeter)`.
    - `applyOrthogonalSnap(p1, current, snapAngles: [0, 45, 90])`.
  - `frontend/src/lib/plan-storage.ts`: Lightweight browser `IndexedDB` wrapper (`AutoTrayPlanStore`) storing binary blobs by `plan_${projectId}_${level}`.
  - Install `pdfjs-dist` in `frontend/package.json` and configure `public/pdf.worker.min.mjs`.
  - `frontend/src/tests/plan-math.test.mjs`: Automated unit test suite.
- **Proof of Correctness:**
  - Run `node --test src/tests/plan-math.test.mjs` verifying accurate millimeter-to-meter conversion, scale math, snap angles, and 20px minimum validation.

---

### Phase 3: Core Viewport & Floor Plan Canvas Component
- **Files Created:**
  - `frontend/src/components/floor-plan/floor-plan-viewer.tsx`:
    - Loaded with `next/dynamic({ ssr: false })`.
    - Renders PDF page or image to an HTML5 `<canvas>` once at intrinsic 1x resolution.
    - Viewport container uses single CSS GPU transform (`translate3d(panX, panY, 0) scale(zoomScale)`) supporting mouse drag and wheel zoom with 60fps performance.
    - Overlay `<svg>` matches canvas intrinsic coordinates, rendering nodes, branches, snap rings, and the active rubber-band line.
- **Proof of Correctness:**
  - Verify pan/zoom matrix math translates screen mouse coordinates $(X_{screen}, Y_{screen})$ accurately to intrinsic drawing pixels $(X_{img}, Y_{img})$ across various zoom levels.

---

### Phase 4: Toolbar, Sheet Selector & Calibration Modal
- **Files Created:**
  - `frontend/src/components/floor-plan/floor-plan-toolbar.tsx`: Level switcher, upload button, tool mode selector (`Select`, `Calibrate`, `Add Node`, `Trace Branch`), and scale badge (`1 m = 42.5 px`).
  - `frontend/src/components/floor-plan/pdf-page-picker-modal.tsx`: Thumbnail / page index selector for multi-page architectural PDF drawings.
  - `frontend/src/components/floor-plan/calibrate-modal.tsx`: 2-point dimension input with `m` vs `mm` toggle, calculating `pixelsPerMeter`, with re-calibration prompt when branches already exist on the level.
- **Proof of Correctness:**
  - Upload multi-page PDF, select page, click 2 points with known 6000mm length, verify `pixelsPerMeter` is saved and displayed in toolbar.

---

### Phase 5: Node Placement, Branch Tracing & Cascade Delete
- **Files Created / Touched:**
  - `frontend/src/components/floor-plan/node-placement-popover.tsx`:
    - Proposes next sequential identifier via `incrementIdentifier` (`N01` $\to$ `N02`).
    - Searchable combobox to place existing unplaced nodes from Cable Schedule.
  - Implement branch tracing state machine in `floor-plan-viewer.tsx`:
    - Hover near node shows snap ring ($\le 15\text{px}$).
    - Click Node A $\to$ rubber-band preview line with real-time length tooltip.
    - Shift key locks orthogonal angles ($0^\circ, 45^\circ, 90^\circ$).
    - Click Node B $\to$ appends branch row with calculated `length_m`.
  - Node deletion on canvas prompts confirmation to cascade-delete connected branches.
- **Proof of Correctness:**
  - Tracing between two nodes at 500px with a 50 px/m scale creates a 10.0m branch in `branches` state with `is_manual_length: false`.

---

### Phase 6: Vertical Riser Tool & Multi-Level Anchoring
- **Files Created:**
  - `frontend/src/components/floor-plan/riser-modal.tsx`:
    - Triggered by clicking a node $\to$ "Add Vertical Riser".
    - User selects destination level and confirms riser height.
    - Creates `branch_type: 'vertical'` branch with exact height.
    - Automatically anchors target node on destination level at matching $(X, Y)$ coordinate.
- **Proof of Correctness:**
  - Create riser from Node N01 (Level 1) to Level 2. Switch level to Level 2 and verify N01_L2 is already anchored at the matching coordinate with a vertical riser marker.

---

### Phase 7: Tab Reordering, Table Sync & Precedence Protection
- **Files Touched:**
  - `frontend/src/app/page.tsx`:
    - Reorder tabs to:
      1. Cables Schedule
      2. Floor Plan & Tracing (New Tab)
      3. Branches & Risers
      4. Nodes & Fittings
      5. Multi-Level Plant Topology
      6. Sizing Results Dashboard
      7. Bill of Materials (BOM)
    - Wire `floor_plans` and `node_positions` to project state persistence.
  - `frontend/src/components/branches-table.tsx`:
    - Length cell displays `[Manual]` badge if `branch.is_manual_length` is true.
    - Typing a length by hand sets `is_manual_length: true`.
    - Provide a "Reset to Plan" button to revert to plan measurement.
  - `frontend/src/components/floor-plan/level-drawer.tsx`:
    - 320px collapsible slide-over drawer displaying branches and nodes on the active level with bi-directional highlight on click.
- **Proof of Correctness:**
  - Type manual length (e.g. 15.0m) in Branches table; verify `[Manual]` badge appears and moving nodes on canvas does not overwrite it.
  - Run full test suites:
    - Frontend: `npm test` (all tests passing)
    - Backend: `pytest` (all tests passing)
    - Production build: `npm run build` (0 compile errors)

---

### Phase 8: Floor Plan Page Rotation & Node Editing Modal [COMPLETED]
- **Files Touched / Created:**
  - `frontend/src/lib/types.ts`: Added `rotation?: number` (0 | 90 | 180 | 270) to `LevelPlanMetadata`.
  - `frontend/src/lib/plan-math.ts`: Added `screenToIntrinsic`, `intrinsicToScreen`, and `calculateRotatedCenter` with complete matrix inversion math.
  - `frontend/src/components/floor-plan/floor-plan-toolbar.tsx`: Added "Rotate 90°" button with `RotateCw` icon displaying current rotation angle (`0°`, `90°`, `180°`, `270°`).
  - `frontend/src/components/floor-plan/edit-node-modal.tsx`: Modal to edit Node ID, elevation, and level with cascade rename across cables, branches, and fittings.
  - `frontend/src/components/floor-plan/floor-plan-viewer.tsx`: Wired rotation transform to canvas & SVG overlay, counter-rotated text labels by `-rotation`, and opened `EditNodeModal` upon clicking a node in `select` mode or double-clicking.
  - `frontend/src/components/floor-plan/level-drawer.tsx`: Added pencil icon to edit nodes directly from the level drawer.
  - `frontend/src/tests/plan-math.test.mjs`: Automated tests for coordinate inversion across 0°, 90°, 180°, and 270°.
- **Proof of Correctness:**
  - Tested coordinate inversion round-trips for 0°, 90°, 180°, and 270°.
  - 115/115 frontend tests passing (`npm test`).
  - 47/47 backend tests passing (`pytest`).
  - Next.js production build succeeded (`npm run build`).

---

### Phase 9: Single-Click Node Selection & Multi-Segment Polyline Branch Tracing
- **Goal:**
  1. Fix the double-click initiation issue and enable immediate single-click completion upon selecting or snapping to the destination node.
  2. Support drawing multi-segment runs with bends/corners (waypoints) between start and destination nodes, saving them as one single branch whose `length_m` is the exact sum of all segment lengths.
- **Files Touched / Created:**
  - `frontend/src/lib/types.ts`: Add optional `waypoints?: Point[]` to `Branch` interface.
  - `frontend/src/lib/plan-math.ts`:
    - `calculatePolylineLength(points: Point[], pixelsPerMeter: number): number`.
    - `getPolylineMidpoint(points: Point[]): { point: Point; angleDeg: number }` for positioning the branch badge along the route.
  - `frontend/src/tests/plan-math.test.mjs`: Unit test polyline length calculation with multiple corners/bends.
  - `backend/app/models.py` & `backend/app/db_models.py` & `backend/app/crud.py` & `backend/app/database.py`: Add `waypoints` JSON column to `BranchModel` and Pydantic schemas with automatic SQLite migration.
  - `frontend/src/components/floor-plan/floor-plan-viewer.tsx`:
    - Restrict `distMoved >= 6` drag suppression strictly to `activeTool === 'select'`, eliminating the node double-click requirement.
    - Enable single click on Node A to begin, intermediate canvas clicks to add bend waypoints, and single click on Node B (or clicking within snap radius) to finish.
    - Render multi-segment branches and live tracing line as `<polyline>` with bend vertices and real-time cumulative meter length.
    - Pressing Escape/Backspace pops the last waypoint.
    - Recalculate multi-segment branch lengths when moving connected nodes.
- **Proof of Correctness:**
  - Unit tests in `plan-math.test.mjs` verifying multi-segment distance summing across bends.
  - All frontend tests pass (`npm test`).
  - All backend tests pass (`pytest`).
  - Next.js production build compiles cleanly (`npm run build`).

---

### Phase 10: Same-Level Vertical Cable Tray (Equipment / Panel Drop)
- **Goal:**
  1. Enable adding vertical cable trays on the same floor level (e.g. dropping down from an overhead horizontal cable tray to a panel, switchboard, MCC, or field equipment).
  2. In `RiserModal`, allow choosing `activeLevel` alongside other floor levels, clearly distinguishing between "Same Level - Equipment / Panel Drop" and multi-floor "Floor Riser".
  3. Allow picking existing equipment/panel nodes on the active level (e.g. `PNL_01`, `MCC-1`) or generating a new drop node (`<sourceNode>_DROP` / `<sourceNode>_PNL`).
  4. When a new drop node is placed on the same level, offset it by +35px X so both the tray node and drop node are distinctly visible, legible, and independently selectable/draggable without label overlap. For existing nodes, preserve their current coordinates.
  5. Render the same-level drop branch on the active level canvas as a vertical branch (pink dashed line `#ec4899`, pink callout badge with vertical arrows `↕` and height in meters).
- **Files Touched / Created:**
  - `frontend/src/components/floor-plan/riser-modal.tsx`: Support active level option, existing node autocomplete/selection, drop vs rise direction helper, and target node coordinate resolution.
  - `frontend/src/components/floor-plan/floor-plan-viewer.tsx`: Pass available nodes and existing node positions to `RiserModal`, handle same-level drop target positioning without overwriting existing node locations.
  - `frontend/src/tests/riser-modal.test.mjs`: Automated unit test verifying same-level vertical tray creation, node suggestion, and target position logic.
- **Proof of Correctness:**
  - Unit tests verifying same-level drop and riser generation logic pass.
  - All frontend tests pass (`npm test`).
  - All backend tests pass (`pytest`).
  - Next.js production build succeeds (`npm run build`).

## 3. GSTACK REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|--------|---------|-----|------|--------|----------|
| CEO Review | `/plan-ceo-review` | Scope & strategy | 0 | — | — |
| Codex Review | `/codex review` | Independent 2nd opinion | 1 | Completed | Challenged 2D riser overlap; resolved with dedicated Riser Tool |
| Eng Review | `/plan-eng-review` | Architecture & tests (required) | 1 | APPROVED (9.5/10) | 8 issues caught & resolved across schema, PDF.js, and coords |
| Design Review | `/plan-design-review` | UI/UX gaps | 0 | — | — |
| DX Review | `/plan-devex-review` | Developer experience gaps | 0 | — | — |

**VERDICT:** APPROVED BY /plan-eng-review — ready for implementation.

---

### Phase 11: Multi-Endpoint Equipment Drops & Rectangular Callout Box on Floor Plan
- **Goal:**
  1. Allow adding multiple equipment drop endpoints from a single tray node on the same floor level (via `RiserModal` and `EditNodeModal`) so engineers don't have to place separate crowded node dots for each equipment drop.
  2. Render all equipment drop endpoints attached to a parent tray node inside a single clean, draggable **rectangular callout box** on the floor plan canvas (with a single dashed connector line to the parent node and each drop endpoint name stacked neatly inside the rectangle), preventing circle and label crowding.
  3. Preserve full compatibility with cable routing and branch sizing: each drop endpoint has a vertical drop branch connecting it to the parent tray node, and existing crowded drop nodes can be merged into the rectangular box simply by selecting them in `RiserModal`.
- **Steps & Proof of Correctness:**
  - **Step 1 — Data Model & Grouping Helper (`frontend/src/lib/types.ts`, `frontend/src/lib/plan-math.ts`):**
    - Add optional `parent_node_id?: string` to `NodeCanvasPosition`.
    - Add pure helper `groupLevelEquipmentDrops(activeLevelNodes, activeLevelBranches, allBranches)` in `plan-math.ts` that identifies equipment drop nodes belonging to a parent node on the active level (via explicit `parent_node_id` or same-level vertical drop branches to leaf endpoints) and computes rectangular callout box dimensions.
    - *Proof:* Unit tests in `frontend/src/tests/plan-math.test.mjs` verifying multi-drop grouping, leaf detection, and rectangular box layout sizing.
  - **Step 2 — Multi-Drop Selection in `RiserModal` & `EditNodeModal` (`riser-modal.tsx`, `edit-node-modal.tsx`):**
    - Upgrade `RiserModal` in same-level drop mode so users can select/check multiple equipment tags from the Cable Schedule (or type/add multiple tags) and create vertical drop branches for all of them in one action, anchoring them into a single rectangular drop group (`parent_node_id: sourceNode`).
    - Show attached equipment drops inside `EditNodeModal` with quick actions to add more drops or remove individual drop endpoints.
    - *Proof:* Unit tests in `frontend/src/tests/plan-math.test.mjs` / `branches.test.mjs` verifying multi-drop branch creation and position consolidation.
  - **Step 3 — Rectangular Drop Box Rendering & Group Dragging on Floor Plan (`floor-plan-viewer.tsx`, `level-drawer.tsx`):**
    - Suppress duplicate individual node circles and overlapping vertical branch badges for grouped drop nodes.
    - Render a single dashed drop connector line from the parent node to a counter-rotated rectangular callout box listing all drop point names (plus drop height header).
    - Support dragging the rectangular drop box as a single unit, clicking individual drop names inside the rectangle to inspect/edit them, and clicking the `+` header action to add more drops.
    - *Proof:* Run frontend test suite (`npm test`), backend test suite (`pytest`), and production build (`npm run build`).

---

### Phase 12: Direct Destination (To) Column Mapping & Preservation from Excel Upload
- **Goal:**
  1. In the Cable Schedule, the **Destination (To)** column (`dest_node`) must strictly point to and preserve the exact value from the Excel column assigned to Destination (To) during file upload (`cableDestCol`).
  2. Prevent smart node normalization / panel collapsing from replacing `dest_node` with the parent panel name. Any detected or mapped destination panel is preserved separately in `cable.dest_panel` (rendered as the `Panel: <name>` badge), leaving `dest_node` intact with the user's assigned column value.
  3. Align the Column Mapping Modal UI field labels to **"Destination (To) \*"** and **"Source (From) \*"** to match the Cable Schedule table headers 1:1.
- **Steps & Proof of Correctness:**
  - **Step 1 — Mapping & Parser Logic (`frontend/src/lib/excel.ts`):**
    - In `mapRawDataToCables`, preserve `rawDst` directly as `dst` without allowing `normalizeIecNodes` to overwrite `dst` with `cleanPanel` or collapse to the parent panel. If `cleanPanel` / `resolvedDstPanel` is present, it populates `dest_panel` only.
    - In `autoDetectCablesMapping`, enhance patterns for `cableDestCol` and `cableSourceCol` for robust header matching.
    - *Proof:* Unit tests in `frontend/src/tests/excel.test.mjs` verifying `dest_node` faithfully matches the assigned Excel column value across various column names and IEC designations.
  - **Step 2 — Modal UI Terminology Alignment (`frontend/src/components/mapping-modal.tsx`):**
    - Update field label from "Dest Node *" to "Destination (To) *" and "Source Node *" to "Source (From) *" so users see exact 1:1 matching with the Cable Schedule table headers.
    - *Proof:* Visual inspection and verification that select dropdown state and mapping object keys remain seamlessly bound.
  - **Step 3 — Comprehensive Automated Verification:**
    - Run `npm test` in `frontend` (all unit tests passing).
    - Run `.venv\Scripts\python -m pytest` in `backend` (all backend tests passing).
    - Run `npm run build` in `frontend` (clean production build with 0 TypeScript/lint errors).

---

### Phase 13: Compact Single-Line Branch Pill Badges & Anti-Overlap Callout Layout
- **Goal:**
  1. Condense branch display labels on the floor plan canvas by normalizing `Plan -3` / `Level -3` to `L-3` in `formatLevelCode` and adding `formatBranchCanvasLabel(branchId, activeLevel)` in `frontend/src/lib/utils.ts` (e.g. `BR_Plan_-3_02` → `BR-02`) while keeping full `branch_id` values intact in tooltips, tables, and exports.
  2. Replace the oversized 2-line (`32px`-tall) branch badge in `frontend/src/components/floor-plan/floor-plan-viewer.tsx` with a sleek `16px`-tall single-line pill (`BR-02 · 5.0m`).
  3. Add collision-aware callout placement (`calculateLevelBranchBadgeLayouts` and `sideSign`/`badgeH` support in `calculateBranchBadgeLayout` in `frontend/src/lib/plan-math.ts`) so adjacent short branches automatically alternate above/below the tray run or stagger leader offsets instead of stacking over each other.
- **Proof of Correctness:**
  - Unit tests in `frontend/src/tests/branches.test.mjs` and `frontend/src/tests/plan-math.test.mjs` verifying `formatLevelCode`, `formatBranchCanvasLabel`, `sideSign` callout flipping, and non-overlapping layout for adjacent short branches.
  - Run `npm --prefix frontend test` (all unit tests pass).
  - Run `npm --prefix frontend run build` (clean production build with 0 TypeScript/lint errors).

---

### Phase 14: Default $\le 1.5\text{ mm}^2$ or $> 7$ Wire Cables to Control / Signal in Type Normalization
- **Goal:**
  1. In `guessCableCategory` and `mapRawDataToCables` (`frontend/src/lib/excel.ts`), default any cable with conductor cross-section $\le 1.5\text{ mm}^2$ or wire/core count $> 7$ to `control` (`Control / Signal`).
  2. In `MappingModal` (`frontend/src/components/mapping-modal.tsx`), update `proceedToTypeNormalization` and Step 4 (`Type Normalization`) so scanned types—whether from `cableTypeCol` or combined `cableCoresCol` / `cableSizeCol` columns—default to `Control / Signal` when conductor size $\le 1.5\text{ mm}^2$ or wire count $> 7$.
- **Proof of Correctness:**
  - Unit tests in `frontend/src/tests/excel.test.mjs` verifying `<= 1.5 mm²`, `> 7 wires`, `<= 7 wires & > 1.5 mm²`, and separate Cores/Size column handling.
  - Run `npm --prefix frontend test` (all unit tests pass).
  - Run `npm --prefix frontend run build` (clean production build with 0 TypeScript/lint errors).



