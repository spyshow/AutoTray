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
import {
  MapPin,
  Trash2,
  ArrowUpCircle,
  AlertTriangle,
  Check,
  Layers,
  GitBranch,
  Cable as CableIcon,
  Plus,
  X,
} from 'lucide-react';
import { NodeCanvasPosition, Branch, Cable } from '@/lib/types';
import { EquipmentDropItem } from '@/lib/plan-math';

interface EditNodeModalProps {
  isOpen: boolean;
  onClose: () => void;
  nodeId: string | null;
  position: NodeCanvasPosition | null;
  allLevels: string[];
  connectedBranches: Branch[];
  connectedCables: Cable[];
  existingNodeIds: Set<string>;
  equipmentDrops?: EquipmentDropItem[];
  onRemoveEquipmentDrop?: (dropNodeId: string) => void;
  onSave: (payload: {
    oldId: string;
    newId: string;
    elevationM?: number;
    level: string;
  }) => void;
  onAddRiser: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
}

export function EditNodeModal({
  isOpen,
  onClose,
  nodeId,
  position,
  allLevels,
  connectedBranches,
  connectedCables,
  existingNodeIds,
  equipmentDrops = [],
  onRemoveEquipmentDrop,
  onSave,
  onAddRiser,
  onDeleteNode,
}: EditNodeModalProps) {
  const [nodeIdInput, setNodeIdInput] = useState<string>('');
  const [elevationInput, setElevationInput] = useState<string>('');
  const [levelInput, setLevelInput] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && nodeId) {
      setNodeIdInput(nodeId);
      setElevationInput(position?.elevation_m !== undefined ? String(position.elevation_m) : '');
      setLevelInput(position?.level || allLevels[0] || 'Level 1');
      setErrorMsg(null);
    }
  }, [isOpen, nodeId, position, allLevels]);

  if (!nodeId || !position) return null;

  const isRenamed = nodeIdInput.trim() !== nodeId;
  const isDuplicateId = isRenamed && existingNodeIds.has(nodeIdInput.trim());

  const handleSave = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const finalId = nodeIdInput.trim();
    if (!finalId) {
      setErrorMsg('Node identifier cannot be empty.');
      return;
    }

    const elev = elevationInput.trim() ? parseFloat(elevationInput) : undefined;
    if (elev !== undefined && isNaN(elev)) {
      setErrorMsg('Elevation must be a valid number.');
      return;
    }

    onSave({
      oldId: nodeId,
      newId: finalId,
      elevationM: elev,
      level: levelInput,
    });
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold flex items-center gap-2">
            <MapPin className="w-5 h-5 text-blue-600" />
            Edit Equipment Node <span className="font-mono text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">{nodeId}</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Update node identifier, elevation, or floor level. Renaming automatically syncs across all connected branches and cable routes.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSave} className="space-y-4 my-2">
          {/* Node Identifier */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Node Identifier / Tag
            </label>
            <Input
              value={nodeIdInput}
              onChange={(e) => {
                setNodeIdInput(e.target.value);
                setErrorMsg(null);
              }}
              placeholder="e.g. N01, MCC_01, P102"
              className="font-mono text-sm"
              autoFocus
            />
            {isDuplicateId && (
              <div className="mt-1 flex items-center gap-1.5 text-[11px] text-amber-700 bg-amber-50 p-1.5 rounded border border-amber-200">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                <span>Another node with this tag already exists. Renaming to it will merge connections.</span>
              </div>
            )}
          </div>

          {/* Elevation and Level */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Tray Elevation (m)
              </label>
              <Input
                type="number"
                step="0.1"
                value={elevationInput}
                onChange={(e) => setElevationInput(e.target.value)}
                placeholder="e.g. 3.2"
                className="text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Floor Level
              </label>
              <select
                value={levelInput}
                onChange={(e) => setLevelInput(e.target.value)}
                className="w-full h-9 px-2.5 rounded-md border border-slate-200 text-xs bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {allLevels.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {lvl}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Connected Trays and Cables Summary */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-2">
            <div className="font-semibold text-slate-700 flex items-center justify-between">
              <span>Connected Infrastructure</span>
              <span className="font-mono text-[11px] text-slate-500">
                ({Math.round(position.x)}, {Math.round(position.y)} px)
              </span>
            </div>

            <div className="flex items-center gap-2 text-slate-600 text-[11px]">
              <GitBranch className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span>
                {connectedBranches.length} cable tray branch{connectedBranches.length !== 1 ? 'es' : ''}:{' '}
                <span className="font-mono font-medium text-slate-800">
                  {connectedBranches.map((b) => b.branch_id).join(', ') || 'None'}
                </span>
              </span>
            </div>

            <div className="flex items-center gap-2 text-slate-600 text-[11px]">
              <CableIcon className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
              <span>
                {connectedCables.length} cable route{connectedCables.length !== 1 ? 's' : ''} terminating at this node
              </span>
            </div>

            {/* Attached Equipment Drops (Rectangular Callout Box) */}
            <div className="pt-2 border-t border-slate-200/80 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-pink-700 text-[11px]">
                  Equipment Drops ({equipmentDrops.length})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onAddRiser(nodeId);
                  }}
                  className="text-[11px] font-medium text-pink-600 hover:text-pink-800 flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  Add Drop(s)
                </button>
              </div>
              {equipmentDrops.length === 0 ? (
                <div className="text-[11px] text-slate-400 italic">
                  No equipment drops attached. Click &apos;Add Drop(s)&apos; to group multiple drop endpoints in a rectangle.
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {equipmentDrops.map((drop) => (
                    <span
                      key={drop.nodeId}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-pink-50 border border-pink-300 text-pink-900 font-mono text-[11px] font-medium"
                    >
                      <span>{drop.nodeId}</span>
                      {drop.lengthM !== undefined && (
                        <span className="text-[10px] text-pink-600">({drop.lengthM}m)</span>
                      )}
                      {onRemoveEquipmentDrop && (
                        <button
                          type="button"
                          onClick={() => onRemoveEquipmentDrop(drop.nodeId)}
                          className="text-pink-500 hover:text-red-600 ml-0.5 cursor-pointer"
                          title={`Remove drop ${drop.nodeId}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {errorMsg && (
            <div className="text-xs text-red-600 font-medium">
              {errorMsg}
            </div>
          )}

          <DialogFooter className="mt-4 pt-3 border-t border-slate-200 flex items-center justify-between">
            {/* Quick Actions (Delete / Add Riser) */}
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  onClose();
                  onAddRiser(nodeId);
                }}
                className="text-xs text-purple-700 border-purple-200 hover:bg-purple-50 h-8 flex items-center gap-1 cursor-pointer"
                title="Add vertical riser or equipment drop from this node"
              >
                <ArrowUpCircle className="w-3.5 h-3.5" />
                Add Riser / Drop
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  onClose();
                  onDeleteNode(nodeId);
                }}
                className="text-xs text-red-600 border-red-200 hover:bg-red-50 h-8 flex items-center gap-1"
                title="Delete this node"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </Button>
            </div>

            {/* Cancel & Save */}
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={onClose} className="h-8 text-xs">
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                className="bg-blue-600 hover:bg-blue-700 text-white h-8 text-xs flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                Save Changes
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
