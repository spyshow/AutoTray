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
import {
  Layers,
  ChevronUp,
  ChevronDown,
  Plus,
  Check,
  FileText,
  Trash2,
} from 'lucide-react';
import { Branch, LevelPlanMetadata, NodeCanvasPosition } from '@/lib/types';
import { ManagedLevelItem, getLastLevelElevation } from '@/lib/plan-math';

interface LevelRowState {
  oldName: string;
  newName: string;
  elevationInput: string;
}

interface ManageLevelsModalProps {
  isOpen: boolean;
  onClose: () => void;
  levels: string[];
  branches: Branch[];
  nodePositions?: Record<string, NodeCanvasPosition>;
  floorPlans?: Record<string, LevelPlanMetadata>;
  onSave: (orderedItems: ManagedLevelItem[]) => void;
}

export function ManageLevelsModal({
  isOpen,
  onClose,
  levels,
  branches,
  nodePositions = {},
  floorPlans = {},
  onSave,
}: ManageLevelsModalProps) {
  const [items, setItems] = useState<LevelRowState[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setItems(
        levels.map((lvl) => {
          const effectiveElev =
            floorPlans?.[lvl]?.defaultElevationM ?? getLastLevelElevation(nodePositions, lvl);
          return {
            oldName: lvl,
            newName: lvl,
            elevationInput:
              effectiveElev !== undefined && !Number.isNaN(effectiveElev)
                ? String(effectiveElev)
                : '',
          };
        })
      );
      setErrorMsg(null);
    }
  }, [isOpen, levels, floorPlans, nodePositions]);

  const countsByLevel = useMemo(() => {
    const counts: Record<string, { branches: number; nodes: number }> = {};
    levels.forEach((lvl) => {
      counts[lvl] = { branches: 0, nodes: 0 };
    });
    branches.forEach((b) => {
      const lvl = b.level?.trim();
      if (!lvl) return;
      if (!counts[lvl]) counts[lvl] = { branches: 0, nodes: 0 };
      counts[lvl].branches += 1;
    });
    Object.values(nodePositions).forEach((pos) => {
      const lvl = pos.level?.trim();
      if (!lvl) return;
      if (!counts[lvl]) counts[lvl] = { branches: 0, nodes: 0 };
      counts[lvl].nodes += 1;
    });
    return counts;
  }, [levels, branches, nodePositions]);

  const moveItem = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= items.length) return;
    setItems((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIdx, 0, moved);
      return next;
    });
    setErrorMsg(null);
  };

  const updateName = (index: number, value: string) => {
    setItems((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, newName: value } : item))
    );
    setErrorMsg(null);
  };

  const updateElevation = (index: number, value: string) => {
    setItems((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, elevationInput: value } : item))
    );
    setErrorMsg(null);
  };

  const handleAddLevelRow = () => {
    const existingNames = new Set(items.map((i) => i.newName.trim().toLowerCase()));
    let num = items.length + 1;
    let candidate = `Level ${num}`;
    while (existingNames.has(candidate.toLowerCase())) {
      num += 1;
      candidate = `Level ${num}`;
    }
    setItems((prev) => [...prev, { oldName: '', newName: candidate, elevationInput: '' }]);
    setErrorMsg(null);
  };

  const handleRemoveNewRow = (index: number) => {
    setItems((prev) => prev.filter((_, idx) => idx !== index));
    setErrorMsg(null);
  };

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const seen = new Set<string>();
    const payload: ManagedLevelItem[] = [];

    for (const item of items) {
      const clean = item.newName.trim();
      if (!clean) {
        setErrorMsg('Level names cannot be empty.');
        return;
      }
      const key = clean.toLowerCase();
      if (seen.has(key)) {
        setErrorMsg(`Duplicate level name "${clean}". All level names must be unique.`);
        return;
      }
      seen.add(key);

      const trimmedElev = item.elevationInput.trim();
      let defaultElevationM: number | undefined;
      if (trimmedElev !== '') {
        const parsed = Number(trimmedElev);
        if (!Number.isFinite(parsed)) {
          setErrorMsg(`Invalid default elevation "${trimmedElev}" for "${clean}". Enter a valid number in meters.`);
          return;
        }
        defaultElevationM = parsed;
      }

      payload.push({
        oldName: item.oldName.trim(),
        newName: clean,
        defaultElevationM,
      });
    }

    onSave(payload);
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold flex items-center gap-2">
            <Layers className="w-5 h-5 text-blue-600" />
            Manage Levels &amp; Default Elevations
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Rename levels, adjust select-menu order, or set each level&apos;s default tray elevation (meters). Renaming automatically updates all connected branches, placed nodes, and floor plan drawings.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-3 my-2">
          <div className="flex items-center gap-2 px-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
            <span className="w-12 shrink-0">Order</span>
            <span className="flex-1">Level Name</span>
            <span className="w-28 shrink-0">Default Elev. (m)</span>
            <span className="w-24 shrink-0 text-right">Status</span>
          </div>

          <div className="max-h-80 overflow-y-auto space-y-2 pr-1">
            {items.map((item, idx) => {
              const counts = item.oldName ? countsByLevel[item.oldName] : undefined;
              const hasPlan = Boolean(item.oldName && floorPlans?.[item.oldName]?.fileName);
              const isNewUnsaved = !item.oldName;

              return (
                <div
                  key={`${item.oldName || 'new'}-${idx}`}
                  className="flex items-center gap-2 p-2 rounded-lg border border-slate-200 bg-slate-50/70"
                >
                  {/* Position Badge */}
                  <span className="w-6 h-6 rounded bg-slate-200/80 text-slate-700 font-mono text-[11px] font-bold flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>

                  {/* Up / Down Reorder Controls */}
                  <div className="flex flex-col gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => moveItem(idx, -1)}
                      disabled={idx === 0}
                      className="p-0.5 rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
                      title="Move up in select menu"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveItem(idx, 1)}
                      disabled={idx === items.length - 1}
                      className="p-0.5 rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
                      title="Move down in select menu"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Level Name Input */}
                  <div className="flex-1 min-w-0">
                    <Input
                      value={item.newName}
                      onChange={(e) => updateName(idx, e.target.value)}
                      placeholder="Level name..."
                      className="h-8 text-xs font-semibold bg-white"
                    />
                  </div>

                  {/* Default Tray Elevation Input */}
                  <div className="w-28 shrink-0 flex items-center gap-1">
                    <Input
                      type="number"
                      step="0.1"
                      value={item.elevationInput}
                      onChange={(e) => updateElevation(idx, e.target.value)}
                      placeholder="e.g. 3.2"
                      className="h-8 text-xs font-mono bg-white"
                      title={`Default tray elevation in meters for ${item.newName || 'this level'}`}
                    />
                    <span className="text-[11px] font-mono text-slate-500 shrink-0">m</span>
                  </div>

                  {/* Usage & Plan Status Badges */}
                  <div className="flex items-center justify-end gap-1 w-24 shrink-0">
                    {hasPlan && (
                      <span
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200"
                        title={`Drawing attached: ${floorPlans[item.oldName].fileName}`}
                      >
                        <FileText className="w-3 h-3" />
                        Plan
                      </span>
                    )}
                    {counts && (counts.branches > 0 || counts.nodes > 0) && (
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-200/70 text-slate-600"
                        title={`${counts.branches} branches, ${counts.nodes} nodes`}
                      >
                        {counts.branches}B · {counts.nodes}N
                      </span>
                    )}
                    {isNewUnsaved && (
                      <button
                        type="button"
                        onClick={() => handleRemoveNewRow(idx)}
                        className="p-1 text-slate-400 hover:text-red-600 rounded hover:bg-red-50 cursor-pointer"
                        title="Remove unsaved level"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between pt-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleAddLevelRow}
              className="text-xs h-8 flex items-center gap-1.5 text-blue-700 border-blue-200 hover:bg-blue-50"
            >
              <Plus className="w-3.5 h-3.5" />
              Add New Level
            </Button>
            <span className="text-[11px] text-slate-400">
              {items.length} level{items.length !== 1 ? 's' : ''}
            </span>
          </div>

          {errorMsg && (
            <div className="text-xs text-red-600 font-medium bg-red-50 border border-red-200 rounded px-2.5 py-1.5">
              {errorMsg}
            </div>
          )}

          <DialogFooter className="mt-4 pt-3 border-t border-slate-200 flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              className="bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-1.5"
            >
              <Check className="w-3.5 h-3.5" />
              Save Levels
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
