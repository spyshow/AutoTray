'use client';

import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  CalculatedNodeFitting,
  NodeFittingConfig,
  FittingType,
  ReducerType,
  NodePortReducer,
} from '@/lib/types';
import { FITTING_TYPE_NAMES, REDUCER_TYPE_NAMES, is45DegFitting, computeFittingMultiplierForType } from '@/lib/fittings-engine';
import {
  FittingIllustration,
  ReducerIllustration,
  FittingDetailModal,
  FittingGuideModal,
  FittingSelectDropdown,
  ReducerSelectDropdown,
  FITTING_CATALOG_REGISTRY,
} from '@/components/fitting-illustrations';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
  Search,
  RotateCcw,
  GitBranch,
  Layers,
  ArrowRightLeft,
  CheckCircle2,
  Sliders,
  Filter,
  Info,
  Maximize2,
  Minimize2,
  SlidersHorizontal,
  BookOpen,
  Eye,
  ShieldCheck,
} from 'lucide-react';

interface NodesFittingsTabProps {
  nodes: CalculatedNodeFitting[];
  nodeConfigs: Record<string, NodeFittingConfig>;
  onChangeNodeConfig: (nodeId: string, updated: NodeFittingConfig) => void;
  onResetNode: (nodeId: string) => void;
  onResetAllNodes: () => void;
  onToggleAllReducers: (enabled: boolean) => void;
}

export function NodesFittingsTab({
  nodes,
  nodeConfigs,
  onChangeNodeConfig,
  onResetNode,
  onResetAllNodes,
  onToggleAllReducers,
}: NodesFittingsTabProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedTypeFilter, setSelectedTypeFilter] = useState<string>('all');
  const [reducerFilter, setReducerFilter] = useState<'all' | 'has_reducers' | 'equal'>('all');
  const [inspectNode, setInspectNode] = useState<CalculatedNodeFitting | null>(null);
  const [isGuideOpen, setIsGuideOpen] = useState(false);

  // Measure sticky header and toolbar offsets dynamically
  const [headerOffset, setHeaderOffset] = useState(57);
  const [toolbarHeight, setToolbarHeight] = useState(56);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [isDesktop, setIsDesktop] = useState(true);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const media = window.matchMedia('(min-width: 1100px)');
    const update = () => setIsDesktop(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const headerEl = document.getElementById('app-header');
    if (!headerEl) return;
    const updateOffset = () => {
      setHeaderOffset(headerEl.offsetHeight);
    };
    updateOffset();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateOffset);
      ro.observe(headerEl);
      return () => ro.disconnect();
    }
  }, []);

  useEffect(() => {
    if (!toolbarRef.current) return;
    const updateToolbar = () => {
      if (toolbarRef.current) {
        setToolbarHeight(toolbarRef.current.offsetHeight);
      }
    };
    updateToolbar();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateToolbar);
      ro.observe(toolbarRef.current);
      return () => ro.disconnect();
    }
  }, []);

  // Summary KPIs
  const totalNodesCount = nodes.length;
  const fittingsCount = useMemo(() => {
    return nodes.filter(n => {
      const effType = nodeConfigs[n.node_id]?.fitting_type || n.selected_fitting_type;
      return effType !== 'none' && effType !== 'end_cap' && effType !== 'closed_bend';
    }).length;
  }, [nodes, nodeConfigs]);

  const reducersCount = useMemo(() => {
    return nodes.reduce((sum, n) => {
      const cfgReducers = nodeConfigs[n.node_id]?.reducers;
      const active = Object.values(n.reducers).filter(r => {
        return cfgReducers?.[r.branch_id]?.enabled !== undefined
          ? cfgReducers[r.branch_id].enabled
          : r.enabled;
      }).length;
      return sum + active;
    }, 0);
  }, [nodes, nodeConfigs]);

  const endCapsCount = useMemo(() => {
    return nodes.filter(n => {
      const effType = nodeConfigs[n.node_id]?.fitting_type || n.selected_fitting_type;
      return effType === 'end_cap' || effType === 'closed_bend';
    }).length;
  }, [nodes, nodeConfigs]);

  // Filtered nodes
  const filteredNodes = useMemo(() => {
    return nodes.filter(n => {
      const effType = nodeConfigs[n.node_id]?.fitting_type || n.selected_fitting_type;
      // Search filter
      const term = searchTerm.toLowerCase().trim();
      const matchesSearch =
        !term ||
        n.node_id.toLowerCase().includes(term) ||
        n.level.toLowerCase().includes(term) ||
        n.connected_branches.some(b => b.branch_id.toLowerCase().includes(term));

      if (!matchesSearch) return false;

      // Type filter
      if (selectedTypeFilter !== 'all') {
        if (effType !== selectedTypeFilter) return false;
      }

      // Reducer filter
      const cfgReducers = nodeConfigs[n.node_id]?.reducers;
      const hasActiveReducers = Object.values(n.reducers).some(r => {
        return cfgReducers?.[r.branch_id]?.enabled !== undefined
          ? cfgReducers[r.branch_id].enabled
          : r.enabled;
      });
      if (reducerFilter === 'has_reducers' && !hasActiveReducers) return false;
      if (reducerFilter === 'equal' && Object.keys(n.reducers).length > 0) return false;

      return true;
    });
  }, [nodes, searchTerm, selectedTypeFilter, reducerFilter, nodeConfigs]);

  const handleFittingTypeChange = (node: CalculatedNodeFitting, newType: FittingType) => {
    const existing = nodeConfigs[node.node_id] || { node_id: node.node_id };
    onChangeNodeConfig(node.node_id, {
      ...existing,
      fitting_type: newType,
      quantity_multiplier: computeFittingMultiplierForType(newType, node.tiers ?? 1),
      user_override: newType !== node.detected_fitting_type,
    });
  };

  const handleCoverToggle = (node: CalculatedNodeFitting, includeCover: boolean) => {
    const existing = nodeConfigs[node.node_id] || { node_id: node.node_id };
    onChangeNodeConfig(node.node_id, {
      ...existing,
      include_cover: includeCover,
      user_override: true,
    });
  };

  const handleReducerToggle = (node: CalculatedNodeFitting, branchId: string, enabled: boolean) => {
    const existing = nodeConfigs[node.node_id] || { node_id: node.node_id };
    const currentReducers = existing.reducers ? { ...existing.reducers } : { ...node.reducers };
    const current = currentReducers[branchId] || node.reducers[branchId];

    if (current) {
      currentReducers[branchId] = {
        ...current,
        enabled,
      };
      onChangeNodeConfig(node.node_id, {
        ...existing,
        reducers: currentReducers,
        user_override: true,
      });
    }
  };

  const handleReducerGeometryChange = (node: CalculatedNodeFitting, branchId: string, geometry: ReducerType) => {
    const existing = nodeConfigs[node.node_id] || { node_id: node.node_id };
    const currentReducers = existing.reducers ? { ...existing.reducers } : { ...node.reducers };
    const current = currentReducers[branchId] || node.reducers[branchId];

    if (current) {
      currentReducers[branchId] = {
        ...current,
        reducer_type: geometry,
      };
      onChangeNodeConfig(node.node_id, {
        ...existing,
        reducers: currentReducers,
        user_override: true,
      });
    }
  };

  if (totalNodesCount === 0) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-12 text-center shadow-sm">
        <div className="w-12 h-12 bg-indigo-50 rounded-xl text-indigo-600 flex items-center justify-center mx-auto mb-3">
          <GitBranch className="w-6 h-6" />
        </div>
        <h3 className="text-base font-bold text-slate-800 mb-1">No Network Nodes Discovered</h3>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          Add cable tray branches and run calculation. All intersection and junction nodes will be automatically extracted, sized, and fitted with standard tees, elbows, and reducers.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 bg-slate-900 text-white rounded-xl p-4 shadow-sm">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <GitBranch className="w-5 h-5 text-indigo-400" />
            <h2 className="text-base font-bold">Network Nodes, Fittings &amp; In-Line Reducers</h2>
            <Badge variant="outline" className="bg-indigo-950/80 text-indigo-300 border-indigo-800 text-[10px]">
              APV Industrial Catalog
            </Badge>
          </div>
          <p className="text-xs text-slate-400">
            Fittings automatically adapt nominal dimensions to the widest branch connected to each node. Any narrower branch receives an in-line reducer.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsGuideOpen(true)}
            className="bg-indigo-600 border-indigo-500 text-white hover:bg-indigo-700 text-xs gap-1.5 h-8 font-semibold shadow-sm"
          >
            <BookOpen className="w-3.5 h-3.5" />
            APV Fittings Guide
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={onResetAllNodes}
            className="bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700 hover:text-white text-xs gap-1.5 h-8"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset All
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onToggleAllReducers(true)}
            className="bg-indigo-900/60 border-indigo-700 text-indigo-200 hover:bg-indigo-800 hover:text-white text-xs gap-1.5 h-8"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            Enable All Reducers
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card className="bg-white border-slate-200 shadow-sm">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Total Nodes</p>
              <div className="text-2xl font-black text-slate-900 mt-1">{totalNodesCount}</div>
            </div>
            <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <GitBranch className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-white border-slate-200 shadow-sm">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Tray Fittings</p>
              <div className="text-2xl font-black text-indigo-600 mt-1">{fittingsCount}</div>
            </div>
            <div className="w-10 h-10 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Layers className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-white border-slate-200 shadow-sm">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Active Reducers</p>
              <div className="text-2xl font-black text-amber-600 mt-1">{reducersCount}</div>
            </div>
            <div className="w-10 h-10 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <ArrowRightLeft className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="bg-white border-slate-200 shadow-sm">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Terminal End Caps</p>
              <div className="text-2xl font-black text-slate-700 mt-1">{endCapsCount}</div>
            </div>
            <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center">
              <SlidersHorizontal className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Search & Filter Toolbar + Nodes & Fittings Table Card */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm">
        {/* Sticky Toolbar */}
        <div
          ref={toolbarRef}
          style={{ top: `${headerOffset}px` }}
          className="sticky z-20 bg-white/95 backdrop-blur-sm rounded-t-xl border-b border-slate-200 p-3 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-3 transition-[top] duration-75"
        >
          <div className="relative flex-1 w-full sm:max-w-xs">
            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <Input
              placeholder="Search node ID, level, or branch..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="pl-8 text-xs h-8 border-slate-200"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {/* Fitting Type Filter */}
            <div className="flex items-center gap-1.5 text-xs text-slate-600">
              <Filter className="w-3.5 h-3.5 text-slate-400" />
              <span className="text-[11px]">Type:</span>
              <select
                value={selectedTypeFilter}
                onChange={e => setSelectedTypeFilter(e.target.value)}
                className="h-8 text-xs px-2 border border-slate-200 rounded-md bg-white text-slate-700 focus:outline-none"
              >
                <option value="all">All Fitting Types</option>
                <option value="horizontal_tee">Equal Tee</option>
                <option value="horizontal_half_tee">Half Equal Tee</option>
                <option value="horizontal_cross">Crosspiece (4-Way)</option>
                <option value="horizontal_elbow_90">90° Flat Bend</option>
                <option value="horizontal_elbow_45">45° Flat Bend</option>
                <option value="vertical_inside_riser">90° Inside Riser</option>
                <option value="vertical_outside_riser">90° Outside Riser</option>
                <option value="vertical_inside_riser_45">45° Inside Riser</option>
                <option value="vertical_outside_riser_45">45° Outside Riser</option>
                <option value="vertical_downward_tee">Vertical Downward Tee</option>
                <option value="vertical_upward_tee">Vertical Upward Tee</option>
                <option value="skewed_downward_bend">Right Skewed Bend</option>
                <option value="electrical_board_outlet">Electrical Board Outlet</option>
                <option value="straight_coupler">Straight Coupler</option>
                <option value="closed_bend">Closed Bend</option>
                <option value="end_cap">End Cap</option>
                <option value="none">Pass-Through</option>
              </select>
            </div>

            {/* Reducer Status Filter */}
            <select
              value={reducerFilter}
              onChange={e => setReducerFilter(e.target.value as any)}
              className="h-8 text-xs px-2 border border-slate-200 rounded-md bg-white text-slate-700 focus:outline-none"
            >
              <option value="all">All Reducer States</option>
              <option value="has_reducers">Has Active Reducers</option>
              <option value="equal">Equal Widths (No Reducers)</option>
            </select>

            <span className="text-xs text-slate-500 ml-2">
              Showing <strong className="text-slate-900">{filteredNodes.length}</strong> of {totalNodesCount} nodes
            </span>
          </div>
        </div>

        {/* Nodes & Fittings Table */}
        <div className={isDesktop ? "overflow-visible w-full" : "overflow-x-auto w-full rounded-b-xl"}>
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-100 hover:bg-slate-100 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase tracking-wider whitespace-nowrap">
                <th
                  style={isDesktop ? { top: `${headerOffset + toolbarHeight}px` } : undefined}
                  className={cn("bg-slate-100 border-b border-slate-200 py-2.5 px-3 w-32", isDesktop && "sticky z-10 shadow-xs")}
                >
                  Node ID &amp; Level
                </th>
                <th
                  style={isDesktop ? { top: `${headerOffset + toolbarHeight}px` } : undefined}
                  className={cn("bg-slate-100 border-b border-slate-200 py-2.5 px-3 w-44", isDesktop && "sticky z-10 shadow-xs")}
                >
                  Connected Branches &amp; Sized Widths
                </th>
                <th
                  style={isDesktop ? { top: `${headerOffset + toolbarHeight}px` } : undefined}
                  className={cn("bg-slate-100 border-b border-slate-200 py-2.5 px-3 w-56", isDesktop && "sticky z-10 shadow-xs")}
                >
                  Fitting Type (APV Catalog)
                </th>
                <th
                  style={isDesktop ? { top: `${headerOffset + toolbarHeight}px` } : undefined}
                  className={cn("bg-slate-100 border-b border-slate-200 py-2.5 px-3 w-24", isDesktop && "sticky z-10 shadow-xs")}
                >
                  Nominal Size
                </th>
                <th
                  style={isDesktop ? { top: `${headerOffset + toolbarHeight}px` } : undefined}
                  className={cn("bg-slate-100 border-b border-slate-200 py-2.5 px-3", isDesktop && "sticky z-10 shadow-xs")}
                >
                  Port Reducers (In-Line Reductions)
                </th>
                <th
                  style={isDesktop ? { top: `${headerOffset + toolbarHeight}px` } : undefined}
                  className={cn("bg-slate-100 border-b border-slate-200 py-2.5 px-3 text-right w-16", isDesktop && "sticky z-10 shadow-xs")}
                >
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredNodes.map((node, idx) => {
                const nodeConfig = nodeConfigs[node.node_id];
                const effectiveFittingType = nodeConfig?.fitting_type || node.selected_fitting_type;
                const isOverridden = Boolean(
                  nodeConfig?.user_override !== undefined ? nodeConfig.user_override : node.user_override
                );
                const reducerList = Object.values(node.reducers);
                const hasReducers = reducerList.length > 0;
                const catalogMeta = FITTING_CATALOG_REGISTRY[effectiveFittingType];
                const hasCoverInCatalog = catalogMeta?.hasCover;
                const is45 = is45DegFitting(effectiveFittingType);
                const qtyMultiplier =
                  nodeConfig?.quantity_multiplier !== undefined
                    ? nodeConfig.quantity_multiplier
                    : (node.quantity_multiplier || (is45 ? 2 : 1));

                return (
                  <tr key={node.node_id} className={idx % 2 === 1 ? 'bg-slate-50/70 hover:bg-slate-100/70 transition-colors' : 'bg-white hover:bg-slate-50/70 transition-colors'}>
                    {/* Node ID & Level */}
                    <td className="py-2.5 px-3 align-top">
                      <div className="font-mono font-bold text-slate-900 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-indigo-500" />
                        {node.node_id}
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5">
                        Level: <span className="font-semibold text-slate-700">{node.level}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        {node.connected_branches.length} branch{node.connected_branches.length === 1 ? '' : 'es'} connected
                      </div>
                    </td>

                    {/* Connected Branches with Sized Widths */}
                    <td className="py-2.5 px-3 align-top">
                      <div className="flex flex-wrap gap-1.5">
                        {node.connected_branches.map((b, bIdx) => {
                          const isMax = b.width_mm === node.width_mm;
                          return (
                            <div
                              key={`${b.branch_id}-${b.node_from}-${b.node_to}-${bIdx}`}
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] ${
                                isMax
                                  ? 'bg-blue-50/80 border-blue-200 text-blue-900 font-medium'
                                  : 'bg-amber-50/80 border-amber-200 text-amber-900'
                              }`}
                            >
                              <span className="font-mono text-[10px]">{b.branch_id}</span>
                              <span
                                className={`text-[10px] px-1 py-0.2 rounded font-bold ${
                                  isMax ? 'bg-blue-200/70 text-blue-800' : 'bg-amber-200/70 text-amber-800'
                                }`}
                              >
                                {(b.tiers ?? 1) > 1 ? `${b.tiers}× ${b.width_mm} mm` : `${b.width_mm} mm`}
                              </span>
                              <span className="text-[9px] text-slate-400 capitalize">
                                {b.branch_type === 'vertical' ? 'vert' : 'horiz'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </td>

                    {/* Fitting Type with Visual Picture Thumbnail */}
                    <td className="py-2.5 px-3 align-top">
                      <div className="flex items-start gap-2">
                        {/* Picture Thumbnail Card */}
                        <div
                          onClick={() => setInspectNode(node)}
                          className="w-9 h-9 flex-shrink-0 rounded-lg bg-gradient-to-b from-slate-50 to-slate-100 border border-slate-200 hover:border-indigo-400 hover:shadow-md cursor-pointer transition-all flex items-center justify-center p-0.5 group relative shadow-2xs"
                          title="Click to inspect 3D engineering diagram"
                        >
                          <FittingIllustration type={effectiveFittingType} size={28} />
                          <div className="absolute inset-0 bg-indigo-600/10 rounded-lg opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                            <Eye className="w-3 h-3 text-indigo-700" />
                          </div>
                        </div>

                        {/* Dropdown & Metadata */}
                        <div className="space-y-1 flex-1 min-w-0">
                          <FittingSelectDropdown
                            value={effectiveFittingType}
                            onChange={newType => handleFittingTypeChange(node, newType)}
                            className="w-full h-8 text-xs"
                          />

                          <div className="flex flex-wrap items-center gap-1">
                            {isOverridden ? (
                              <Badge variant="outline" className="text-[9px] px-1 py-0 bg-amber-50 text-amber-700 border-amber-300">
                                Manual Override
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-[9px] px-1 py-0 bg-slate-100 text-slate-600 border-slate-200">
                                Auto-Detected
                              </Badge>
                            )}

                            {/* Multi-Tier Multiplier Indicator */}
                            {(node.tiers ?? 1) > 1 && (
                              <Badge variant="outline" className="text-[9px] px-1 py-0 bg-indigo-100 text-indigo-800 border-indigo-300 font-bold">
                                {node.tiers}&times; Tiers ({qtyMultiplier} pcs)
                              </Badge>
                            )}

                            {/* 45 Degree Pair Multiplier Indicator */}
                            {is45 && (
                              <Badge variant="outline" className="text-[9px] px-1 py-0 bg-amber-100 text-amber-800 border-amber-300 font-bold">
                                2× Pair ({qtyMultiplier} pcs)
                              </Badge>
                            )}

                            {/* Cover Checkbox if fitting has cover in catalog */}
                            {hasCoverInCatalog && (
                              <label className="inline-flex items-center gap-1 text-[10px] text-slate-600 cursor-pointer select-none bg-slate-50 px-1 py-0.5 rounded border border-slate-200 hover:bg-slate-100">
                                <input
                                  type="checkbox"
                                  checked={nodeConfig?.include_cover !== undefined ? nodeConfig.include_cover : (node.include_cover || false)}
                                  onChange={e => handleCoverToggle(node, e.target.checked)}
                                  className="w-3 h-3 text-indigo-600 rounded border-slate-300 cursor-pointer"
                                />
                                <span>Cover</span>
                              </label>
                            )}

                            <button
                              onClick={() => setInspectNode(node)}
                              className="text-[10px] text-indigo-600 hover:text-indigo-800 flex items-center gap-0.5 ml-auto"
                              title="Inspect fitting illustration & specification"
                            >
                              <Eye className="w-2.5 h-2.5" />
                              <span>Inspect</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Nominal Fitting Size */}
                    <td className="py-2.5 px-3 align-top">
                      {effectiveFittingType !== 'none' ? (
                        <div>
                          <div className="font-mono font-bold text-slate-900 text-xs">
                            {node.width_mm} &times; {node.height_mm} mm
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            Max: <strong>{node.width_mm} mm</strong>
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400 italic text-xs">&mdash;</span>
                      )}
                    </td>

                    {/* Port Reducers with Visual Thumbnail */}
                    <td className="py-2.5 px-3 align-top">
                      {effectiveFittingType === 'none' ? (
                        <span className="text-slate-400 italic text-[11px]">No fitting installed</span>
                      ) : !hasReducers ? (
                        <div className="inline-flex items-center gap-1 text-[11px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          Equal Width Ports (No Reducers)
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {reducerList.map((reducer, rIdx) => {
                            const redCfg = nodeConfig?.reducers?.[reducer.branch_id];
                            const isRedEnabled = redCfg?.enabled !== undefined ? redCfg.enabled : reducer.enabled;
                            const redType = redCfg?.reducer_type || reducer.reducer_type;

                            return (
                              <div
                                key={`${reducer.branch_id}-${rIdx}`}
                                className={`flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 p-1 rounded border text-[11px] ${
                                  isRedEnabled
                                    ? 'bg-amber-50/60 border-amber-200/80 text-amber-900'
                                    : 'bg-slate-50 border-slate-200 text-slate-400 line-through'
                                }`}
                              >
                                <div className="flex items-center gap-1.5">
                                  <label className="flex items-center gap-1 cursor-pointer select-none">
                                    <input
                                      type="checkbox"
                                      checked={isRedEnabled}
                                      onChange={e => handleReducerToggle(node, reducer.branch_id, e.target.checked)}
                                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 h-3.5 w-3.5 cursor-pointer"
                                    />
                                    <span className="font-mono font-semibold text-[10px]">{reducer.branch_id}:</span>
                                  </label>

                                  {/* Reducer Visual Thumbnail Picture */}
                                  <div
                                    className="w-6 h-6 flex-shrink-0 bg-white rounded border border-amber-200 flex items-center justify-center p-0.5 shadow-2xs"
                                    title={`${redType} diagram`}
                                  >
                                    <ReducerIllustration type={redType} size={20} />
                                  </div>

                                  <span className="font-bold text-[10px]">
                                    {reducer.from_width_mm} &rarr; {reducer.to_width_mm} mm
                                  </span>
                                </div>

                                <div className="flex items-center gap-1">
                                  <ReducerSelectDropdown
                                    disabled={!isRedEnabled}
                                    value={redType}
                                    onChange={newGeom =>
                                      handleReducerGeometryChange(node, reducer.branch_id, newGeom)
                                    }
                                    className="w-36 text-[10px]"
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </td>

                    {/* Actions */}
                    <td className="py-2.5 px-3 align-top text-right">
                      {isOverridden && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onResetNode(node.node_id)}
                          className="h-7 px-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 text-[10px] gap-1"
                          title="Reset to auto-detected default"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Reset
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Fitting Detail Inspection Modal */}
      {inspectNode && (
        <FittingDetailModal
          type={nodeConfigs[inspectNode.node_id]?.fitting_type || inspectNode.selected_fitting_type}
          nodeId={inspectNode.node_id}
          nominalSize={`${inspectNode.width_mm} × ${inspectNode.height_mm} mm`}
          open={Boolean(inspectNode)}
          onOpenChange={open => !open && setInspectNode(null)}
          includeCover={nodeConfigs[inspectNode.node_id]?.include_cover !== undefined ? nodeConfigs[inspectNode.node_id]!.include_cover! : (inspectNode.include_cover || false)}
          onToggleCover={include => handleCoverToggle(inspectNode, include)}
        />
      )}

      {/* APV Fitting Guide Reference Modal */}
      <FittingGuideModal
        open={isGuideOpen}
        onOpenChange={setIsGuideOpen}
      />
    </div>
  );
}
