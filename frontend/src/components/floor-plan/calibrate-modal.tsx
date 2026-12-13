'use client';

import React, { useState, useMemo, useEffect } from 'react';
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
import { Ruler, AlertTriangle, Check } from 'lucide-react';
import { calculatePixelsPerMeter, DistanceUnit, Point } from '@/lib/plan-math';

interface CalibrateModalProps {
  isOpen: boolean;
  onClose: () => void;
  point1: Point | null;
  point2: Point | null;
  existingBranchesCount: number;
  manualBranchesCount: number;
  initialDistanceM?: number;
  onConfirm: (pixelsPerMeter: number, knownDistanceM: number) => void;
}

export function CalibrateModal({
  isOpen,
  onClose,
  point1,
  point2,
  existingBranchesCount,
  manualBranchesCount,
  initialDistanceM,
  onConfirm,
}: CalibrateModalProps) {
  const [distanceInput, setDistanceInput] = useState<string>('5.0');
  const [unit, setUnit] = useState<DistanceUnit>('m');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setUnit('m');
      setDistanceInput(initialDistanceM && initialDistanceM > 0 ? String(initialDistanceM) : '5.0');
      setErrorMsg(null);
    }
  }, [isOpen, initialDistanceM]);

  const pixelDistance = useMemo(() => {
    if (!point1 || !point2) return 0;
    const dx = point2.x - point1.x;
    const dy = point2.y - point1.y;
    return Math.sqrt(dx * dx + dy * dy);
  }, [point1, point2]);

  const previewScale = useMemo(() => {
    const val = parseFloat(distanceInput);
    if (!val || val <= 0 || !point1 || !point2) return null;
    try {
      return calculatePixelsPerMeter(point1, point2, val, unit);
    } catch {
      return null;
    }
  }, [point1, point2, distanceInput, unit]);

  const handleApply = () => {
    setErrorMsg(null);
    if (!point1 || !point2) {
      setErrorMsg('Two calibration points are required.');
      return;
    }

    const val = parseFloat(distanceInput);
    if (isNaN(val) || val <= 0) {
      setErrorMsg('Please enter a positive numeric distance.');
      return;
    }

    try {
      const res = calculatePixelsPerMeter(point1, point2, val, unit);
      const distM = unit === 'mm' ? val / 1000 : val;
      onConfirm(res.pixelsPerMeter, distM);
      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || 'Calibration calculation failed.');
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md p-6">
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold flex items-center gap-2">
            <Ruler className="w-5 h-5 text-indigo-600" />
            Calibrate Floor Plan Scale
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Enter the real-world dimension between the two points you clicked on the drawing.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 my-2">
          {/* Measured pixel line info */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-700 flex justify-between items-center">
            <span>Measured Drawing Distance:</span>
            <span className="font-mono font-semibold text-slate-900 bg-white px-2 py-0.5 rounded border border-slate-200">
              {pixelDistance.toFixed(1)} px
            </span>
          </div>

          {pixelDistance < 20 && (
            <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-2.5 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
              <span>Selected distance is too short (&lt; 20px). Zoom in and pick two points farther apart for accuracy.</span>
            </div>
          )}

          {/* Dimension Input and Unit Toggle */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Known Reference Dimension
            </label>
            <div className="flex gap-2">
              <Input
                type="number"
                step="any"
                min="0.001"
                placeholder="e.g. 5.0"
                value={distanceInput}
                onChange={(e) => setDistanceInput(e.target.value)}
                className="flex-1 font-mono text-sm"
                autoFocus
              />
              <div className="flex rounded-md border border-slate-200 overflow-hidden bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => setUnit('m')}
                  className={`px-3 py-1 text-xs font-semibold rounded ${
                    unit === 'm'
                      ? 'bg-white shadow text-indigo-600 font-bold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Meters (m)
                </button>
                <button
                  type="button"
                  onClick={() => setUnit('mm')}
                  className={`px-3 py-1 text-xs font-semibold rounded ${
                    unit === 'mm'
                      ? 'bg-white shadow text-indigo-600 font-bold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  mm
                </button>
              </div>
            </div>
          </div>

          {/* Calculated Scale Factor Preview */}
          {previewScale && (
            <div className="bg-indigo-50/60 border border-indigo-200 rounded-lg p-3 text-xs text-indigo-900 space-y-1">
              <div className="flex justify-between">
                <span>Calculated Scale:</span>
                <span className="font-mono font-bold">{previewScale.pixelsPerMeter} px / meter</span>
              </div>
              <div className="text-[11px] text-indigo-700">
                1 meter on this drawing will equal ~{previewScale.pixelsPerMeter.toFixed(1)} intrinsic pixels.
              </div>
            </div>
          )}

          {/* Warning if re-calibrating with existing branches */}
          {existingBranchesCount > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-800 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-amber-900">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                Existing Branches on Level ({existingBranchesCount})
              </div>
              <p className="text-[11px] leading-relaxed">
                Applying this new scale will automatically update length calculations for all plan-traced branches on this level.
                {manualBranchesCount > 0 && (
                  <span className="block mt-1 font-medium text-amber-900">
                    {manualBranchesCount} branch(es) with manual table overrides will keep their manually typed lengths.
                  </span>
                )}
              </p>
            </div>
          )}

          {errorMsg && (
            <div className="text-xs text-red-600 font-medium">
              {errorMsg}
            </div>
          )}
        </div>

        <DialogFooter className="mt-4 pt-3 border-t border-slate-200 flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={handleApply}
            disabled={pixelDistance < 20 || !previewScale}
            className="bg-indigo-600 hover:bg-indigo-700 text-white flex items-center gap-1.5"
          >
            <Check className="w-4 h-4" />
            Set Scale
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
