'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import {
  CalculationParameters,
  Branch,
  Cable,
  CalculationResponse,
  Project,
  NodeFittingConfig,
  NodePortReducer,
  LevelPlanMetadata,
  NodeCanvasPosition,
} from '@/lib/types';
import { DEFAULT_PARAMETERS, SAMPLE_BRANCHES, SAMPLE_CABLES } from '@/lib/sample-data';
import {
  fetchProjectsFromDatabase,
  fetchProjectFromDatabase,
  createProjectInDatabase,
  updateProjectInDatabase,
  deleteProjectFromDatabase,
  calculateProjectInDatabase,
  getStoredActiveProjectId,
  setStoredActiveProjectId,
  updateStoredProject,
} from '@/lib/project-storage';
import { HeaderConfig } from '@/components/header-config';
import { KpiCards } from '@/components/kpi-cards';
import { ResultsTable } from '@/components/results-table';
import { CablesTable } from '@/components/cables-table';
import { BranchesTable } from '@/components/branches-table';
import { NodesFittingsTab } from '@/components/nodes-fittings-tab';
import { NetworkGraphView } from '@/components/network-graph-view';
import { MappingModal } from '@/components/mapping-modal';
import { DefaultsSettingsTab } from '@/components/defaults-settings-tab';
import { BomTab } from '@/components/bom-tab';
import { ProjectModal } from '@/components/project-modal';
import { MissingSpecOdModal } from '@/components/missing-spec-od-modal';
import { EmptyProjectState } from '@/components/empty-project-state';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { calculateSizingApi, exportExcelApi, downloadSampleTemplateApi } from '@/lib/api';
import { solveRoutingAndSizingClient } from '@/lib/client-calculator';
import { lookupCatalogCableOd } from '@/lib/cable-catalog';
import { createSampleWorkbookBlob, isCableMissingOdSpec } from '@/lib/excel';
import {
  LayoutDashboard,
  Cable as CableIcon,
  Layers,
  Network,
  GitBranch,
  AlertTriangle,
  Sliders,
  Package,
  MapPin,
} from 'lucide-react';

const FloorPlanViewer = dynamic(
  () => import('@/components/floor-plan/floor-plan-viewer'),
  {
    ssr: false,
    loading: () => (
      <div className="h-[650px] w-full bg-slate-900 rounded-lg flex items-center justify-center text-slate-400">
        Loading Floor Plan Viewer...
      </div>
    ),
  }
);

export default function AutoTrayRouterPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProject, setActiveProject] = useState<Project | null>(null);
  const [isProjectModalOpen, setIsProjectModalOpen] = useState(false);
  const [isInitialSetup, setIsInitialSetup] = useState(false);

  const [parameters, setParameters] = useState<CalculationParameters>(DEFAULT_PARAMETERS);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [cables, setCables] = useState<Cable[]>([]);
  const [nodeConfigs, setNodeConfigs] = useState<Record<string, NodeFittingConfig>>({});
  const [floorPlans, setFloorPlans] = useState<Record<string, LevelPlanMetadata>>({});
  const [nodePositions, setNodePositions] = useState<Record<string, NodeCanvasPosition>>({});
  const [activePlanLevel, setActivePlanLevel] = useState<string>('Level 1');
  const [calculationResult, setCalculationResult] = useState<CalculationResponse | null>(null);

  const [activeTab, setActiveTab] = useState<string>('cables');
  const [isMappingModalOpen, setIsMappingModalOpen] = useState(false);
  const [initialMappingScope, setInitialMappingScope] = useState<'both' | 'cables_only' | 'branches_only'>('both');
  const [isCalculating, setIsCalculating] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isMissingSpecModalOpen, setIsMissingSpecModalOpen] = useState(false);
  const [missingSpecTarget, setMissingSpecTarget] = useState<string | undefined>(undefined);

  const isMountedRef = useRef(false);
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const skipNextSaveRef = useRef(false);
  const pendingSaveRef = useRef<{ id: string; updates: Partial<Project> } | null>(null);
  const calcReqIdRef = useRef(0);
  const calcAbortRef = useRef<AbortController | null>(null);

  const flushPendingSave = useCallback(() => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (pending) {
      pendingSaveRef.current = null;
      updateProjectInDatabase(pending.id, pending.updates)
        .then(() => calculateProjectInDatabase(pending.id).catch(() => {}))
        .catch(err => console.error('Failed to flush pending project save:', err));
    }
  }, []);

  // 1. Initial Load: Check backend SQLite database for existing projects
  useEffect(() => {
    let isCancelled = false;

    async function initProjects() {
      const loaded = await fetchProjectsFromDatabase();
      if (isCancelled) return;
      setProjects(loaded);

      if (loaded.length === 0) {
        setIsInitialSetup(true);
        setIsProjectModalOpen(true);
      } else {
        const activeId = getStoredActiveProjectId();
        const match = loaded.find(p => p.id === activeId) || loaded[0];
        switchActiveProject(match);
      }
      isMountedRef.current = true;
    }

    initProjects();
    return () => {
      isCancelled = true;
    };
  }, []);

  const switchActiveProject = (proj: Project) => {
    skipNextSaveRef.current = true;
    setActiveProject(proj);
    setStoredActiveProjectId(proj.id);
    setParameters(proj.parameters || DEFAULT_PARAMETERS);
    setBranches(proj.branches || []);
    setCables(proj.cables || []);
    setNodeConfigs(proj.node_fittings || {});
    setFloorPlans(proj.floor_plans || {});
    setNodePositions(proj.node_positions || {});
    setCalculationResult(proj.latest_calculation ?? null);
    const firstLevel =
      Object.keys(proj.floor_plans || {})[0] ||
      proj.branches?.[0]?.level ||
      'Level 1';
    setActivePlanLevel(firstLevel);
  };

  // 2. Persist project changes whenever parameters, branches, cables, nodeConfigs, floorPlans, or nodePositions update
  useEffect(() => {
    if (!isMountedRef.current || !activeProject) return;
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }

    const updates: Partial<Project> = {
      parameters,
      branches,
      cables,
      node_fittings: nodeConfigs,
      floor_plans: floorPlans,
      node_positions: nodePositions,
    };

    // Immediately cache locally
    updateStoredProject(activeProject.id, updates);

    setProjects(prev =>
      prev.map(p =>
        p.id === activeProject.id
          ? {
              ...p,
              ...updates,
              updatedAt: new Date().toISOString(),
            }
          : p
      )
    );

    // Debounce sync to backend database (400ms)
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    pendingSaveRef.current = { id: activeProject.id, updates };
    const targetId = activeProject.id;
    saveTimeoutRef.current = setTimeout(async () => {
      pendingSaveRef.current = null;
      try {
        await updateProjectInDatabase(targetId, updates);
        // Background sync calculated state into SQLite database without blocking UI
        calculateProjectInDatabase(targetId).catch(() => {});
      } catch (err) {
        console.error('Failed to sync project to database:', err);
      }
    }, 400);

    return () => {
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    };
  }, [parameters, branches, cables, nodeConfigs, floorPlans, nodePositions, activeProject?.id]);

  const handleUpdateFromFloorPlan = (updatedProj: Project) => {
    if (updatedProj.branches) setBranches(updatedProj.branches);
    if (updatedProj.cables) setCables(updatedProj.cables);
    if (updatedProj.node_fittings) setNodeConfigs(updatedProj.node_fittings);
    if (updatedProj.floor_plans) setFloorPlans(updatedProj.floor_plans);
    if (updatedProj.node_positions) setNodePositions(updatedProj.node_positions);
  };

  // 3. Calculation Runner - always calculates against live in-memory state to avoid stale DB reads
  const runCalculation = useCallback(async () => {
    const reqId = ++calcReqIdRef.current;
    calcAbortRef.current?.abort();

    if (branches.length === 0 && cables.length === 0) {
      calcAbortRef.current = null;
      setCalculationResult(null);
      setIsCalculating(false);
      return;
    }

    const controller = new AbortController();
    calcAbortRef.current = controller;
    setIsCalculating(true);
    setErrorMessage(null);
    try {
      try {
        const res = await calculateSizingApi(
          {
            parameters,
            branches,
            cables,
            node_fittings: nodeConfigs,
          },
          controller.signal
        );
        if (reqId !== calcReqIdRef.current) return;
        setCalculationResult(res);
      } catch (backendErr: any) {
        if (backendErr?.name === 'AbortError' || reqId !== calcReqIdRef.current) return;
        // Fallback to high-performance client-side graph engine
        const fallbackRes = solveRoutingAndSizingClient(parameters, branches, cables, nodeConfigs);
        if (reqId !== calcReqIdRef.current) return;
        setCalculationResult(fallbackRes);
      }
    } catch (err: any) {
      if (reqId !== calcReqIdRef.current) return;
      setErrorMessage(err.message || 'Error occurred while calculating tray sizing.');
    } finally {
      if (reqId === calcReqIdRef.current) {
        setIsCalculating(false);
      }
    }
  }, [parameters, branches, cables, nodeConfigs]);

  // Auto-recalculate when branches, cables, parameters, or nodeConfigs change
  useEffect(() => {
    if (isMountedRef.current) {
      runCalculation();
    }
  }, [runCalculation]);

  // Node fitting modification handlers
  const handleChangeNodeConfig = (nodeId: string, updated: NodeFittingConfig) => {
    setNodeConfigs(prev => ({
      ...prev,
      [nodeId]: updated,
    }));
  };

  const handleResetNode = (nodeId: string) => {
    setNodeConfigs(prev => {
      const next = { ...prev };
      delete next[nodeId];
      return next;
    });
  };

  const handleResetAllNodes = () => {
    setNodeConfigs({});
  };

  const handleToggleAllReducers = (enabled: boolean) => {
    if (!calculationResult?.nodes) return;
    setNodeConfigs(prev => {
      const next = { ...prev };
      calculationResult.nodes!.forEach(n => {
        const existing = next[n.node_id] || { node_id: n.node_id };
        const updatedReducers: Record<string, NodePortReducer> = {};
        Object.entries(n.reducers).forEach(([bId, r]) => {
          updatedReducers[bId] = { ...r, enabled };
        });
        next[n.node_id] = {
          ...existing,
          reducers: updatedReducers,
          user_override: true,
        };
      });
      return next;
    });
  };

  // Project Management Handlers
  const handleCreateProject = async (name: string, code: string, description: string) => {
    flushPendingSave();
    const newProj = await createProjectInDatabase(name, code, description, DEFAULT_PARAMETERS);
    const loaded = await fetchProjectsFromDatabase();
    setProjects(loaded);
    switchActiveProject(newProj);
    setIsInitialSetup(false);
    setActiveTab('branches');
  };

  const handleLoadDemoProject = async () => {
    flushPendingSave();
    const loaded = await fetchProjectsFromDatabase();
    const demo = loaded.find(p => p.id === 'PRJ_DEMO_01');
    if (demo) {
      setProjects(loaded);
      switchActiveProject(demo);
    } else {
      const demoProj = await createProjectInDatabase(
        'Industrial Refinery - Multi-Level Riser',
        'DEMO-REF-01',
        '3-tier substation transition with 18 branches and 42 mixed power/control/data cables',
        DEFAULT_PARAMETERS
      );
      await updateProjectInDatabase(demoProj.id, {
        branches: JSON.parse(JSON.stringify(SAMPLE_BRANCHES)),
        cables: JSON.parse(JSON.stringify(SAMPLE_CABLES)),
      });
      const reloaded = await fetchProjectFromDatabase(demoProj.id);
      const updatedList = await fetchProjectsFromDatabase();
      setProjects(updatedList);
      if (reloaded) switchActiveProject(reloaded);
    }
    setIsInitialSetup(false);
    setActiveTab('results');
  };

  const handleDeleteProject = async (id: string) => {
    await deleteProjectFromDatabase(id);
    const remaining = await fetchProjectsFromDatabase();
    setProjects(remaining);
    if (remaining.length > 0) {
      switchActiveProject(remaining[0]);
    } else {
      setActiveProject(null);
      setBranches([]);
      setCables([]);
      setCalculationResult(null);
      setIsInitialSetup(true);
      setIsProjectModalOpen(true);
    }
  };

  const handlePopulateCurrentProjectWithDemo = () => {
    setBranches(JSON.parse(JSON.stringify(SAMPLE_BRANCHES)));
    setCables(JSON.parse(JSON.stringify(SAMPLE_CABLES)));
    setActiveTab('results');
  };

  // Cable and Branch modifications
  const handleUpdateCable = (index: number, updated: Cable) => {
    const next = [...cables];
    next[index] = updated;
    setCables(next);
  };

  const handleAddCable = (cable: Cable) => {
    setCables(prev => [...prev, cable]);
    setActiveTab('cables');
  };

  const handleDeleteCable = (index: number) => {
    const next = [...cables];
    next.splice(index, 1);
    setCables(next);
  };

  const handleDeleteMultipleCables = (indices: number[]) => {
    const toDelete = new Set(indices);
    const next = cables.filter((_, idx) => !toDelete.has(idx));
    setCables(next);
  };

  const handleDeleteAllCables = () => {
    setCables([]);
  };

  const handleUpdateBranch = (index: number, updated: Branch) => {
    const next = [...branches];
    next[index] = updated;
    setBranches(next);
  };

  const handleAddBranch = (branch: Branch) => {
    const branchWithMounting: Branch = {
      ...branch,
      mounting_type: branch.mounting_type || parameters.default_mounting_type || 'ceiling_trapeze',
    };
    setBranches(prev => [...prev, branchWithMounting]);
    setActiveTab('branches');
  };

  const handleDeleteBranch = (index: number) => {
    const next = [...branches];
    next.splice(index, 1);
    setBranches(next);
  };

  const handleDeleteMultipleBranches = (indices: number[]) => {
    const toDelete = new Set(indices);
    const next = branches.filter((_, idx) => !toDelete.has(idx));
    setBranches(next);
  };

  const handleDeleteAllBranches = () => {
    setBranches([]);
  };

  const handleDownloadSampleTemplate = async () => {
    try {
      const blob = await downloadSampleTemplateApi();
      triggerBlobDownload(blob, 'AutoTray_Engineering_Template.xlsx');
    } catch {
      const fallbackBlob = createSampleWorkbookBlob();
      triggerBlobDownload(fallbackBlob, 'AutoTray_Engineering_Template.xlsx');
    }
  };

  const handleExportExcel = async () => {
    if (!calculationResult) return;
    setIsExporting(true);
    try {
      const blob = await exportExcelApi(calculationResult);
      triggerBlobDownload(blob, `${activeProject?.code || 'AutoTray'}_Sizing_BOM_Report.xlsx`);
    } catch {
      alert('Backend export endpoint unavailable. Ensure the FastAPI server is running at http://localhost:8000.');
    } finally {
      setIsExporting(false);
    }
  };

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);
  };

  const handleImportComplete = (importedCables: Cable[], importedBranches: Branch[]) => {
    if (importedCables.length > 0) setCables(importedCables);
    if (importedBranches.length > 0) setBranches(importedBranches);

    // If any imported cables lack explicit OD, custom rule, and catalog entry, open MissingSpecOdModal
    const customRules = parameters.custom_od_by_type || {};
    const unconfigured = importedCables.filter(c => isCableMissingOdSpec(c, customRules));

    if (unconfigured.length > 0) {
      setTimeout(() => {
        setMissingSpecTarget(undefined);
        setIsMissingSpecModalOpen(true);
      }, 400);
    }
  };

  const handleSaveMissingSpecRules = (newRules: Record<string, number>, updatedCables: Cable[]) => {
    setParameters(prev => ({
      ...prev,
      custom_od_by_type: newRules,
    }));
    setCables(updatedCables);
  };

  const isProjectEmpty = branches.length === 0 && cables.length === 0;

  return (
    <div className="min-h-screen bg-slate-200/60 text-slate-900 pb-12 flex flex-col">
      {/* Top Header & Sizing Parameters Bar */}
      <HeaderConfig
        parameters={parameters}
        onChangeParameters={setParameters}
        onOpenMappingModal={() => {
          setInitialMappingScope('both');
          setIsMappingModalOpen(true);
        }}
        onOpenSettings={() => setActiveTab('settings')}
        onOpenDefaultsTab={() => setActiveTab('settings')}
        onDownloadSampleTemplate={handleDownloadSampleTemplate}
        onLoadDemoData={handlePopulateCurrentProjectWithDemo}
        onCalculate={() => {
          runCalculation();
          setActiveTab('results');
        }}
        isCalculating={isCalculating}
        projects={projects}
        activeProject={activeProject}
        onSelectProject={async id => {
          flushPendingSave();
          const full = await fetchProjectFromDatabase(id);
          const match = projects.find(p => p.id === id);
          if (full) {
            switchActiveProject(full);
          } else if (match) {
            switchActiveProject(match);
          }
        }}
        onOpenNewProjectModal={() => {
          setIsInitialSetup(false);
          setIsProjectModalOpen(true);
        }}
        onDeleteProject={handleDeleteProject}
      />

      {/* Main Workspace Container */}
      <main className="max-w-7xl w-full mx-auto px-4 mt-6 flex-1">
        {errorMessage && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg flex items-center gap-2 text-xs text-red-800">
            <AlertTriangle className="h-4 w-4 text-red-600 flex-shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Empty State Banner if current project has no data */}
        {activeProject && isProjectEmpty ? (
          <EmptyProjectState
            projectName={activeProject.name}
            projectCode={activeProject.code}
            onOpenUpload={scope => {
              setInitialMappingScope(scope || 'both');
              setIsMappingModalOpen(true);
            }}
            onAddBranchManually={() => {
              handleAddBranch({
                branch_id: 'BR_L1_01',
                node_from: 'MCC_L1',
                node_to: 'JUNC_01',
                level: 'Level 1',
                branch_type: 'horizontal',
                length_m: 10.0,
                tray_height_mm: parameters.default_tray_height_mm,
                mounting_type: parameters.default_mounting_type || 'ceiling_trapeze',
              });
              setActiveTab('branches');
            }}
            onAddCableManually={() => {
              handleAddCable({
                cable_tag: 'C_PWR_01',
                source_node: 'MCC_L1',
                dest_node: 'JUNC_01',
                cable_type: 'power',
                od_mm: parameters.default_power_od_mm,
                count: 1,
              });
              setActiveTab('cables');
            }}
            onLoadDemoData={handlePopulateCurrentProjectWithDemo}
          />
        ) : (
          /* Executive KPI Cards */
          <KpiCards
            summary={calculationResult?.summary || null}
            diagnostics={calculationResult?.diagnostics || null}
          />
        )}

        {/* Tabs Workspace - Reordered to Natural Project & Data Filling Flow */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4 mt-6">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2 overflow-x-auto gap-2">
            <TabsList className="bg-white border border-slate-200 shadow-sm p-1 flex-wrap h-auto">
              {/* STEP 1: Cables Schedule */}
              <TabsTrigger
                value="cables"
                className="text-xs gap-1.5 font-semibold data-[state=active]:bg-blue-50 data-[state=active]:text-blue-700"
              >
                <CableIcon className="h-3.5 w-3.5 text-blue-600" />
                1. Cables Schedule ({cables.length})
              </TabsTrigger>

              {/* STEP 2: Floor Plan & Tracing */}
              <TabsTrigger
                value="floor_plan"
                className="text-xs gap-1.5 font-semibold data-[state=active]:bg-emerald-50 data-[state=active]:text-emerald-700"
              >
                <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                2. Floor Plan &amp; Tracing
              </TabsTrigger>

              {/* STEP 3: Branches & Risers */}
              <TabsTrigger
                value="branches"
                className="text-xs gap-1.5 font-semibold data-[state=active]:bg-indigo-50 data-[state=active]:text-indigo-700"
              >
                <Layers className="h-3.5 w-3.5 text-indigo-600" />
                3. Branches &amp; Risers ({branches.length})
              </TabsTrigger>

              {/* STEP 4: Nodes & Fittings */}
              <TabsTrigger
                value="nodes"
                className="text-xs gap-1.5 font-semibold data-[state=active]:bg-purple-50 data-[state=active]:text-purple-700"
              >
                <GitBranch className="h-3.5 w-3.5 text-purple-600" />
                4. Nodes &amp; Fittings ({calculationResult?.nodes?.length || 0})
              </TabsTrigger>

              {/* STEP 5: Multi-Level Plant Topology */}
              <TabsTrigger
                value="graph"
                className="text-xs gap-1.5 font-semibold data-[state=active]:bg-indigo-50 data-[state=active]:text-indigo-700"
              >
                <Network className="h-3.5 w-3.5 text-indigo-600" />
                5. Multi-Level Plant Topology
              </TabsTrigger>

              {/* STEP 6: Sizing Results Dashboard */}
              <TabsTrigger
                value="results"
                className="text-xs gap-1.5 font-semibold data-[state=active]:bg-emerald-50 data-[state=active]:text-emerald-700"
              >
                <LayoutDashboard className="h-3.5 w-3.5 text-emerald-600" />
                6. Sizing Results Dashboard
              </TabsTrigger>

              {/* STEP 7: Bill of Materials (BOM) */}
              <TabsTrigger
                value="bom"
                className="text-xs gap-1.5 font-semibold data-[state=active]:bg-amber-50 data-[state=active]:text-amber-800"
              >
                <Package className="h-3.5 w-3.5 text-amber-600" />
                7. Bill of Materials (BOM)
              </TabsTrigger>
            </TabsList>
          </div>

          {/* TAB 1: Cables Schedule Table */}
          <TabsContent value="cables">
            <CablesTable
              cables={cables}
              branches={branches}
              routingResults={calculationResult?.cables || []}
              onUpdateCable={handleUpdateCable}
              onAddCable={handleAddCable}
              onDeleteCable={handleDeleteCable}
              onDeleteMultipleCables={handleDeleteMultipleCables}
              onDeleteAllCables={handleDeleteAllCables}
              parameters={parameters}
              onOpenMissingSpecModal={spec => {
                setMissingSpecTarget(spec);
                setIsMissingSpecModalOpen(true);
              }}
            />
          </TabsContent>

          {/* TAB 2: Floor Plan & Visual Tracing */}
          <TabsContent value="floor_plan">
            {activeProject ? (
              <FloorPlanViewer
                key={activeProject.id}
                project={{
                  id: activeProject.id,
                  name: activeProject.name,
                  code: activeProject.code,
                  parameters,
                  branches,
                  cables,
                  node_fittings: nodeConfigs,
                  floor_plans: floorPlans,
                  node_positions: nodePositions,
                }}
                onUpdateProject={handleUpdateFromFloorPlan}
                activeLevel={activePlanLevel}
                onActiveLevelChange={setActivePlanLevel}
              />
            ) : (
              <div className="h-[650px] w-full bg-slate-900 rounded-lg flex items-center justify-center text-slate-400">
                Loading Floor Plan Viewer...
              </div>
            )}
          </TabsContent>

          {/* TAB 3: Branches & Risers Table */}
          <TabsContent value="branches">
            <BranchesTable
              branches={branches}
              cables={cables}
              defaultTrayHeight={parameters.default_tray_height_mm}
              defaultMountingType={parameters.default_mounting_type || 'ceiling_trapeze'}
              defaultConduitType={parameters.default_conduit_type || 'EMT'}
              onUpdateBranch={handleUpdateBranch}
              onAddBranch={handleAddBranch}
              onDeleteBranch={handleDeleteBranch}
              onDeleteMultipleBranches={handleDeleteMultipleBranches}
              onDeleteAllBranches={handleDeleteAllBranches}
            />
          </TabsContent>



          {/* TAB 3: Nodes & Fittings Table */}
          <TabsContent value="nodes">
            <NodesFittingsTab
              nodes={calculationResult?.nodes || []}
              nodeConfigs={nodeConfigs}
              onChangeNodeConfig={handleChangeNodeConfig}
              onResetNode={handleResetNode}
              onResetAllNodes={handleResetAllNodes}
              onToggleAllReducers={handleToggleAllReducers}
            />
          </TabsContent>

          {/* TAB 4: Network Topology Graph */}
          <TabsContent value="graph">
            <NetworkGraphView
              branches={branches}
              results={calculationResult?.branches || []}
              cables={cables}
            />
          </TabsContent>

          {/* TAB 5: Sizing Results Dashboard */}
          <TabsContent value="results">
            <ResultsTable
              data={calculationResult?.branches || []}
              onExportExcel={handleExportExcel}
              isExporting={isExporting}
              structuralSafetyMarginPct={parameters.structural_safety_margin_pct ?? 15}
            />
          </TabsContent>

          {/* TAB 6: Bill of Materials (BOM) */}
          <TabsContent value="bom">
            <BomTab
              bom={calculationResult?.bom}
              parameters={parameters}
              onExportExcel={handleExportExcel}
              isExporting={isExporting}
            />
          </TabsContent>

          {/* SETTINGS TAB: Sizing Parameters, Project Tools & Handbook Catalog */}
          <TabsContent value="settings">
            <DefaultsSettingsTab
              parameters={parameters}
              onChangeParameters={setParameters}
              onApplyAndRecalculate={runCalculation}
              onLoadDemoData={handlePopulateCurrentProjectWithDemo}
              onDownloadSampleTemplate={handleDownloadSampleTemplate}
              cables={cables}
              onUpdateCables={setCables}
            />
          </TabsContent>
        </Tabs>
      </main>

      {/* Dynamic Column Mapping Modal */}
      <MappingModal
        isOpen={isMappingModalOpen}
        onClose={() => setIsMappingModalOpen(false)}
        onImportComplete={handleImportComplete}
        defaultTrayHeight={parameters.default_tray_height_mm}
        parameters={parameters}
        initialScope={initialMappingScope}
      />

      {/* Create / Select Project Modal */}
      <ProjectModal
        isOpen={isProjectModalOpen}
        onClose={() => setIsProjectModalOpen(false)}
        onCreateProject={handleCreateProject}
        onLoadDemoProject={handleLoadDemoProject}
        isInitialSetup={isInitialSetup}
      />

      {/* Modal for entering missing cable spec ODs */}
      <MissingSpecOdModal
        isOpen={isMissingSpecModalOpen}
        onClose={() => {
          setIsMissingSpecModalOpen(false);
          setMissingSpecTarget(undefined);
        }}
        cables={cables}
        parameters={parameters}
        onSave={handleSaveMissingSpecRules}
        initialSpec={missingSpecTarget}
      />
    </div>
  );
}
