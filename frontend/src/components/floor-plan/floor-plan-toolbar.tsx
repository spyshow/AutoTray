'use client';

import React from 'react';
import { Button } from '@/components/ui/button';
import {
  MousePointer,
  Ruler,
  MapPin,
  GitBranch,
  Upload,
  FileText,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Layers,
  PanelRight,
  AlertCircle,
  CheckCircle2,
  RotateCw,
  Crosshair,
  ArrowUpDown,
} from 'lucide-react';
import { LevelPlanMetadata } from '@/lib/types';

export type FloorPlanTool = 'select' | 'calibrate' | 'set_origin' | 'add_node' | 'trace_branch';

interface FloorPlanToolbarProps {
  activeLevel: string;
  allLevels: string[];
  onSelectLevel: (level: string) => void;
  onAddLevel: () => void;
  onOpenManageLevels: () => void;
  planMetadata: LevelPlanMetadata | undefined;
  activeTool: FloorPlanTool;
  onSelectTool: (tool: FloorPlanTool) => void;
  onUploadClick: () => void;
  onOpenSheetPicker: () => void;
  isPdf: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomFit: () => void;
  zoomLevel: number;
  rotation: number;
  onRotate: () => void;
  onOpenCalibrateModal: () => void;
  drawerOpen: boolean;
  onToggleDrawer: () => void;
}

export function FloorPlanToolbar({
  activeLevel,
  allLevels,
  onSelectLevel,
  onAddLevel,
  onOpenManageLevels,
  planMetadata,
  activeTool,
  onSelectTool,
  onUploadClick,
  onOpenSheetPicker,
  isPdf,
  onZoomIn,
  onZoomOut,
  onZoomFit,
  zoomLevel,
  rotation,
  onRotate,
  onOpenCalibrateModal,
  drawerOpen,
  onToggleDrawer,
}: FloorPlanToolbarProps) {
  const isCalibrated = Boolean(planMetadata?.pixelsPerMeter && planMetadata.pixelsPerMeter > 0);
  const hasOrigin = Boolean(planMetadata?.referenceOrigin);

  return (
    <div className="bg-white border-b border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
      {/* Left section: Elevation Level switcher & file actions */}
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg p-1">
          <Layers className="w-4 h-4 text-slate-500 ml-1.5" />
          <select
            value={activeLevel}
            onChange={(e) => {
              if (e.target.value === '__add_new__') {
                onAddLevel();
              } else if (e.target.value === '__manage_levels__') {
                onOpenManageLevels();
              } else {
                onSelectLevel(e.target.value);
              }
            }}
            className="text-xs font-semibold text-slate-800 bg-transparent py-1 px-2 focus:outline-none cursor-pointer"
          >
            {allLevels.map((lvl) => (
              <option key={lvl} value={lvl}>
                {lvl}
              </option>
            ))}
            <option value="__manage_levels__">⚙ Rename / Reorder Levels...</option>
            <option value="__add_new__">+ Add New Level...</option>
          </select>
          <button
            type="button"
            onClick={onOpenManageLevels}
            className="p-1 rounded hover:bg-slate-200/70 text-slate-500 hover:text-slate-800 transition-colors cursor-pointer"
            title="Rename or reorder levels"
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
          </button>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={onUploadClick}
          className="text-xs h-8 flex items-center gap-1.5 text-slate-700 hover:text-slate-900 border-slate-200 hover:border-slate-300"
        >
          <Upload className="w-3.5 h-3.5 text-blue-600" />
          {planMetadata?.fileName ? 'Change Plan' : 'Upload Floor Plan'}
        </Button>

        {isPdf && (
          <Button
            variant="outline"
            size="sm"
            onClick={onOpenSheetPicker}
            className="text-xs h-8 flex items-center gap-1.5 text-slate-700 hover:text-slate-900 border-slate-200"
            title="Select sheet page for this elevation level"
          >
            <FileText className="w-3.5 h-3.5 text-indigo-600" />
            Page {planMetadata?.pageNumber || 1}
          </Button>
        )}
      </div>

      {/* Middle section: Drawing & Tracing Tool Selector */}
      <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200">
        <button
          type="button"
          onClick={() => onSelectTool('select')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
            activeTool === 'select'
              ? 'bg-white shadow text-slate-900 font-semibold'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
          }`}
          title="Select & Pan Tool (V)"
        >
          <MousePointer className="w-3.5 h-3.5" />
          <span>Select (V)</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTool('calibrate')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
            activeTool === 'calibrate'
              ? 'bg-white shadow text-indigo-700 font-semibold'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
          }`}
          title="Calibrate Scale (C)"
        >
          <Ruler className="w-3.5 h-3.5 text-indigo-600" />
          <span>Calibrate (C)</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTool('set_origin')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
            activeTool === 'set_origin'
              ? 'bg-white shadow text-amber-700 font-semibold'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
          }`}
          title={
            hasOrigin
              ? `Reference Origin set at (${planMetadata!.referenceOrigin!.x}, ${planMetadata!.referenceOrigin!.y} px) — Click to reposition (O)`
              : 'Set Reference Origin (e.g. Grid A-1) to align risers across levels (O)'
          }
        >
          <Crosshair className="w-3.5 h-3.5 text-amber-600" />
          <span>Set Origin (O)</span>
          {hasOrigin && (
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" title="Origin locked for this level" />
          )}
        </button>

        <button
          type="button"
          onClick={() => onSelectTool('add_node')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
            activeTool === 'add_node'
              ? 'bg-white shadow text-blue-700 font-semibold'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
          }`}
          title="Place Equipment Node (N)"
        >
          <MapPin className="w-3.5 h-3.5 text-blue-600" />
          <span>Add Node (N)</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTool('trace_branch')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
            activeTool === 'trace_branch'
              ? 'bg-white shadow text-emerald-700 font-semibold'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
          }`}
          title="Trace Cable Tray Branch (T)"
        >
          <GitBranch className="w-3.5 h-3.5 text-emerald-600" />
          <span>Trace Tray (T)</span>
        </button>
      </div>

      {/* Right section: Scale status badge, Zoom Controls & Drawer Toggle */}
      <div className="flex items-center gap-2">
        {/* Scale badge */}
        <button
          type="button"
          onClick={onOpenCalibrateModal}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
            isCalibrated
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
              : 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
          }`}
          title="Click to view or recalibrate scale"
        >
          {isCalibrated ? (
            <>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              <span>1 m = {planMetadata?.pixelsPerMeter.toFixed(1)} px</span>
            </>
          ) : (
            <>
              <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
              <span>Uncalibrated</span>
            </>
          )}
        </button>

        {/* Zoom controls */}
        <div className="flex items-center border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
          <button
            type="button"
            onClick={onZoomOut}
            className="p-1.5 hover:bg-slate-200 text-slate-600 hover:text-slate-900 transition-colors"
            title="Zoom Out (-)"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="px-2 text-[11px] font-mono text-slate-700 select-none">
            {Math.round(zoomLevel * 100)}%
          </span>
          <button
            type="button"
            onClick={onZoomIn}
            className="p-1.5 hover:bg-slate-200 text-slate-600 hover:text-slate-900 transition-colors"
            title="Zoom In (+)"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onZoomFit}
            className="p-1.5 border-l border-slate-200 hover:bg-slate-200 text-slate-600 hover:text-slate-900 transition-colors"
            title="Fit to Screen"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Rotate 90° button */}
        <button
          type="button"
          onClick={onRotate}
          className="h-8 px-2 border border-slate-200 rounded-lg hover:bg-slate-100 text-slate-700 hover:text-slate-900 transition-colors flex items-center gap-1.5 text-xs bg-slate-50"
          title={`Rotate Drawing 90° Clockwise (Current: ${rotation}°) (R)`}
        >
          <RotateCw className="w-3.5 h-3.5 text-slate-600" />
          <span className="text-[11px] font-mono">{rotation}°</span>
        </button>

        {/* Drawer Toggle */}
        <Button
          variant={drawerOpen ? 'secondary' : 'outline'}
          size="sm"
          onClick={onToggleDrawer}
          className="text-xs h-8 px-2.5 flex items-center gap-1.5 border-slate-200"
          title="Toggle Level Summary Drawer"
        >
          <PanelRight className="w-3.5 h-3.5" />
          <span>Branches</span>
        </Button>
      </div>
    </div>
  );
}
