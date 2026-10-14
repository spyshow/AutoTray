'use client';

import React, { useState, useEffect } from 'react';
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
import { ArrowUpCircle, Layers } from 'lucide-react';
import { NodeCanvasPosition } from '@/lib/types';

interface RiserModalProps {
  isOpen: boolean;
  onClose: () => void;
  sourceNodeId: string;
  sourcePosition: NodeCanvasPosition | null;
  activeLevel: string;
  allLevels: string[];
  defaultBranchId: string;
  onConfirm: (payload: {
    branchId: string;
    sourceNode: string;
    targetNode: string;
    targetLevel: string;
    heightM: number;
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
  onConfirm,
}: RiserModalProps) {
  const [targetLevel, setTargetLevel] = useState<string>('');
  const [targetNodeId, setTargetNodeId] = useState<string>('');
  const [heightInput, setHeightInput] = useState<string>('3.5');
  const [branchIdInput, setBranchIdInput] = useState<string>('');

  const otherLevels = allLevels.filter((lvl) => lvl !== activeLevel);

  useEffect(() => {
    if (isOpen) {
      const initialTargetLvl = otherLevels.length > 0 ? otherLevels[0] : 'Level 2';
      setTargetLevel(initialTargetLvl);
      setTargetNodeId(`${sourceNodeId}_${initialTargetLvl.replace(/\s+/g, '')}`);
      setHeightInput('3.5');
      setBranchIdInput(defaultBranchId);
    }
  }, [isOpen, sourceNodeId, activeLevel, defaultBranchId]);

  const handleLevelChange = (newLevel: string) => {
    setTargetLevel(newLevel);
    setTargetNodeId(`${sourceNodeId}_${newLevel.replace(/\s+/g, '')}`);
  };

  const handleConfirm = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!sourceNodeId || !targetNodeId.trim() || !sourcePosition) return;

    const height = parseFloat(heightInput);
    if (isNaN(height) || height <= 0) return;

    const targetPos: NodeCanvasPosition = {
      x: sourcePosition.x,
      y: sourcePosition.y,
      level: targetLevel,
      elevation_m: (sourcePosition.elevation_m || 0) + height,
    };

    onConfirm({
      branchId: branchIdInput.trim() || defaultBranchId,
      sourceNode: sourceNodeId,
      targetNode: targetNodeId.trim(),
      targetLevel,
      heightM: height,
      targetPosition: targetPos,
    });

    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold flex items-center gap-2">
            <ArrowUpCircle className="w-5 h-5 text-emerald-600" />
            Add Vertical Cable Tray Riser
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Connect node <span className="font-semibold text-slate-800 font-mono">{sourceNodeId}</span> on{' '}
            <span className="font-semibold text-slate-800">{activeLevel}</span> to another floor level.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleConfirm} className="space-y-4 my-2">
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
              {otherLevels.length > 0 ? (
                <select
                  value={targetLevel}
                  onChange={(e) => handleLevelChange(e.target.value)}
                  className="w-full h-9 px-3 rounded-md border border-slate-200 text-xs bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {otherLevels.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {lvl}
                    </option>
                  ))}
                </select>
              ) : (
                <Input
                  value={targetLevel}
                  onChange={(e) => handleLevelChange(e.target.value)}
                  placeholder="e.g. Level 2"
                  className="text-xs"
                />
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Target Node Identifier (on {targetLevel})
            </label>
            <Input
              value={targetNodeId}
              onChange={(e) => setTargetNodeId(e.target.value)}
              className="text-xs font-mono"
            />
            <p className="text-[10px] text-slate-500 mt-1">
              This node will automatically be anchored at the exact same (X, Y) coordinate on {targetLevel}.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Riser Height (meters)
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
                Riser Branch ID
              </label>
              <Input
                value={branchIdInput}
                onChange={(e) => setBranchIdInput(e.target.value)}
                className="text-xs font-mono"
              />
            </div>
          </div>

          <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-2.5 text-[11px] text-emerald-800 flex items-start gap-2">
            <Layers className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
            <div>
              A vertical riser branch (<span className="font-mono font-medium">{branchIdInput || defaultBranchId}</span>) will be added to the Branches table with length{' '}
              <span className="font-semibold">{heightInput}m</span>.
            </div>
          </div>

          <DialogFooter className="mt-4 pt-3 border-t border-slate-200 flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              className="bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1.5"
            >
              <ArrowUpCircle className="w-4 h-4" />
              Create Riser Branch
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
