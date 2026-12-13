'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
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
import { MapPin, Search, Plus, Check } from 'lucide-react';
import { Point } from '@/lib/plan-math';

interface NodePlacementPopoverProps {
  isOpen: boolean;
  onClose: () => void;
  clickPoint: Point | null;
  activeLevel: string;
  defaultNodeId: string;
  defaultElevationM?: number;
  availableOptions: string[];
  alreadyPlacedNodes: Set<string>;
  onConfirm: (nodeId: string, point: Point, elevationM?: number) => void;
}

export function NodePlacementPopover({
  isOpen,
  onClose,
  clickPoint,
  activeLevel,
  defaultNodeId,
  defaultElevationM,
  availableOptions,
  alreadyPlacedNodes,
  onConfirm,
}: NodePlacementPopoverProps) {
  const [nodeIdInput, setNodeIdInput] = useState<string>('');
  const [elevationInput, setElevationInput] = useState<string>('');
  const [filterQuery, setFilterQuery] = useState<string>('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setNodeIdInput(defaultNodeId);
      setFilterQuery('');
      setElevationInput(
        defaultElevationM !== undefined && !Number.isNaN(defaultElevationM)
          ? String(defaultElevationM)
          : ''
      );
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen, defaultNodeId, defaultElevationM]);

  const filteredOptions = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    return availableOptions.filter((opt) => {
      if (q && !opt.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [availableOptions, filterQuery]);

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const finalId = nodeIdInput.trim();
    if (!finalId || !clickPoint) return;
    const elev = elevationInput ? parseFloat(elevationInput) : undefined;
    onConfirm(finalId, clickPoint, isNaN(elev as number) ? undefined : elev);
    onClose();
  };

  const handleSelectOption = (opt: string) => {
    setNodeIdInput(opt);
    setFilterQuery(opt);
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold flex items-center gap-2">
            <MapPin className="w-5 h-5 text-blue-600" />
            Place Equipment Node
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Drop an equipment/junction node on <span className="font-semibold text-slate-800">{activeLevel}</span> at{' '}
            {clickPoint && (
              <span className="font-mono text-slate-700">({Math.round(clickPoint.x)}, {Math.round(clickPoint.y)} px)</span>
            )}.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 my-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Node Identifier / Equipment Tag
            </label>
            <div className="relative">
              <Input
                ref={inputRef}
                value={nodeIdInput}
                onChange={(e) => {
                  setNodeIdInput(e.target.value);
                  setFilterQuery(e.target.value);
                }}
                placeholder="e.g. N01, MCC-01, P101..."
                className="font-mono text-sm pr-8"
              />
              <Search className="w-4 h-4 text-slate-400 absolute right-2.5 top-2.5 pointer-events-none" />
            </div>
          </div>

          {/* Autocomplete / Filterable Options List matching Branch table behavior */}
          <div>
            <div className="flex justify-between items-center mb-1">
              <span className="text-[11px] font-medium text-slate-500">
                Suggested Nodes (from Cable Schedule & Branches):
              </span>
              <span className="text-[10px] text-slate-400">
                {filteredOptions.length} available
              </span>
            </div>
            <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-md bg-slate-50/50 p-1 divide-y divide-slate-100 text-xs">
              {filteredOptions.length === 0 ? (
                <div className="p-2 text-center text-slate-400 italic text-[11px]">
                  No matching node tags found. Press Enter to create &apos;{nodeIdInput.trim()}&apos;.
                </div>
              ) : (
                filteredOptions.map((opt) => {
                  const isPlaced = alreadyPlacedNodes.has(opt);
                  const isSelected = nodeIdInput.trim().toLowerCase() === opt.toLowerCase();
                  return (
                    <button
                      type="button"
                      key={opt}
                      onClick={() => handleSelectOption(opt)}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-left transition-colors ${
                        isSelected
                          ? 'bg-blue-100/70 text-blue-900 font-semibold'
                          : 'hover:bg-slate-100 text-slate-700'
                      }`}
                    >
                      <span className="font-mono">{opt}</span>
                      <div className="flex items-center gap-1.5">
                        {isPlaced ? (
                          <span className="text-[10px] text-slate-400 bg-slate-200/60 px-1.5 py-0.5 rounded">
                            Placed
                          </span>
                        ) : (
                          <span className="text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded font-medium">
                            Unplaced
                          </span>
                        )}
                        {isSelected && <Check className="w-3.5 h-3.5 text-blue-600" />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Tray Elevation / Height (meters, optional)
            </label>
            <Input
              type="number"
              step="0.1"
              value={elevationInput}
              onChange={(e) => setElevationInput(e.target.value)}
              placeholder="e.g. 3.2"
              className="text-sm font-mono"
            />
            <p className="text-[10px] text-slate-500 mt-1">
              {defaultElevationM !== undefined && !Number.isNaN(defaultElevationM)
                ? `Default tray elevation for ${activeLevel}: ${defaultElevationM} m (leave blank to use default).`
                : `Leave blank to use default elevation for ${activeLevel}.`}
            </p>
          </div>

          <DialogFooter className="mt-4 pt-3 border-t border-slate-200 flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!nodeIdInput.trim()}
              className="bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              Place Node
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
