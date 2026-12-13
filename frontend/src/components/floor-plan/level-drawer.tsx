'use client';

import React, { useState } from 'react';
import { Branch, NodeCanvasPosition } from '@/lib/types';
import { Button } from '@/components/ui/button';
import {
  X,
  GitBranch,
  MapPin,
  Trash2,
  ArrowUpCircle,
  Plus,
  Layers,
  ChevronRight,
  Pencil,
} from 'lucide-react';

interface LevelDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  activeLevel: string;
  branches: Branch[];
  nodePositions: Record<string, NodeCanvasPosition>;
  unplacedNodes: string[];
  onSelectNode: (nodeId: string) => void;
  onSelectBranch: (branchId: string) => void;
  onDeleteBranch: (branchId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onEditNode?: (nodeId: string) => void;
  onOpenRiserModal: (nodeId: string) => void;
  onPlaceUnplacedNode: (nodeId: string) => void;
}

export function LevelDrawer({
  isOpen,
  onClose,
  activeLevel,
  branches,
  nodePositions,
  unplacedNodes,
  onSelectNode,
  onSelectBranch,
  onDeleteBranch,
  onDeleteNode,
  onEditNode,
  onOpenRiserModal,
  onPlaceUnplacedNode,
}: LevelDrawerProps) {
  const [activeTab, setActiveTab] = useState<'branches' | 'nodes' | 'unplaced'>('branches');

  if (!isOpen) return null;

  const levelBranches = branches.filter((b) => b.level === activeLevel);
  const levelNodes = Object.entries(nodePositions).filter(
    ([_, pos]) => pos.level === activeLevel
  );

  return (
    <div className="absolute right-0 top-0 bottom-0 w-80 bg-white border-l border-slate-200 shadow-xl z-30 flex flex-col transition-all duration-200">
      {/* Header */}
      <div className="p-3 border-b border-slate-200 flex items-center justify-between bg-slate-50">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-blue-600" />
          <h3 className="font-semibold text-xs text-slate-800">
            {activeLevel} Summary
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-200"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-slate-200 bg-slate-100/70 p-1 text-xs">
        <button
          type="button"
          onClick={() => setActiveTab('branches')}
          className={`flex-1 py-1 px-2 rounded font-medium text-center transition-colors ${
            activeTab === 'branches'
              ? 'bg-white text-blue-600 shadow-xs font-semibold'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Branches ({levelBranches.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('nodes')}
          className={`flex-1 py-1 px-2 rounded font-medium text-center transition-colors ${
            activeTab === 'nodes'
              ? 'bg-white text-blue-600 shadow-xs font-semibold'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Nodes ({levelNodes.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('unplaced')}
          className={`flex-1 py-1 px-2 rounded font-medium text-center transition-colors ${
            activeTab === 'unplaced'
              ? 'bg-white text-blue-600 shadow-xs font-semibold'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Unplaced ({unplacedNodes.length})
        </button>
      </div>

      {/* Tab content */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        {activeTab === 'branches' && (
          <>
            {levelBranches.length === 0 ? (
              <div className="text-center py-8 text-slate-400 text-xs">
                No cable tray runs traced on this level yet. Select &apos;Trace Tray&apos; tool to draw branches between nodes.
              </div>
            ) : (
              levelBranches.map((br, brIdx) => (
                <div
                  key={`${br.branch_id}-${br.node_from}-${br.node_to}-${brIdx}`}
                  onClick={() => onSelectBranch(br.branch_id)}
                  className="p-2.5 rounded-lg border border-slate-200 hover:border-blue-400 bg-white hover:bg-blue-50/30 transition-colors flex items-center justify-between text-xs cursor-pointer group"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-slate-800">{br.branch_id}</span>
                      {br.branch_type === 'vertical' ? (
                        <span className="text-[10px] bg-purple-100 text-purple-800 border border-purple-200 px-1 rounded font-medium">
                          Riser
                        </span>
                      ) : br.is_manual_length ? (
                        <span className="text-[10px] bg-amber-100 text-amber-800 border border-amber-200 px-1 rounded font-medium" title="Manual override in table">
                          Manual
                        </span>
                      ) : (
                        <span className="text-[10px] bg-blue-100 text-blue-800 border border-blue-200 px-1 rounded font-medium" title="Measured from floor plan">
                          Horizontal
                        </span>
                      )}
                    </div>
                    <div className="text-slate-500 font-mono text-[11px]">
                      {br.node_from} &rarr; {br.node_to}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-slate-700">
                      {br.length_m.toFixed(1)}m
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteBranch(br.branch_id);
                      }}
                      className="p-1 text-slate-400 hover:text-red-600 rounded opacity-0 group-hover:opacity-100 transition-opacity"
                      title="Delete branch"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </>
        )}

        {activeTab === 'nodes' && (
          <>
            {levelNodes.length === 0 ? (
              <div className="text-center py-8 text-slate-400 text-xs">
                No nodes placed on this level. Click &apos;Add Node&apos; tool to place equipment nodes on the drawing.
              </div>
            ) : (
              levelNodes.map(([nodeId, pos]) => {
                const connectedCount = levelBranches.filter(
                  (b) => b.node_from === nodeId || b.node_to === nodeId
                ).length;

                return (
                  <div
                    key={nodeId}
                    onClick={() => onSelectNode(nodeId)}
                    className="p-2.5 rounded-lg border border-slate-200 hover:border-blue-400 bg-white hover:bg-blue-50/30 transition-colors flex items-center justify-between text-xs cursor-pointer group"
                  >
                    <div>
                      <div className="flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span className="font-mono font-bold text-slate-800">{nodeId}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono mt-0.5 ml-5">
                        ({Math.round(pos.x)}, {Math.round(pos.y)} px) &bull; {connectedCount} branch{connectedCount !== 1 ? 'es' : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      {onEditNode && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onEditNode(nodeId);
                          }}
                          className="p-1 text-blue-600 hover:bg-blue-50 rounded"
                          title="Edit node tag, elevation, or level"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenRiserModal(nodeId);
                        }}
                        className="p-1 text-purple-600 hover:bg-purple-50 rounded"
                        title="Add Vertical Riser / Drop from this node"
                      >
                        <ArrowUpCircle className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteNode(nodeId);
                        }}
                        className="p-1 text-slate-400 hover:text-red-600 rounded"
                        title="Delete node"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </>
        )}

        {activeTab === 'unplaced' && (
          <>
            {unplacedNodes.length === 0 ? (
              <div className="text-center py-8 text-slate-400 text-xs">
                All cable schedule nodes are placed on drawings!
              </div>
            ) : (
              unplacedNodes.map((nodeId) => (
                <div
                  key={nodeId}
                  className="p-2.5 rounded-lg border border-slate-200 bg-white flex items-center justify-between text-xs"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-medium text-slate-800">{nodeId}</span>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onPlaceUnplacedNode(nodeId)}
                    className="h-7 text-[11px] px-2 text-blue-600 border-blue-200 hover:bg-blue-50 flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    Place on {activeLevel}
                  </Button>
                </div>
              ))
            )}
          </>
        )}
      </div>
    </div>
  );
}
