'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Layers, ArrowDown, ArrowUp, Plus, X, Check, Search, Crosshair } from 'lucide-react';
import { NodeCanvasPosition, LevelPlanMetadata, RacewayType, ConduitType } from '@/lib/types';
import { mapPointBetweenLevels, computeDefaultDropBoxPosition, computeRiserTargetElevation } from '@/lib/plan-math';

interface RiserModalProps {
  isOpen: boolean;
  onClose: () => void;
  sourceNodeId: string;
  sourcePosition: NodeCanvasPosition | null;
  activeLevel: string;
  allLevels: string[];
  defaultBranchId: string;
  availableOptions?: string[];
  nodePositions?: Record<string, NodeCanvasPosition>;
  floorPlans?: Record<string, LevelPlanMetadata>;
  existingDropNodes?: string[];
  defaultConduitType?: ConduitType;
  drawingSize?: { width: number; height: number };
  rotation?: number;
  onConfirm: (payload: {
    branchId: string;
    sourceNode: string;
    targetNode: string;
    targetNodes?: string[];
    targetLevel: string;
    heightM: number;
    extraCableM?: number;
    racewayType?: RacewayType;
    conduitType?: ConduitType;
    targetPosition: NodeCanvasPosition;
  }) => void;
}

export function RiserModal({
  isOpen,
  onClose,
  sourceNodeId,
  sourcePosition,
  activeLevel,
  allLevels,
  defaultBranchId,
  availableOptions = [],
  nodePositions = {},
  floorPlans = {},
  existingDropNodes = [],
  defaultConduitType = 'EMT',
  drawingSize,
  rotation = 0,
  onConfirm,
}: RiserModalProps) {
  const [targetLevel, setTargetLevel] = useState<string>(activeLevel);
  const [isCustomLevel, setIsCustomLevel] = useState<boolean>(false);
  const [customLevelInput, setCustomLevelInput] = useState<string>('');
  const [targetNodeId, setTargetNodeId] = useState<string>('');
  const [selectedDropNodes, setSelectedDropNodes] = useState<string[]>([]);
  const [heightInput, setHeightInput] = useState<string>('3.5');
  const [extraCableInput, setExtraCableInput] = useState<string>('0');
  const [branchIdInput, setBranchIdInput] = useState<string>('');
  const [dropDirection, setDropDirection] = useState<'down' | 'up'>('down');
  const [racewayType, setRacewayType] = useState<RacewayType>('tray');
  const [conduitType, setConduitType] = useState<ConduitType>(defaultConduitType);

  const otherLevels = useMemo(() => allLevels.filter((lvl) => lvl !== activeLevel), [allLevels, activeLevel]);
  const isSameLevel = !isCustomLevel && targetLevel === activeLevel;
  const resolvedTargetLevel = isCustomLevel ? customLevelInput.trim() || 'Upper Level' : targetLevel;
  const hasBothOrigins = Boolean(
    floorPlans?.[activeLevel]?.referenceOrigin &&
    floorPlans?.[resolvedTargetLevel]?.referenceOrigin
  );

  useEffect(() => {
    if (isOpen) {
      setTargetLevel(activeLevel);
      setIsCustomLevel(false);
      setCustomLevelInput('');
      setTargetNodeId('');
      setSelectedDropNodes([]);
      setHeightInput('3.5');
      setExtraCableInput('0');
      setBranchIdInput(defaultBranchId);
      setDropDirection('down');
      setRacewayType('tray');
      setConduitType(defaultConduitType);
    }
  }, [isOpen, sourceNodeId, activeLevel, defaultBranchId, defaultConduitType]);

  const handleLevelSelect = (val: string) => {
    if (val === '__custom__') {
      setIsCustomLevel(true);
      setCustomLevelInput('');
      setTargetNodeId(`${sourceNodeId}_Riser`);
      setDropDirection('up');
    } else {
      setIsCustomLevel(false);
      setTargetLevel(val);
      if (val === activeLevel) {
        setTargetNodeId('');
        setDropDirection('down');
      } else {
        setTargetNodeId(`${sourceNodeId}_${val.replace(/\s+/g, '')}`);
        setDropDirection('up');
      }
    }
  };

  const handleCustomLevelChange = (customVal: string) => {
    setCustomLevelInput(customVal);
    setTargetNodeId(`${sourceNodeId}_${customVal.trim().replace(/\s+/g, '') || 'Riser'}`);
  };

  const addDropTag = (raw: string) => {
    const parts = raw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s && s !== sourceNodeId);
    if (parts.length === 0) return;
    setSelectedDropNodes((prev) => {
      const next = [...prev];
      parts.forEach((p) => {
        if (!next.includes(p)) next.push(p);
      });
      return next;
    });
    setTargetNodeId('');
  };

  const toggleDropTag = (tag: string) => {
    const clean = tag.trim();
    if (!clean || clean === sourceNodeId) return;
    setSelectedDropNodes((prev) =>
      prev.includes(clean) ? prev.filter((t) => t !== clean) : [...prev, clean]
    );
  };

  const removeDropTag = (tag: string) => {
    setSelectedDropNodes((prev) => prev.filter((t) => t !== tag));
  };

  const candidateOptions = useMemo(() => {
    if (!isSameLevel) return [];
    const q = targetNodeId.trim().toLowerCase();
    const list = availableOptions.filter((opt) => {
      const clean = opt.trim();
      if (!clean || clean === sourceNodeId) return false;
      if (existingDropNodes.includes(clean)) return false;
      const existingPos = nodePositions[clean];
      if (existingPos && (existingPos.level !== activeLevel || !existingPos.parent_node_id)) {
        return false;
      }
      if (q && !clean.toLowerCase().includes(q)) return false;
      return true;
    });
    // Sort unplaced nodes first so Cable Schedule endpoints are immediately at the top
    return list.sort((a, b) => {
      const aPlaced = Boolean(nodePositions[a]);
      const bPlaced = Boolean(nodePositions[b]);
      if (aPlaced !== bPlaced) return aPlaced ? 1 : -1;
      return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    });
  }, [isSameLevel, availableOptions, sourceNodeId, existingDropNodes, targetNodeId, nodePositions]);

  const quickChips = useMemo(() => {
    if (!isSameLevel) return [];
    return [`${sourceNodeId}_DROP`, `${sourceNodeId}_PNL`];
  }, [isSameLevel, sourceNodeId]);

  const effectiveDropNodes = useMemo(() => {
    const list = [...selectedDropNodes];
    const typedParts = targetNodeId
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s && s !== sourceNodeId);
    typedParts.forEach((p) => {
      if (!list.includes(p)) list.push(p);
    });
    if (list.length === 0 && isSameLevel) {
      return [`${sourceNodeId}_DROP`];
    }
    return list;
  }, [selectedDropNodes, targetNodeId, sourceNodeId, isSameLevel]);

  const handleConfirm = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!sourceNodeId || !sourcePosition) return;

    const finalTargetLevel = isCustomLevel ? customLevelInput.trim() || 'Upper Level' : targetLevel;
    const finalTargetNodes = isSameLevel
      ? effectiveDropNodes
      : [targetNodeId.trim() || `${sourceNodeId}_${finalTargetLevel.replace(/\s+/g, '')}`];

    if (finalTargetNodes.length === 0 || !finalTargetNodes[0]) return;
    const finalTargetNode = finalTargetNodes[0];

    const height = parseFloat(heightInput);
    if (isNaN(height) || height <= 0) return;

    // Determine target elevation
    const sourceElev = sourcePosition.elevation_m ?? 3.5;
    const targetElevation = computeRiserTargetElevation({
      isSameLevel: finalTargetLevel === activeLevel,
      dropDirection,
      sourceElev,
      height,
      targetLevelDefaultElev: floorPlans?.[finalTargetLevel]?.defaultElevationM,
      activeLevelOrderIdx: allLevels.indexOf(activeLevel),
      targetLevelOrderIdx: allLevels.indexOf(finalTargetLevel),
    });

    // Determine target node coordinates
    let targetPos: NodeCanvasPosition;
    if (finalTargetLevel === activeLevel) {
      // 1. If sourceNode already has an existing drop group on activeLevel, reuse its box position
      const existingGroupDrop = existingDropNodes
        .map((id) => nodePositions[id])
        .find((p) => p && p.level === activeLevel && Math.hypot(p.x - sourcePosition.x, p.y - sourcePosition.y) >= 15);

      // 2. Otherwise if one of the selected drop nodes is already placed on activeLevel, reuse its position
      const existingSelectedPos = finalTargetNodes
        .map((id) => nodePositions[id])
        .find((p) => p && p.level === activeLevel && Math.hypot(p.x - sourcePosition.x, p.y - sourcePosition.y) >= 15);

      const anchorPos = existingGroupDrop || existingSelectedPos;

      if (anchorPos) {
        targetPos = {
          x: anchorPos.x,
          y: anchorPos.y,
          level: activeLevel,
          elevation_m: anchorPos.elevation_m ?? targetElevation,
          parent_node_id: sourceNodeId,
        };
      } else {
        // Place drop callout box beside tray node within canvas bounds & rotation
        const estMaxChars = Math.max(12, ...finalTargetNodes.map((id) => id.length));
        const estBoxW = Math.max(120, Math.round(estMaxChars * 6.6 + 52));
        const estBoxH = 20 + finalTargetNodes.length * 20 + 6;
        const defaultPos = computeDefaultDropBoxPosition(
          sourcePosition,
          estBoxW,
          estBoxH,
          drawingSize,
          rotation ?? 0
        );
        targetPos = {
          x: defaultPos.x,
          y: defaultPos.y,
          level: activeLevel,
          elevation_m: targetElevation,
          parent_node_id: sourceNodeId,
        };
      }
    } else {
      const alignedPt = mapPointBetweenLevels(
        sourcePosition,
        floorPlans?.[activeLevel],
        floorPlans?.[finalTargetLevel]
      );
      targetPos = {
        x: alignedPt.x,
        y: alignedPt.y,
        level: finalTargetLevel,
        elevation_m: targetElevation,
      };
    }

    const parsedExtra = parseFloat(extraCableInput);
    const extraCableM = !isNaN(parsedExtra) && parsedExtra >= 0 ? parsedExtra : 0;

    onConfirm({
      branchId: branchIdInput.trim() || defaultBranchId,
      sourceNode: sourceNodeId,
      targetNode: finalTargetNode,
      targetNodes: finalTargetNodes,
      targetLevel: finalTargetLevel,
      heightM: height,
      extraCableM,
      racewayType,
      conduitType,
      targetPosition: targetPos,
    });

    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold flex items-center gap-2">
            {isSameLevel ? (
              <div className="w-5 h-5 rounded-full bg-pink-100 flex items-center justify-center text-pink-600 shrink-0">
                <ArrowDown className="w-3.5 h-3.5" />
              </div>
            ) : (
              <div className="w-5 h-5 rounded-full bg-purple-100 flex items-center justify-center text-purple-600 shrink-0">
                <ArrowUp className="w-3.5 h-3.5" />
              </div>
            )}
            {isSameLevel
              ? 'Add Vertical Cable Tray (Equipment / Panel Drop)'
              : 'Add Floor-to-Floor Cable Tray Riser'}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {isSameLevel ? (
              <>
                Connect overhead cable tray node <span className="font-semibold text-slate-800 font-mono">{sourceNodeId}</span> to an electrical panel, MCC, or equipment on{' '}
                <span className="font-semibold text-slate-800">{activeLevel}</span>.
              </>
            ) : (
              <>
                Connect node <span className="font-semibold text-slate-800 font-mono">{sourceNodeId}</span> on{' '}
                <span className="font-semibold text-slate-800">{activeLevel}</span> to another floor level.
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleConfirm} className="space-y-4 my-2">
          {/* Level Selection */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Source Node &amp; Level
              </label>
              <div className="bg-slate-100 border border-slate-200 rounded p-2 text-xs font-mono text-slate-800">
                {sourceNodeId} ({activeLevel})
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Target Floor Level
              </label>
              <select
                value={isCustomLevel ? '__custom__' : targetLevel}
                onChange={(e) => handleLevelSelect(e.target.value)}
                className="w-full h-9 px-3 rounded-md border border-slate-200 text-xs bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-pink-500 font-medium"
              >
                <option value={activeLevel}>
                  {activeLevel} (Same Level - Panel Drop)
                </option>
                {otherLevels.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {lvl} (Floor Riser)
                  </option>
                ))}
                <option value="__custom__">+ Other Floor Level...</option>
              </select>
            </div>
          </div>

          {/* Custom level input if selected */}
          {isCustomLevel && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Custom Level Name
              </label>
              <Input
                value={customLevelInput}
                onChange={(e) => handleCustomLevelChange(e.target.value)}
                placeholder="e.g. Level 2, Roof, Basement"
                className="text-xs"
                autoFocus
              />
            </div>
          )}

          {/* Cross-level Reference Origin alignment status */}
          {!isSameLevel && (
            <div
              className={`flex items-start gap-2 rounded-md border px-2.5 py-2 text-[11px] ${
                hasBothOrigins
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-amber-50 border-amber-200 text-amber-800'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                {hasBothOrigins
                  ? `Aligned via Reference Origin between ${activeLevel} and ${resolvedTargetLevel} (accounts for shift, scale & rotation).`
                  : `Tip: Use "Set Origin (O)" on both ${activeLevel} and ${resolvedTargetLevel} (e.g. Grid A-1) to auto-align shifted PDFs.`}
              </span>
            </div>
          )}

          {/* Drop direction toggle when on same level */}
          {isSameLevel && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Vertical Direction on {activeLevel}
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDropDirection('down');
                    if (targetNodeId.endsWith('_RISER')) {
                      setTargetNodeId(`${sourceNodeId}_DROP`);
                    }
                  }}
                  className={`py-1.5 px-2.5 rounded border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    dropDirection === 'down'
                      ? 'bg-pink-50 border-pink-400 text-pink-700 shadow-xs'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <ArrowDown className="w-3.5 h-3.5 text-pink-600" />
                  <span>Tray Drop (to Panel)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDropDirection('up');
                    if (targetNodeId.endsWith('_DROP')) {
                      setTargetNodeId(`${sourceNodeId}_RISER`);
                    }
                  }}
                  className={`py-1.5 px-2.5 rounded border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    dropDirection === 'up'
                      ? 'bg-purple-50 border-purple-400 text-purple-700 shadow-xs'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <ArrowUp className="w-3.5 h-3.5 text-purple-600" />
                  <span>Riser (from Floor)</span>
                </button>
              </div>
            </div>
          )}

          {/* Target Node Identifier(s) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-semibold text-slate-700">
                {isSameLevel
                  ? 'Equipment / Panel Drop Endpoints (Single or Multiple)'
                  : `Target Node Identifier (on ${isCustomLevel ? customLevelInput || 'Target Level' : targetLevel})`}
              </label>
              {isSameLevel && (
                <span className="text-[10px] text-pink-600 font-medium">
                  {effectiveDropNodes.length} drop{effectiveDropNodes.length !== 1 ? 's' : ''} in rectangle
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <div className="relative flex-1">
                <Input
                  list="riser-target-nodes-list"
                  value={targetNodeId}
                  onChange={(e) => setTargetNodeId(e.target.value)}
                  onKeyDown={(e) => {
                    if (isSameLevel && e.key === 'Enter' && targetNodeId.trim()) {
                      e.preventDefault();
                      addDropTag(targetNodeId);
                    }
                  }}
                  className="text-xs font-mono pr-7"
                  placeholder={
                    isSameLevel
                      ? 'Search or type tag(s), e.g. RF05-145S1, RF05-149S1...'
                      : 'e.g. N01_L2'
                  }
                />
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2.5 pointer-events-none" />
              </div>
              {isSameLevel && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!targetNodeId.trim()}
                  onClick={() => addDropTag(targetNodeId)}
                  className="h-9 px-2.5 text-xs border-pink-200 text-pink-700 hover:bg-pink-50 shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 mr-1" />
                  Add
                </Button>
              )}
            </div>

            <datalist id="riser-target-nodes-list">
              {availableOptions.map((opt) => (
                <option key={opt} value={opt} />
              ))}
            </datalist>

            {/* Quick chips & multi-select list when on same level */}
            {isSameLevel && (
              <>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] text-slate-500">Quick add:</span>
                  {quickChips.map((chip) => {
                    const isAdded = selectedDropNodes.includes(chip);
                    return (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => toggleDropTag(chip)}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono border transition-colors cursor-pointer ${
                          isAdded
                            ? 'bg-pink-600 text-white border-pink-600 font-semibold'
                            : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-pink-50 hover:text-pink-700'
                        }`}
                      >
                        + {chip}
                      </button>
                    );
                  })}
                </div>

                {/* Multi-select list from Cable Schedule & level nodes */}
                {candidateOptions.length > 0 && (
                  <div className="border border-slate-200 rounded-md bg-slate-50/60 max-h-28 overflow-y-auto divide-y divide-slate-100 text-xs">
                    {candidateOptions.map((opt) => {
                      const isSelected = selectedDropNodes.includes(opt);
                      const isPlaced = Boolean(nodePositions[opt]);
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => toggleDropTag(opt)}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-pink-50 text-pink-900 font-semibold'
                              : 'hover:bg-slate-100 text-slate-700'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className={`w-3.5 h-3.5 rounded border flex items-center justify-center ${
                                isSelected
                                  ? 'bg-pink-600 border-pink-600 text-white'
                                  : 'bg-white border-slate-300'
                              }`}
                            >
                              {isSelected && <Check className="w-2.5 h-2.5" />}
                            </span>
                            <span className="font-mono text-[11px]">{opt}</span>
                          </div>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded ${
                              isPlaced
                                ? 'bg-slate-200/70 text-slate-600'
                                : 'bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium'
                            }`}
                          >
                            {isPlaced ? 'Merge Placed' : 'Unplaced'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Rectangular Drop Box Preview */}
                <div className="rounded-md border-2 border-pink-400 bg-white overflow-hidden shadow-xs">
                  <div className="bg-pink-600 text-white px-2.5 py-1 text-[10px] font-mono font-bold flex items-center justify-between">
                    <span>
                      ↓ DROP RECTANGLE FROM {sourceNodeId} ({heightInput || '3.5'}m)
                    </span>
                    <span>
                      {existingDropNodes.length + effectiveDropNodes.length} endpoint
                      {existingDropNodes.length + effectiveDropNodes.length !== 1 ? 's' : ''}
                    </span>
                  </div>
                  <div className="p-2 flex flex-wrap gap-1.5 bg-pink-50/30">
                    {existingDropNodes.map((existingId) => (
                      <span
                        key={existingId}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-300 text-slate-600 font-mono text-[11px]"
                        title="Already attached to this node's drop rectangle"
                      >
                        {existingId}
                      </span>
                    ))}
                    {effectiveDropNodes.map((dropId) => (
                      <span
                        key={dropId}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-pink-100 border border-pink-300 text-pink-900 font-mono text-[11px] font-semibold"
                      >
                        {dropId}
                        {selectedDropNodes.includes(dropId) && (
                          <button
                            type="button"
                            onClick={() => removeDropTag(dropId)}
                            className="text-pink-600 hover:text-pink-900 ml-0.5 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              </>
            )}

            <p className="text-[10px] text-slate-500">
              {isSameLevel
                ? 'All drop endpoints selected above are grouped into a single draggable rectangular box on the floor plan so labels never crowd.'
                : `This node will automatically be anchored at the exact same (X, Y) coordinate on ${isCustomLevel ? customLevelInput || 'target level' : targetLevel}.`}
            </p>
          </div>

          {/* Height and Branch ID */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {isSameLevel ? 'Drop / Rise Height (m)' : 'Riser Height (m)'}
              </label>
              <Input
                type="number"
                step="0.1"
                min="0.1"
                value={heightInput}
                onChange={(e) => setHeightInput(e.target.value)}
                className="text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {isSameLevel && effectiveDropNodes.length > 1 ? 'Starting Branch ID' : 'Branch ID'}
              </label>
              <Input
                value={branchIdInput}
                onChange={(e) => setBranchIdInput(e.target.value)}
                className="text-xs font-mono"
              />
            </div>
          </div>

          {/* Raceway Type: Cable Tray vs Conduit */}
          <div className="grid grid-cols-2 gap-3 items-end">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Raceway System
              </label>
              <div className="flex rounded-md border border-slate-200 overflow-hidden bg-slate-50 p-0.5">
                <button
                  type="button"
                  onClick={() => setRacewayType('tray')}
                  className={`flex-1 py-1 text-xs font-semibold rounded transition-colors cursor-pointer ${
                    racewayType === 'tray'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Cable Tray
                </button>
                <button
                  type="button"
                  onClick={() => setRacewayType('conduit')}
                  className={`flex-1 py-1 text-xs font-semibold rounded transition-colors cursor-pointer ${
                    racewayType === 'conduit'
                      ? 'bg-teal-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Conduit
                </button>
              </div>
            </div>
            {racewayType === 'conduit' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Conduit Type
                </label>
                <select
                  value={conduitType}
                  onChange={(e) => setConduitType(e.target.value as ConduitType)}
                  className="w-full h-8 px-2 rounded-md border border-teal-300 bg-white text-xs font-mono text-teal-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                >
                  <option value="EMT">EMT</option>
                  <option value="RGS">RGS</option>
                  <option value="PVC">PVC</option>
                  <option value="FMC">FMC</option>
                </select>
              </div>
            )}
          </div>

          {isSameLevel && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Extra Cable to Equipment (m)
              </label>
              <Input
                type="number"
                step="0.1"
                min="0"
                value={extraCableInput}
                onChange={(e) => setExtraCableInput(e.target.value)}
                placeholder="0"
                className="text-xs font-mono"
              />
              <p className="text-[10px] text-slate-500 mt-1">
                Added to cable length only (not cable tray length) for termination/slack to the equipment.
              </p>
            </div>
          )}

          {/* Info Badge */}
          <div
            className={`rounded-lg p-2.5 text-[11px] flex items-start gap-2 border ${
              isSameLevel
                ? 'bg-pink-50 border-pink-200 text-pink-900'
                : 'bg-purple-50 border-purple-200 text-purple-800'
            }`}
          >
            <Layers
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                isSameLevel ? 'text-pink-600' : 'text-purple-600'
              }`}
            />
            <div>
              {isSameLevel && effectiveDropNodes.length > 1 ? (
                <>
                  <span className="font-semibold">{effectiveDropNodes.length}</span> vertical drop branches (starting at{' '}
                  <span className="font-mono font-medium">{branchIdInput || defaultBranchId}</span>) will connect{' '}
                  <span className="font-mono font-semibold">{sourceNodeId}</span> to the rectangular drop box ({heightInput}m).
                </>
              ) : (
                <>
                  A vertical {isSameLevel ? 'drop' : 'riser'} branch (
                  <span className="font-mono font-medium">
                    {branchIdInput || defaultBranchId}
                  </span>
                  ) will be added to the Branches table on{' '}
                  <span className="font-semibold">{activeLevel}</span> with length{' '}
                  <span className="font-semibold">{heightInput}m</span>.
                </>
              )}
            </div>
          </div>

          {/* Dialog Footer */}
          <DialogFooter className="mt-4 pt-3 border-t border-slate-200 flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              className={`text-white flex items-center gap-1.5 cursor-pointer ${
                isSameLevel
                  ? 'bg-pink-600 hover:bg-pink-700'
                  : 'bg-purple-600 hover:bg-purple-700'
              }`}
            >
              {isSameLevel ? (
                <>
                  <ArrowDown className="w-4 h-4" />
                  {effectiveDropNodes.length > 1
                    ? `Create ${effectiveDropNodes.length} Equipment Drops`
                    : 'Create Panel Drop Branch'}
                </>
              ) : (
                <>
                  <ArrowUp className="w-4 h-4" />
                  Create Riser Branch
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
