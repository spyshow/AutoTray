'use client';

import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  Project,
  Branch,
  NodeCanvasPosition,
  LevelPlanMetadata,
  RacewayType,
  ConduitType,
} from '@/lib/types';
import {
  Point,
  calculateDistance,
  calculateBranchLength,
  calculatePolylineLength,
  getPolylineMidpoint,
  applyOrthogonalSnap,
  findNearestNode,
  screenToIntrinsic,
  calculateRotatedCenter,
  calculateLevelBranchBadgeLayouts,
  calculateZoomPan,
  groupLevelEquipmentDrops,
  computeDefaultDropBoxPosition,
  getLastLevelElevation,
  getNextDefaultNodeId,
  resolveNodeLabelOffset,
  mapPointBetweenLevels,
  getOrderedLevels,
  applyLevelOrderAndRenames,
  ManagedLevelItem,
  resolveLevelBranchEndpoints,
  formatBranchBadgeText,
  estimateBranchBadgeWidth,
} from '@/lib/plan-math';
import {
  savePlanBlob,
  getPlanBlob,
  deletePlanBlob,
  renamePlanBlob,
  renamePlanBlobsBatch,
} from '@/lib/plan-storage';
import { renderPdfPageToCanvas, getPdfPageDimensions } from '@/lib/pdf-loader';
import { getNextBranchId, formatBranchCanvasLabel } from '@/lib/utils';
import { FloorPlanToolbar, FloorPlanTool } from './floor-plan-toolbar';
import { CalibrateModal } from './calibrate-modal';
import { NodePlacementPopover } from './node-placement-popover';
import { RiserModal } from './riser-modal';
import { EditNodeModal } from './edit-node-modal';
import { PdfPagePickerModal } from './pdf-page-picker-modal';
import { LevelDrawer } from './level-drawer';
import { ManageLevelsModal } from './manage-levels-modal';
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
import { AlertTriangle, Trash2, Upload, Layers, Plus } from 'lucide-react';

interface FloorPlanViewerProps {
  project: Project;
  onUpdateProject: (updated: Project) => void;
  activeLevel?: string;
  onActiveLevelChange?: (level: string) => void;
}

export function FloorPlanViewer({
  project,
  onUpdateProject,
  activeLevel: propActiveLevel,
  onActiveLevelChange,
}: FloorPlanViewerProps) {
  // Active level state
  const allLevels = useMemo(() => {
    return getOrderedLevels(project.branches, project.floor_plans, project.node_positions);
  }, [project.branches, project.floor_plans, project.node_positions]);

  const [internalLevel, setInternalLevel] = useState<string>(allLevels[0] || 'Level 1');
  const activeLevel = propActiveLevel || internalLevel;

  const setActiveLevel = (lvl: string) => {
    if (onActiveLevelChange) onActiveLevelChange(lvl);
    setInternalLevel(lvl);
  };

  // Active level metadata
  const currentLevelPlan: LevelPlanMetadata | undefined = project.floor_plans?.[activeLevel];
  const rotation = currentLevelPlan?.rotation || 0;

  // Tool selection
  const [activeTool, setActiveTool] = useState<FloorPlanTool>('select');

  // Viewport Pan & Zoom
  const [pan, setPan] = useState<Point>({ x: 50, y: 50 });
  const [zoom, setZoom] = useState<number>(1.0);
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<Point>({ x: 0, y: 0 });

  // Synchronized refs to avoid stale closures during rapid wheel events and mouse events
  const panRef = useRef<Point>(pan);
  const zoomRef = useRef<number>(zoom);

  useEffect(() => {
    panRef.current = pan;
  }, [pan]);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  // Canvas & container refs
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Background drawing dimensions - initialized from stored plan metadata if available
  const [drawingSize, setDrawingSize] = useState<{ width: number; height: number }>(() => ({
    width: currentLevelPlan?.imageWidth || 2000,
    height: currentLevelPlan?.imageHeight || 1500,
  }));

  // Synchronize drawingSize whenever currentLevelPlan metadata provides dimensions
  useEffect(() => {
    if (currentLevelPlan?.imageWidth && currentLevelPlan?.imageHeight) {
      setDrawingSize((prev) => {
        if (
          prev.width === currentLevelPlan.imageWidth &&
          prev.height === currentLevelPlan.imageHeight
        ) {
          return prev;
        }
        return {
          width: currentLevelPlan.imageWidth!,
          height: currentLevelPlan.imageHeight!,
        };
      });
    }
  }, [currentLevelPlan?.imageWidth, currentLevelPlan?.imageHeight]);

  // Cached plan binary in memory
  const [currentPlanBuffer, setCurrentPlanBuffer] = useState<ArrayBuffer | null>(null);
  const [isPdfPlan, setIsPdfPlan] = useState(false);

  // Calibration state
  const [calibPoint1, setCalibPoint1] = useState<Point | null>(null);
  const [calibPoint2, setCalibPoint2] = useState<Point | null>(null);
  const [isCalibrateModalOpen, setIsCalibrateModalOpen] = useState(false);

  // Branch tracing state
  const [traceStartNode, setTraceStartNode] = useState<string | null>(null);
  const [traceWaypoints, setTraceWaypoints] = useState<Point[]>([]);
  const traceStartNodeRef = useRef<string | null>(null);
  const traceWaypointsRef = useRef<Point[]>([]);
  const [mousePos, setMousePos] = useState<Point>({ x: 0, y: 0 });
  const [isShiftPressed, setIsShiftPressed] = useState(false);

  useEffect(() => {
    traceStartNodeRef.current = traceStartNode;
  }, [traceStartNode]);

  useEffect(() => {
    traceWaypointsRef.current = traceWaypoints;
  }, [traceWaypoints]);

  // Reset tracing state when switching tools
  useEffect(() => {
    if (activeTool !== 'trace_branch') {
      setTraceStartNode(null);
      setTraceWaypoints([]);
    }
  }, [activeTool]);

  // Always reset transient tracing & calibration points when switching elevation levels
  useEffect(() => {
    setTraceStartNode(null);
    setTraceWaypoints([]);
    setCalibPoint1(null);
    setCalibPoint2(null);
  }, [activeLevel]);

  // Node placement state
  const [placementPoint, setPlacementPoint] = useState<Point | null>(null);
  const [isPlacementModalOpen, setIsPlacementModalOpen] = useState(false);
  const [placementNodeIdOverride, setPlacementNodeIdOverride] = useState<string | null>(null);
  const [lastAddedNodeId, setLastAddedNodeId] = useState<string | null>(null);

  // Vertical Riser modal state
  const [riserSourceNode, setRiserSourceNode] = useState<string | null>(null);
  const [isRiserModalOpen, setIsRiserModalOpen] = useState(false);

  // Branch tracing raceway mode (Cable Tray vs Conduit)
  const [traceRacewayType, setTraceRacewayType] = useState<RacewayType>('tray');
  const [traceConduitType, setTraceConduitType] = useState<ConduitType>(
    project.parameters.default_conduit_type || 'EMT'
  );

  useEffect(() => {
    if (project.parameters.default_conduit_type) {
      setTraceConduitType(project.parameters.default_conduit_type);
    }
  }, [project.parameters.default_conduit_type]);

  // PDF Page Picker state
  const [isPagePickerOpen, setIsPagePickerOpen] = useState(false);

  // Manage Levels modal state
  const [isManageLevelsOpen, setIsManageLevelsOpen] = useState(false);

  // Add New Level modal state
  const [isAddLevelOpen, setIsAddLevelOpen] = useState(false);
  const [newLevelName, setNewLevelName] = useState('');
  const [newLevelElevation, setNewLevelElevation] = useState('');
  const [addLevelError, setAddLevelError] = useState<string | null>(null);

  // Drawer & selection state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);

  // Node Dragging & Editing state
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [draggingNodeLabelId, setDraggingNodeLabelId] = useState<string | null>(null);
  const [draggingBranchBadgeId, setDraggingBranchBadgeId] = useState<string | null>(null);
  const [draggingDropGroupParentId, setDraggingDropGroupParentId] = useState<string | null>(null);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const nodeMouseDownPosRef = useRef<Point>({ x: 0, y: 0 });
  const branchBadgeMouseDownPosRef = useRef<Point>({ x: 0, y: 0 });
  const handleRotateRef = useRef<() => void>(() => {});

  // Cascade delete dialog
  const [cascadeNodeToDelete, setCascadeNodeToDelete] = useState<string | null>(null);

  // Helper to convert screen mouse coords to intrinsic drawing coordinates (accounting for rotation)
  const getIntrinsicPoint = useCallback(
    (clientX: number, clientY: number): Point => {
      if (!containerRef.current) return { x: 0, y: 0 };
      const rect = containerRef.current.getBoundingClientRect();
      const screenPt: Point = {
        x: clientX - rect.left,
        y: clientY - rect.top,
      };
      return screenToIntrinsic(screenPt, panRef.current, zoomRef.current, rotation);
    },
    [rotation]
  );

  // Load plan binary from IndexedDB when level or project changes
  useEffect(() => {
    let isCancelled = false;

    async function loadLevelPlan() {
      if (!project.id || project.id === 'PRJ_DEFAULT') return;
      try {
        const record = await getPlanBlob(project.id, activeLevel);
        if (isCancelled) return;

        if (record && record.blob) {
          let buffer: ArrayBuffer;
          if (record.blob instanceof ArrayBuffer) {
            buffer = record.blob;
          } else {
            buffer = await (record.blob as Blob).arrayBuffer();
          }
          if (isCancelled) return;

          const isPdf = record.mimeType === 'application/pdf' || record.id.endsWith('.pdf');
          setIsPdfPlan(isPdf);
          setCurrentPlanBuffer(buffer);
        } else {
          // No plan stored for this level
          setCurrentPlanBuffer(null);
          setIsPdfPlan(false);
          if (canvasRef.current) {
            const ctx = canvasRef.current.getContext('2d');
            ctx?.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
          }
        }
      } catch (err) {
        console.error('Failed to load level floor plan from IndexedDB:', err);
      }
    }

    loadLevelPlan();
    return () => {
      isCancelled = true;
    };
  }, [project.id, activeLevel]);

  // Dedicated paint effect: paints PDF or Image onto canvas reliably without wiping
  const currentRenderTaskRef = useRef<any>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !currentPlanBuffer) return;

    let isCancelled = false;

    async function paintCanvas() {
      try {
        if (isPdfPlan) {
          const pageNum = currentLevelPlan?.pageNumber || 1;
          const dims = await getPdfPageDimensions(currentPlanBuffer!, pageNum, 1.2);
          if (isCancelled) return;

          // If React hasn't set the canvas dimensions to match viewport yet, update drawingSize first.
          // This ensures canvas.width/height is updated by React in the DOM before we paint,
          // so React will NOT touch canvas.width after painting and wipe the canvas!
          if (drawingSize.width !== dims.width || drawingSize.height !== dims.height) {
            setDrawingSize(dims);
            return;
          }

          if (!canvasRef.current || isCancelled) return;
          const curCanvas = canvasRef.current;

          // Cancel any running render task on this canvas before starting a new one
          if (currentRenderTaskRef.current) {
            try {
              currentRenderTaskRef.current.cancel();
            } catch (_) {}
            currentRenderTaskRef.current = null;
          }

          await renderPdfPageToCanvas(
            currentPlanBuffer!,
            pageNum,
            curCanvas,
            1.2,
            (task) => {
              currentRenderTaskRef.current = task;
            }
          );

          currentRenderTaskRef.current = null;
        } else {
          // Raster image
          const blob = new Blob([currentPlanBuffer!]);
          const url = URL.createObjectURL(blob);
          const img = new Image();
          img.onload = () => {
            if (isCancelled || !canvasRef.current) {
              URL.revokeObjectURL(url);
              return;
            }
            if (drawingSize.width !== img.naturalWidth || drawingSize.height !== img.naturalHeight) {
              setDrawingSize({ width: img.naturalWidth, height: img.naturalHeight });
              URL.revokeObjectURL(url);
              return;
            }
            const curCanvas = canvasRef.current;
            if (curCanvas.width !== img.naturalWidth) curCanvas.width = img.naturalWidth;
            if (curCanvas.height !== img.naturalHeight) curCanvas.height = img.naturalHeight;
            const ctx = curCanvas.getContext('2d');
            ctx?.drawImage(img, 0, 0);
            URL.revokeObjectURL(url);
          };
          img.onerror = () => {
            URL.revokeObjectURL(url);
          };
          img.src = url;
        }
      } catch (err: any) {
        if (err?.name === 'RenderingCancelledException') {
          return;
        }
        console.error('Error painting floor plan to canvas:', err);
      }
    }

    paintCanvas();

    return () => {
      isCancelled = true;
      if (currentRenderTaskRef.current) {
        try {
          currentRenderTaskRef.current.cancel();
        } catch (_) {}
        currentRenderTaskRef.current = null;
      }
    };
  }, [
    currentPlanBuffer,
    isPdfPlan,
    currentLevelPlan?.pageNumber,
    drawingSize.width,
    drawingSize.height,
  ]);

  // Keyboard shortcuts (Escape, Shift, V, C, N, T)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setIsShiftPressed(true);
      if (e.key === 'Escape') {
        if (traceWaypointsRef.current.length > 0) {
          setTraceWaypoints((prev) => prev.slice(0, -1));
        } else {
          setTraceStartNode(null);
          setTraceWaypoints([]);
          setCalibPoint1(null);
          setCalibPoint2(null);
          setActiveTool('select');
        }
      }
      if (e.key === 'Backspace' && traceStartNodeRef.current && traceWaypointsRef.current.length > 0) {
        e.preventDefault();
        setTraceWaypoints((prev) => prev.slice(0, -1));
      }
      if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl?.tagName === 'INPUT' ||
        activeEl?.tagName === 'TEXTAREA' ||
        activeEl?.tagName === 'SELECT' ||
        activeEl?.isContentEditable
      ) {
        return;
      }
      if (e.key === 'v' || e.key === 'V') setActiveTool('select');
      if (e.key === 'c' || e.key === 'C') setActiveTool('calibrate');
      if (e.key === 'o' || e.key === 'O') setActiveTool('set_origin');
      if (e.key === 'n' || e.key === 'N') setActiveTool('add_node');
      if (e.key === 't' || e.key === 'T') setActiveTool('trace_branch');
      if (e.key === 'r' || e.key === 'R') handleRotateRef.current();
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setIsShiftPressed(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, []);

  // Ensure drag/pan state clears even if mouseup happens outside the viewport container
  useEffect(() => {
    const isAnyDragging =
      isPanning ||
      Boolean(draggingNodeId) ||
      Boolean(draggingNodeLabelId) ||
      Boolean(draggingBranchBadgeId) ||
      Boolean(draggingDropGroupParentId);
    if (!isAnyDragging) return;

    const handleWindowMouseUp = () => {
      setIsPanning(false);
      setDraggingNodeId(null);
      setDraggingNodeLabelId(null);
      setDraggingBranchBadgeId(null);
      setDraggingDropGroupParentId(null);
    };

    window.addEventListener('mouseup', handleWindowMouseUp);
    return () => window.removeEventListener('mouseup', handleWindowMouseUp);
  }, [
    isPanning,
    draggingNodeId,
    draggingNodeLabelId,
    draggingBranchBadgeId,
    draggingDropGroupParentId,
  ]);

  // Handle plan file upload
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const buffer = await file.arrayBuffer();
      const mimeType = file.type || (file.name.endsWith('.pdf') ? 'application/pdf' : 'image/png');
      const isPdf = mimeType === 'application/pdf' || file.name.endsWith('.pdf');

      await savePlanBlob(project.id, activeLevel, buffer, mimeType);
      setCurrentPlanBuffer(buffer);
      setIsPdfPlan(isPdf);

      let dims = { width: 2400, height: 1800 };
      if (isPdf) {
        dims = await getPdfPageDimensions(buffer, 1, 1.2);
      } else {
        const blob = new Blob([buffer], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        await new Promise<void>((resolve) => {
          img.onload = () => {
            dims = { width: img.naturalWidth, height: img.naturalHeight };
            URL.revokeObjectURL(url);
            resolve();
          };
          img.onerror = () => {
            URL.revokeObjectURL(url);
            resolve();
          };
          img.src = url;
        });
      }
      const dimensionsChanged =
        Boolean(currentLevelPlan?.imageWidth && currentLevelPlan?.imageHeight) &&
        (currentLevelPlan!.imageWidth !== dims.width || currentLevelPlan!.imageHeight !== dims.height);
      setDrawingSize(dims);

      // Update project metadata while preserving existing level settings (defaultElevationM, order, origin, rotation)
      const updatedPlans: Record<string, LevelPlanMetadata> = {
        ...(project.floor_plans || {}),
        [activeLevel]: {
          ...(currentLevelPlan || {}),
          level: activeLevel,
          fileName: file.name,
          pageNumber: 1,
          pixelsPerMeter: currentLevelPlan?.pixelsPerMeter || 0,
          knownDistanceM: currentLevelPlan?.knownDistanceM || 0,
          imageWidth: dims.width,
          imageHeight: dims.height,
          calibrationPoints: dimensionsChanged ? undefined : currentLevelPlan?.calibrationPoints,
          order: currentLevelPlan?.order,
        },
      };

      onUpdateProject({
        ...project,
        floor_plans: updatedPlans,
      });

      // If multi-page PDF, prompt sheet picker modal
      if (isPdf) {
        setIsPagePickerOpen(true);
      }
    } catch (err) {
      console.error('Error uploading floor plan file:', err);
      alert('Failed to process uploaded floor plan. Please ensure it is a valid PDF or image file.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Zoom centered at an arbitrary screen anchor (e.g. mouse cursor or viewport center)
  const zoomAtPoint = useCallback((screenX: number, screenY: number, factor: number) => {
    const currentZoom = zoomRef.current;
    const currentPan = panRef.current;
    const newZoom = Math.min(Math.max(currentZoom * factor, 0.15), 5.0);
    if (newZoom === currentZoom) return;

    const nextPan = calculateZoomPan({ x: screenX, y: screenY }, currentPan, currentZoom, newZoom);

    zoomRef.current = newZoom;
    panRef.current = nextPan;
    setZoom(newZoom);
    setPan(nextPan);
  }, []);

  // Native non-passive wheel zoom centered on cursor to prevent window / page scrolling
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const rect = container.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      let factor: number;
      if (e.ctrlKey) {
        // Trackpad pinch-to-zoom
        factor = Math.exp(-e.deltaY * 0.01);
      } else {
        // Standard mouse wheel
        factor = e.deltaY < 0 ? 1.15 : 0.87;
      }

      zoomAtPoint(mouseX, mouseY, factor);
    };

    container.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      container.removeEventListener('wheel', onWheel);
    };
  }, [zoomAtPoint]);

  // Page Rotation (+90 degrees clockwise)
  const handleRotate = useCallback(() => {
    const nextRotation = (((rotation + 90) % 360) as 0 | 90 | 180 | 270);
    const updatedPlans: Record<string, LevelPlanMetadata> = {
      ...(project.floor_plans || {}),
      [activeLevel]: {
        ...(currentLevelPlan || {
          level: activeLevel,
          fileName: 'floor_plan',
          pageNumber: 1,
          pixelsPerMeter: 0,
          knownDistanceM: 0,
          imageWidth: drawingSize.width,
          imageHeight: drawingSize.height,
        }),
        rotation: nextRotation,
      },
    };

    // Calculate center offset so drawing center stays stationary on screen
    const cCurr = calculateRotatedCenter(drawingSize.width, drawingSize.height, rotation);
    const cNext = calculateRotatedCenter(drawingSize.width, drawingSize.height, nextRotation);
    const nextPan = {
      x: panRef.current.x - (cNext.x - cCurr.x) * zoomRef.current,
      y: panRef.current.y - (cNext.y - cCurr.y) * zoomRef.current,
    };
    panRef.current = nextPan;
    setPan(nextPan);

    onUpdateProject({
      ...project,
      floor_plans: updatedPlans,
    });
  }, [rotation, project, activeLevel, currentLevelPlan, drawingSize, onUpdateProject]);

  useEffect(() => {
    handleRotateRef.current = handleRotate;
  }, [handleRotate]);

  // Zoom controls
  const handleZoomIn = useCallback(() => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    zoomAtPoint(rect.width / 2, rect.height / 2, 1.25);
  }, [zoomAtPoint]);

  const handleZoomOut = useCallback(() => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    zoomAtPoint(rect.width / 2, rect.height / 2, 0.8);
  }, [zoomAtPoint]);

  const handleZoomFit = useCallback(() => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const isSideways = rotation === 90 || rotation === 270;
    const effectiveW = isSideways ? drawingSize.height : drawingSize.width;
    const effectiveH = isSideways ? drawingSize.width : drawingSize.height;
    const scaleX = (rect.width - 40) / effectiveW;
    const scaleY = (rect.height - 40) / effectiveH;
    const fitZoom = Math.min(Math.max(Math.min(scaleX, scaleY), 0.15), 2.0);
    const c = calculateRotatedCenter(drawingSize.width, drawingSize.height, rotation);
    const nextPan = {
      x: rect.width / 2 - c.x * fitZoom,
      y: rect.height / 2 - c.y * fitZoom,
    };
    zoomRef.current = fitZoom;
    panRef.current = nextPan;
    setZoom(fitZoom);
    setPan(nextPan);
  }, [rotation, drawingSize]);

  // Extract all nodes available in project
  const { availableOptions, alreadyPlacedNodes, unplacedNodes } = useMemo(() => {
    const allSet = new Set<string>();
    const placedSet = new Set<string>();

    project.cables.forEach((c) => {
      if (c.source_node?.trim()) allSet.add(c.source_node.trim());
      if (c.dest_node?.trim()) allSet.add(c.dest_node.trim());
    });

    project.branches.forEach((b) => {
      if (b.node_from?.trim()) allSet.add(b.node_from.trim());
      if (b.node_to?.trim()) allSet.add(b.node_to.trim());
    });

    if (project.node_positions) {
      Object.keys(project.node_positions).forEach((n) => {
        allSet.add(n);
        placedSet.add(n);
      });
    }

    const unplaced = Array.from(allSet).filter((n) => !placedSet.has(n));

    return {
      availableOptions: Array.from(allSet).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
      ),
      alreadyPlacedNodes: placedSet,
      unplacedNodes: unplaced.sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
      ),
    };
  }, [project.cables, project.branches, project.node_positions]);

  // Compute default sequential node identifier from last added node + 1
  const defaultNextNodeId = useMemo(
    () =>
      getNextDefaultNodeId(
        project.node_positions,
        activeLevel,
        currentLevelPlan?.lastAddedNodeId || lastAddedNodeId || undefined
      ),
    [project.node_positions, activeLevel, currentLevelPlan?.lastAddedNodeId, lastAddedNodeId]
  );

  const defaultLevelElevation = useMemo(
    () =>
      getLastLevelElevation(
        project.node_positions,
        activeLevel,
        currentLevelPlan?.defaultElevationM
      ),
    [project.node_positions, activeLevel, currentLevelPlan?.defaultElevationM]
  );

  // Snap target under cursor in trace mode
  const snappedNodeUnderMouse = useMemo(() => {
    if (activeTool !== 'trace_branch' || !project.node_positions) return null;
    return findNearestNode(mousePos, project.node_positions, activeLevel, 20);
  }, [activeTool, mousePos, project.node_positions, activeLevel]);

  // Handle Mouse Down on Canvas Container
  const handleMouseDown = (e: React.MouseEvent) => {
    // Middle click or Alt/Space held or select tool background click -> Pan
    if (
      e.button === 1 ||
      (e.button === 0 &&
        activeTool === 'select' &&
        !draggingNodeId &&
        !draggingNodeLabelId &&
        !draggingBranchBadgeId &&
        !draggingDropGroupParentId)
    ) {
      setIsPanning(true);
      panStartRef.current = { x: e.clientX - panRef.current.x, y: e.clientY - panRef.current.y };
      return;
    }

    const intrinsic = getIntrinsicPoint(e.clientX, e.clientY);

    // Calibrate tool click
    if (e.button === 0 && activeTool === 'calibrate') {
      if (!calibPoint1) {
        setCalibPoint1(intrinsic);
      } else {
        setCalibPoint2(intrinsic);
        setIsCalibrateModalOpen(true);
      }
      return;
    }

    // Set Reference Origin tool click
    if (e.button === 0 && activeTool === 'set_origin') {
      handleSetReferenceOrigin(intrinsic);
      return;
    }

    // Add node tool click
    if (e.button === 0 && activeTool === 'add_node') {
      setPlacementNodeIdOverride(null);
      setPlacementPoint(intrinsic);
      setIsPlacementModalOpen(true);
      return;
    }

    // Trace branch tool click on canvas (add bend waypoint or complete to snapped node)
    if (e.button === 0 && activeTool === 'trace_branch') {
      if (!traceStartNode) {
        if (snappedNodeUnderMouse) {
          setTraceStartNode(snappedNodeUnderMouse);
          setTraceWaypoints([]);
        }
        return;
      }

      // If user clicked while snapped to a target node, complete the branch!
      if (
        snappedNodeUnderMouse &&
        (snappedNodeUnderMouse !== traceStartNode || traceWaypoints.length > 0)
      ) {
        createTracedBranch(traceStartNode, snappedNodeUnderMouse, traceWaypoints);
        setTraceStartNode(null);
        setTraceWaypoints([]);
        return;
      }

      // Otherwise, commit an intermediate bend waypoint!
      if (traceEndPoint) {
        setTraceWaypoints((prev) => [...prev, traceEndPoint]);
      }
      return;
    }
  };

  // Handle Mouse Move
  const handleMouseMove = (e: React.MouseEvent) => {
    if (isPanning) {
      const nextPan = {
        x: e.clientX - panStartRef.current.x,
        y: e.clientY - panStartRef.current.y,
      };
      panRef.current = nextPan;
      setPan(nextPan);
      return;
    }

    const intrinsic = getIntrinsicPoint(e.clientX, e.clientY);
    setMousePos(intrinsic);

    // Node Label dragging (independently repositions node tag with leader line)
    if (draggingNodeLabelId && project.node_positions) {
      const movedPx = Math.hypot(
        e.clientX - nodeMouseDownPosRef.current.x,
        e.clientY - nodeMouseDownPosRef.current.y
      );
      if (movedPx < 4) return;
      const existing = project.node_positions[draggingNodeLabelId];
      if (existing) {
        const labelW = Math.max(34, draggingNodeLabelId.length * 6.5 + 8);
        const nextOffset = resolveNodeLabelOffset(
          {
            x: intrinsic.x - existing.x,
            y: intrinsic.y - existing.y,
          },
          rotation,
          labelW
        );
        onUpdateProject({
          ...project,
          node_positions: {
            ...project.node_positions,
            [draggingNodeLabelId]: {
              ...existing,
              label_offset: nextOffset,
            },
          },
        });
      }
      return;
    }

    // Branch/Riser Pill Badge dragging
    if (draggingBranchBadgeId && project.node_positions) {
      const updatedBranches = project.branches.map((b) => {
        if (b.branch_id !== draggingBranchBadgeId || b.level !== activeLevel) return b;
        const posA = project.node_positions![b.node_from];
        const posB = project.node_positions![b.node_to];
        if (!posA || !posB) return b;
        const pts = b.waypoints && b.waypoints.length > 0 ? [posA, ...b.waypoints, posB] : [posA, posB];
        const { point: midPt } = getPolylineMidpoint(pts);
        return {
          ...b,
          badge_offset: {
            x: Math.round(intrinsic.x - midPt.x),
            y: Math.round(intrinsic.y - midPt.y),
          },
        };
      });
      onUpdateProject({
        ...project,
        branches: updatedBranches,
      });
      return;
    }

    // Rectangular Equipment Drop Group dragging
    if (draggingDropGroupParentId && project.node_positions) {
      const grouping = groupLevelEquipmentDrops(
        project.node_positions,
        project.branches,
        activeLevel,
        { drawingSize, rotation }
      );
      const grp = grouping.groups.find((g) => g.parentNodeId === draggingDropGroupParentId);
      if (grp) {
        const updatedPositions = { ...project.node_positions };
        const nextX = Math.round(intrinsic.x);
        const nextY = Math.round(intrinsic.y);
        grp.drops.forEach((d) => {
          const existing = updatedPositions[d.nodeId];
          if (existing) {
            updatedPositions[d.nodeId] = {
              ...existing,
              x: nextX,
              y: nextY,
              parent_node_id: draggingDropGroupParentId,
            };
          }
        });
        onUpdateProject({
          ...project,
          node_positions: updatedPositions,
        });
      }
      return;
    }

    // Node dragging
    if (draggingNodeId && project.node_positions) {
      const existing = project.node_positions[draggingNodeId];
      if (existing) {
        const updatedPositions = {
          ...project.node_positions,
          [draggingNodeId]: {
            ...existing,
            x: Math.round(intrinsic.x),
            y: Math.round(intrinsic.y),
          },
        };

        // Recalculate connected branches that do not have manual length override
        const ppm = currentLevelPlan?.pixelsPerMeter || 0;
        const updatedBranches = project.branches.map((b) => {
          if (b.level !== activeLevel || b.branch_type === 'vertical' || b.is_manual_length) {
            return b;
          }
          if (b.node_from === draggingNodeId || b.node_to === draggingNodeId) {
            const pFrom = updatedPositions[b.node_from];
            const pTo = updatedPositions[b.node_to];
            if (pFrom && pTo && ppm > 0) {
              const points = [pFrom, ...(b.waypoints || []), pTo];
              const newLen = calculatePolylineLength(points, ppm);
              return { ...b, length_m: newLen };
            }
          }
          return b;
        });

        onUpdateProject({
          ...project,
          branches: updatedBranches,
          node_positions: updatedPositions,
        });
      }
    }
  };

  // Handle Mouse Up
  const handleMouseUp = () => {
    setIsPanning(false);
    setDraggingNodeId(null);
    setDraggingNodeLabelId(null);
    setDraggingBranchBadgeId(null);
    setDraggingDropGroupParentId(null);
  };

  // Node Click Handlers
  const handleNodeClick = (nodeId: string, e: React.MouseEvent) => {
    e.stopPropagation();

    // In Select tool: check drag threshold then select node and open edit modal
    if (activeTool === 'select') {
      const distMoved = Math.hypot(
        e.clientX - nodeMouseDownPosRef.current.x,
        e.clientY - nodeMouseDownPosRef.current.y
      );
      if (distMoved >= 6) {
        // Drag action completed, do not open edit modal
        return;
      }
      setSelectedNodeId(nodeId);
      setSelectedBranchId(null);
      setEditingNodeId(nodeId);
      return;
    }

    // In Trace Branch tool:
    if (activeTool === 'trace_branch') {
      if (!traceStartNode) {
        // Start branch from this node immediately!
        setTraceStartNode(nodeId);
        setTraceWaypoints([]);
      } else if (traceStartNode !== nodeId || traceWaypoints.length > 0) {
        // Complete branch between start node and target node!
        createTracedBranch(traceStartNode, nodeId, traceWaypoints);
        setTraceStartNode(null);
        setTraceWaypoints([]);
      }
    }
  };

  // Create a traced branch between two nodes with optional intermediate polyline waypoints
  const createTracedBranch = (nodeA: string, nodeB: string, waypoints: Point[] = []) => {
    const posA = project.node_positions?.[nodeA];
    const posB = project.node_positions?.[nodeB];
    if (!posA || !posB) return;

    // Propose default branch ID formatted as BR_<Level>_<Serial> (e.g. BR_L0_33)
    const nextBranchId = getNextBranchId(project.branches, activeLevel);

    // Calculate length in meters across all polyline segments
    const ppm = currentLevelPlan?.pixelsPerMeter || 0;
    const points = [posA, ...waypoints, posB];
    const lenM = ppm > 0 ? calculatePolylineLength(points, ppm) : 5.0;

    const newBranch: Branch = {
      branch_id: nextBranchId,
      node_from: nodeA,
      node_to: nodeB,
      level: activeLevel,
      branch_type: 'horizontal',
      raceway_type: traceRacewayType,
      conduit_type: traceRacewayType === 'conduit' ? traceConduitType : undefined,
      length_m: Math.max(lenM, 0.5),
      tray_height_mm: project.parameters.default_tray_height_mm || 60,
      is_manual_length: false,
      waypoints: waypoints.length > 0 ? waypoints : undefined,
    };

    onUpdateProject({
      ...project,
      branches: [...project.branches, newBranch],
    });
  };

  // Confirm scale calibration
  const handleConfirmScale = (ppm: number, knownDistanceM: number) => {
    const resolvedCalibPoints: [Point, Point] | undefined =
      calibPoint1 && calibPoint2
        ? [calibPoint1, calibPoint2]
        : currentLevelPlan?.calibrationPoints;

    const updatedPlans: Record<string, LevelPlanMetadata> = {
      ...(project.floor_plans || {}),
      [activeLevel]: {
        ...(currentLevelPlan || {}),
        level: activeLevel,
        fileName: currentLevelPlan?.fileName || 'floor_plan',
        pageNumber: currentLevelPlan?.pageNumber || 1,
        pixelsPerMeter: ppm,
        knownDistanceM: knownDistanceM,
        imageWidth: drawingSize.width,
        imageHeight: drawingSize.height,
        calibrationPoints: resolvedCalibPoints,
      },
    };

    // Recalculate existing branches on this level unless they have manual length override
    const positions = project.node_positions || {};
    const updatedBranches = project.branches.map((b) => {
      if (b.level !== activeLevel || b.branch_type === 'vertical' || b.is_manual_length) {
        return b;
      }
      const p1 = positions[b.node_from];
      const p2 = positions[b.node_to];
      if (p1 && p2) {
        const points = [p1, ...(b.waypoints || []), p2];
        return {
          ...b,
          length_m: calculatePolylineLength(points, ppm),
        };
      }
      return b;
    });

    onUpdateProject({
      ...project,
      floor_plans: updatedPlans,
      branches: updatedBranches,
    });

    setCalibPoint1(null);
    setCalibPoint2(null);
    setActiveTool('select');
  };

  // Set shared Reference Origin (e.g. Grid A-1) for cross-level riser alignment
  const handleSetReferenceOrigin = (pt: Point) => {
    const origin = { x: Math.round(pt.x), y: Math.round(pt.y) };
    const updatedPlans: Record<string, LevelPlanMetadata> = {
      ...(project.floor_plans || {}),
      [activeLevel]: {
        ...(currentLevelPlan || {
          level: activeLevel,
          fileName: 'floor_plan',
          pageNumber: 1,
          pixelsPerMeter: 0,
          knownDistanceM: 0,
          imageWidth: drawingSize.width,
          imageHeight: drawingSize.height,
        }),
        referenceOrigin: origin,
      },
    };

    const updatedPositions: Record<string, NodeCanvasPosition> = {
      ...(project.node_positions || {}),
    };
    const movedTargetNodes = new Set<string>();

    project.branches.forEach((b) => {
      if (b.branch_type !== 'vertical') return;
      const posFrom = updatedPositions[b.node_from];
      const posTo = updatedPositions[b.node_to];
      if (!posFrom || !posTo || posFrom.level === posTo.level) return;
      if (posFrom.level !== activeLevel && posTo.level !== activeLevel) return;

      const sourcePlan = updatedPlans[posFrom.level];
      const targetPlan = updatedPlans[posTo.level];
      if (!sourcePlan?.referenceOrigin || !targetPlan?.referenceOrigin) return;

      const aligned = mapPointBetweenLevels(posFrom, sourcePlan, targetPlan);
      updatedPositions[b.node_to] = {
        ...posTo,
        x: aligned.x,
        y: aligned.y,
      };
      movedTargetNodes.add(b.node_to);
    });

    const updatedBranches =
      movedTargetNodes.size > 0
        ? project.branches.map((b) => {
            if (b.branch_type === 'vertical' || b.is_manual_length) return b;
            if (!movedTargetNodes.has(b.node_from) && !movedTargetNodes.has(b.node_to)) {
              return b;
            }
            const levelPpm = updatedPlans[b.level]?.pixelsPerMeter || 0;
            if (levelPpm <= 0) return b;
            const p1 = updatedPositions[b.node_from];
            const p2 = updatedPositions[b.node_to];
            if (!p1 || !p2) return b;
            const points = [p1, ...(b.waypoints || []), p2];
            return {
              ...b,
              length_m: calculatePolylineLength(points, levelPpm),
            };
          })
        : project.branches;

    onUpdateProject({
      ...project,
      floor_plans: updatedPlans,
      node_positions: updatedPositions,
      branches: updatedBranches,
    });

    setActiveTool('select');
  };

  // Confirm Node Placement
  const handleConfirmNodePlacement = (nodeId: string, pt: Point, elevationM?: number) => {
    const resolvedElevation =
      elevationM !== undefined && !Number.isNaN(elevationM)
        ? elevationM
        : defaultLevelElevation;

    const updatedPositions: Record<string, NodeCanvasPosition> = {
      ...(project.node_positions || {}),
    };
    delete updatedPositions[nodeId];
    updatedPositions[nodeId] = {
      x: Math.round(pt.x),
      y: Math.round(pt.y),
      level: activeLevel,
      elevation_m: resolvedElevation,
    };

    const updatedPlans: Record<string, LevelPlanMetadata> = {
      ...(project.floor_plans || {}),
      [activeLevel]: {
        ...(currentLevelPlan || {
          level: activeLevel,
          fileName: '',
          pageNumber: 1,
          pixelsPerMeter: 0,
          knownDistanceM: 0,
          imageWidth: drawingSize.width,
          imageHeight: drawingSize.height,
        }),
        lastAddedNodeId: nodeId,
        defaultElevationM:
          elevationM !== undefined && !Number.isNaN(elevationM)
            ? elevationM
            : currentLevelPlan?.defaultElevationM ?? resolvedElevation,
      },
    };

    setLastAddedNodeId(nodeId);

    onUpdateProject({
      ...project,
      node_positions: updatedPositions,
      floor_plans: updatedPlans,
    });

    setPlacementPoint(null);
    setIsPlacementModalOpen(false);
  };

  // Confirm Vertical Riser / Equipment Drop (Single or Multiple Drop Endpoints)
  const handleConfirmRiser = (payload: {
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
  }) => {
    const targetNodes =
      payload.targetNodes && payload.targetNodes.length > 0
        ? payload.targetNodes
        : [payload.targetNode];

    const isSameLevelDrop = payload.targetLevel === activeLevel;
    const runningBranches: Branch[] = [...project.branches];
    const updatedPositions: Record<string, NodeCanvasPosition> = {
      ...(project.node_positions || {}),
    };

    targetNodes.forEach((tNode, idx) => {
      // Check if a vertical branch between sourceNode and tNode already exists on activeLevel
      const alreadyConnected = runningBranches.some(
        (b) =>
          b.level === activeLevel &&
          b.branch_type === 'vertical' &&
          ((b.node_from === payload.sourceNode && b.node_to === tNode) ||
            (b.node_from === tNode && b.node_to === payload.sourceNode))
      );

      if (!alreadyConnected) {
        const bId =
          idx === 0 && payload.branchId
            ? payload.branchId
            : getNextBranchId(runningBranches, activeLevel);
        runningBranches.push({
          branch_id: bId,
          node_from: payload.sourceNode,
          node_to: tNode,
          level: activeLevel,
          branch_type: 'vertical',
          raceway_type: payload.racewayType || 'tray',
          conduit_type:
            (payload.racewayType || 'tray') === 'conduit'
              ? payload.conduitType || project.parameters.default_conduit_type || 'EMT'
              : undefined,
          length_m: payload.heightM,
          extra_cable_m: isSameLevelDrop ? (payload.extraCableM ?? 0) : 0,
          is_manual_length: true,
        });
      }

      if (isSameLevelDrop) {
        updatedPositions[tNode] = {
          ...payload.targetPosition,
          parent_node_id: payload.sourceNode,
        };
      } else {
        const existingPos = project.node_positions?.[tNode];
        updatedPositions[tNode] =
          existingPos && existingPos.level === payload.targetLevel
            ? existingPos
            : payload.targetPosition;
      }
    });

    // Ensure any pre-existing drop nodes for sourceNode on activeLevel share the same rectangular box position
    if (isSameLevelDrop) {
      Object.entries(updatedPositions).forEach(([nId, pos]) => {
        if (pos.level === activeLevel && pos.parent_node_id === payload.sourceNode) {
          updatedPositions[nId] = {
            ...pos,
            x: payload.targetPosition.x,
            y: payload.targetPosition.y,
          };
        }
      });
    }

    onUpdateProject({
      ...project,
      branches: runningBranches,
      node_positions: updatedPositions,
    });
  };

  // Remove a single equipment drop endpoint from a parent node's rectangular group
  const handleRemoveEquipmentDrop = (dropNodeId: string) => {
    const updatedPositions = { ...(project.node_positions || {}) };
    delete updatedPositions[dropNodeId];

    const updatedBranches = project.branches.filter(
      (b) =>
        !(
          b.branch_type === 'vertical' &&
          (b.node_from === dropNodeId || b.node_to === dropNodeId)
        )
    );

    onUpdateProject({
      ...project,
      node_positions: updatedPositions,
      branches: updatedBranches,
    });
  };

  // Snap an off-canvas or misplaced equipment drop box back beside its parent node within bounds
  const handleResetDropBoxPosition = (parentNodeId: string) => {
    const grp = levelDropGrouping.groups.find((g) => g.parentNodeId === parentNodeId);
    if (!grp || !project.node_positions) return;

    const nextPos = computeDefaultDropBoxPosition(
      grp.parentPosition,
      grp.boxWidth,
      grp.boxHeight,
      drawingSize,
      rotation
    );
    const updatedPositions = { ...project.node_positions };
    grp.drops.forEach((d) => {
      const existing = updatedPositions[d.nodeId];
      if (existing) {
        updatedPositions[d.nodeId] = {
          ...existing,
          x: nextPos.x,
          y: nextPos.y,
          parent_node_id: parentNodeId,
        };
      }
    });
    onUpdateProject({
      ...project,
      node_positions: updatedPositions,
    });
  };

  // Update extra cable length (m) on a drop branch
  const handleUpdateBranchExtraCable = (branchId: string, extraCableM: number) => {
    const updatedBranches = project.branches.map((b) =>
      b.branch_id === branchId ? { ...b, extra_cable_m: extraCableM } : b
    );
    onUpdateProject({
      ...project,
      branches: updatedBranches,
    });
  };

  // Update raceway system (tray vs conduit) and conduit type on a branch
  const handleUpdateBranchRaceway = (
    branchId: string,
    racewayType: RacewayType,
    conduitType: ConduitType
  ) => {
    const updatedBranches = project.branches.map((b) =>
      b.branch_id === branchId
        ? { ...b, raceway_type: racewayType, conduit_type: conduitType }
        : b
    );
    onUpdateProject({
      ...project,
      branches: updatedBranches,
    });
  };

  // Node deletion with cascade check
  const requestDeleteNode = (nodeId: string) => {
    const connectedBranches = project.branches.filter(
      (b) => b.node_from === nodeId || b.node_to === nodeId
    );
    if (connectedBranches.length > 0) {
      setCascadeNodeToDelete(nodeId);
    } else {
      executeDeleteNode(nodeId, false);
    }
  };

  const executeDeleteNode = (nodeId: string, cascadeBranches: boolean) => {
    const updatedPositions = { ...(project.node_positions || {}) };
    delete updatedPositions[nodeId];

    let updatedBranches = project.branches;
    if (cascadeBranches) {
      updatedBranches = project.branches.filter(
        (b) => b.node_from !== nodeId && b.node_to !== nodeId
      );
    }

    onUpdateProject({
      ...project,
      node_positions: updatedPositions,
      branches: updatedBranches,
    });

    if (selectedNodeId === nodeId) setSelectedNodeId(null);
    setCascadeNodeToDelete(null);
  };

  // Delete Branch
  const handleDeleteBranch = (branchId: string) => {
    onUpdateProject({
      ...project,
      branches: project.branches.filter((b) => b.branch_id !== branchId),
    });
    if (selectedBranchId === branchId) setSelectedBranchId(null);
  };

  // Save edited node (supports rename with full cascade, elevation, level reassignment, and extra cable length)
  const handleSaveEditedNode = (payload: {
    oldId: string;
    newId: string;
    elevationM?: number;
    level: string;
    dropBranchId?: string;
    dropExtraCableM?: number;
  }) => {
    const { oldId, newId, elevationM, level, dropBranchId, dropExtraCableM } = payload;
    const currentPos = project.node_positions?.[oldId];
    if (!currentPos) return;

    const isRenamed = oldId !== newId;

    // 1. Update node_positions (and cascade parent_node_id if a parent node was renamed)
    const updatedPositions: Record<string, NodeCanvasPosition> = {
      ...(project.node_positions || {}),
    };
    if (isRenamed) {
      delete updatedPositions[oldId];
      Object.entries(updatedPositions).forEach(([nId, pos]) => {
        if (pos.parent_node_id === oldId) {
          updatedPositions[nId] = { ...pos, parent_node_id: newId };
        }
      });
    }
    updatedPositions[newId] = {
      ...currentPos,
      elevation_m: elevationM,
      level: level,
    };

    // 2. Cascade rename across branches and apply atomic drop extra_cable_m update if present
    let updatedBranches = project.branches;
    if (isRenamed || (dropBranchId && dropExtraCableM !== undefined)) {
      updatedBranches = updatedBranches.map((b) => {
        let changed = false;
        let from = b.node_from;
        let to = b.node_to;
        let extra = b.extra_cable_m;
        if (isRenamed && from === oldId) {
          from = newId;
          changed = true;
        }
        if (isRenamed && to === oldId) {
          to = newId;
          changed = true;
        }
        if (dropBranchId && b.branch_id === dropBranchId && dropExtraCableM !== undefined) {
          extra = dropExtraCableM;
          changed = true;
        }
        return changed ? { ...b, node_from: from, node_to: to, extra_cable_m: extra } : b;
      });
    }

    // 3. Cascade rename across cables
    let updatedCables = project.cables;
    if (isRenamed) {
      updatedCables = updatedCables.map((c) => {
        let changed = false;
        let src = c.source_node;
        let dst = c.dest_node;
        if (src === oldId) {
          src = newId;
          changed = true;
        }
        if (dst === oldId) {
          dst = newId;
          changed = true;
        }
        return changed ? { ...c, source_node: src, dest_node: dst } : c;
      });
    }

    // 4. Cascade rename across node fittings
    let updatedFittings = project.node_fittings;
    if (isRenamed && updatedFittings && updatedFittings[oldId]) {
      updatedFittings = { ...updatedFittings };
      updatedFittings[newId] = {
        ...updatedFittings[oldId],
        node_id: newId,
      };
      delete updatedFittings[oldId];
    }

    let updatedFloorPlans = project.floor_plans;
    if (isRenamed && updatedFloorPlans?.[level]?.lastAddedNodeId === oldId) {
      updatedFloorPlans = {
        ...updatedFloorPlans,
        [level]: {
          ...updatedFloorPlans[level],
          lastAddedNodeId: newId,
        },
      };
    }

    onUpdateProject({
      ...project,
      node_positions: updatedPositions,
      branches: updatedBranches,
      cables: updatedCables,
      node_fittings: updatedFittings,
      floor_plans: updatedFloorPlans,
    });

    if (isRenamed) {
      setLastAddedNodeId(newId);
    }
    if (selectedNodeId === oldId) {
      setSelectedNodeId(newId);
    }
    if (traceStartNode === oldId) {
      setTraceStartNode(newId);
    }
    setEditingNodeId(null);
  };

  // Select page from PDF
  const handleSelectPdfPage = async (pageNumber: number) => {
    if (!currentPlanBuffer) return;
    try {
      const dims = await getPdfPageDimensions(currentPlanBuffer, pageNumber, 1.2);
      setDrawingSize(dims);

      const updatedPlans = {
        ...(project.floor_plans || {}),
        [activeLevel]: {
          ...(currentLevelPlan || {
            level: activeLevel,
            fileName: 'drawing.pdf',
            pixelsPerMeter: 0,
            knownDistanceM: 0,
          }),
          pageNumber,
          imageWidth: dims.width,
          imageHeight: dims.height,
        },
      };

      onUpdateProject({
        ...project,
        floor_plans: updatedPlans,
      });
    } catch (err) {
      console.error('Error changing PDF page:', err);
    }
  };

  // Rename and reorder elevation levels across branches, node_positions, floor_plans, and IndexedDB blobs
  const handleSaveManagedLevels = async (orderedItems: ManagedLevelItem[]) => {
    const result = applyLevelOrderAndRenames({
      orderedItems,
      branches: project.branches,
      floorPlans: project.floor_plans,
      nodePositions: project.node_positions,
      activeLevel,
    });

    if (project.id && project.id !== 'PRJ_DEFAULT' && result.renamedPairs.length > 0) {
      await renamePlanBlobsBatch(project.id, result.renamedPairs).catch((err) => {
        console.error('Failed to rename plan blobs in batch:', err);
      });
    }

    setActiveLevel(result.activeLevel);
    onUpdateProject({
      ...project,
      branches: result.branches,
      floor_plans: result.floorPlans,
      node_positions: result.nodePositions,
    });
  };

  // Open Add New Floor Level modal with next sequential Level name & current default elevation
  const handleOpenAddLevelModal = () => {
    const existingLower = new Set(allLevels.map((l) => l.trim().toLowerCase()));
    let num = allLevels.length + 1;
    let candidate = `Level ${num}`;
    while (existingLower.has(candidate.toLowerCase())) {
      num += 1;
      candidate = `Level ${num}`;
    }
    setNewLevelName(candidate);
    setNewLevelElevation(
      defaultLevelElevation !== undefined && !Number.isNaN(defaultLevelElevation)
        ? String(defaultLevelElevation)
        : ''
    );
    setAddLevelError(null);
    setIsAddLevelOpen(true);
  };

  const handleConfirmAddLevel = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanName = newLevelName.trim();
    if (!cleanName) {
      setAddLevelError('Level name cannot be empty.');
      return;
    }
    if (allLevels.some((lvl) => lvl.trim().toLowerCase() === cleanName.toLowerCase())) {
      setAddLevelError(`Level "${cleanName}" already exists.`);
      return;
    }

    const trimmedElev = newLevelElevation.trim();
    let parsedElev: number | undefined;
    if (trimmedElev !== '') {
      const num = Number(trimmedElev);
      if (!Number.isFinite(num)) {
        setAddLevelError('Default tray elevation must be a valid number in meters.');
        return;
      }
      parsedElev = num;
    }

    const updatedPlans: Record<string, LevelPlanMetadata> = {
      ...(project.floor_plans || {}),
    };
    allLevels.forEach((lvl, idx) => {
      const existing = updatedPlans[lvl];
      if (existing) {
        if (typeof existing.order !== 'number') {
          updatedPlans[lvl] = { ...existing, order: idx };
        }
      } else {
        updatedPlans[lvl] = {
          level: lvl,
          fileName: '',
          pageNumber: 1,
          pixelsPerMeter: 0,
          knownDistanceM: 0,
          imageWidth: 2000,
          imageHeight: 1500,
          order: idx,
        };
      }
    });

    updatedPlans[cleanName] = {
      level: cleanName,
      fileName: '',
      pageNumber: 1,
      pixelsPerMeter: 0,
      knownDistanceM: 0,
      imageWidth: 2000,
      imageHeight: 1500,
      order: allLevels.length,
      ...(parsedElev !== undefined ? { defaultElevationM: parsedElev } : {}),
    };

    onUpdateProject({
      ...project,
      floor_plans: updatedPlans,
    });
    setActiveLevel(cleanName);
    setIsAddLevelOpen(false);
  };

  // Filter branches and nodes on active level (including cross-level vertical risers connected here)
  const activeLevelBranches = useMemo(() => {
    const positions = project.node_positions || {};
    return project.branches.filter((b) => {
      if (b.level === activeLevel) return true;
      if (b.branch_type === 'vertical') {
        const pFrom = positions[b.node_from];
        const pTo = positions[b.node_to];
        return pFrom?.level === activeLevel || pTo?.level === activeLevel;
      }
      return false;
    });
  }, [project.branches, project.node_positions, activeLevel]);

  const activeLevelNodes = useMemo(() => {
    if (!project.node_positions) return [];
    return Object.entries(project.node_positions).filter(
      ([_, pos]) => pos.level === activeLevel
    );
  }, [project.node_positions, activeLevel]);

  // Group equipment drops attached to parent nodes on active level into rectangular callout boxes
  const levelDropGrouping = useMemo(() => {
    return groupLevelEquipmentDrops(
      project.node_positions || {},
      project.branches,
      activeLevel,
      { drawingSize, rotation }
    );
  }, [project.node_positions, project.branches, activeLevel, drawingSize, rotation]);

  // Precompute compact single-line pill badge metrics and collision-free layout
  const { visibleLevelBranches, branchBadgeLayouts } = useMemo(() => {
    const badgeH = 16;
    const visible: Array<{
      branch: Branch;
      posA: Point;
      posB: Point;
      shortName: string;
      lenStr: string;
      badgeW: number;
      badgeH: number;
      isVertical: boolean;
    }> = [];

    activeLevelBranches.forEach((branch) => {
      if (levelDropGrouping.groupedVerticalBranchIds.has(branch.branch_id)) {
        return;
      }
      const posA = project.node_positions?.[branch.node_from];
      const posB = project.node_positions?.[branch.node_to];
      if (!posA || !posB) return;

      const resolved = resolveLevelBranchEndpoints(posA, posB, activeLevel);
      const isVertical = branch.branch_type === 'vertical';
      const shortName = formatBranchCanvasLabel(branch.branch_id, activeLevel);
      const lenStr = `${branch.length_m.toFixed(1)}m${isVertical ? '↕' : ''}`;
      const isConduit = branch.raceway_type === 'conduit';
      const fullLabel = formatBranchBadgeText(shortName, lenStr, isConduit);
      const badgeW = estimateBranchBadgeWidth(fullLabel);

      visible.push({
        branch,
        posA: resolved.posA,
        posB: resolved.posB,
        shortName,
        lenStr,
        badgeW,
        badgeH,
        isVertical,
      });
    });

    const layouts = calculateLevelBranchBadgeLayouts(
      visible.map((item) => ({
        branchId: item.branch.branch_id,
        posA: item.posA,
        posB: item.posB,
        badgeW: item.badgeW,
        badgeH: item.badgeH,
        isVertical: item.isVertical,
        waypoints: item.branch.waypoints,
        badgeOffset: item.branch.badge_offset,
      })),
      rotation
    );

    return { visibleLevelBranches: visible, branchBadgeLayouts: layouts };
  }, [
    activeLevelBranches,
    levelDropGrouping.groupedVerticalBranchIds,
    project.node_positions,
    activeLevel,
    rotation,
  ]);

  // Rubber-band line target calculation for branch tracing
  const traceEndPoint = useMemo(() => {
    if (!traceStartNode || !project.node_positions) return null;
    const startPos = project.node_positions[traceStartNode];
    if (!startPos) return null;

    // Anchor point for orthogonal snap is the previous committed waypoint, or the start node
    const anchorPoint =
      traceWaypoints.length > 0 ? traceWaypoints[traceWaypoints.length - 1] : startPos;

    if (
      snappedNodeUnderMouse &&
      project.node_positions[snappedNodeUnderMouse] &&
      (snappedNodeUnderMouse !== traceStartNode || traceWaypoints.length > 0)
    ) {
      return project.node_positions[snappedNodeUnderMouse];
    }

    if (isShiftPressed) {
      return applyOrthogonalSnap(anchorPoint, mousePos);
    }

    return mousePos;
  }, [traceStartNode, traceWaypoints, project.node_positions, snappedNodeUnderMouse, isShiftPressed, mousePos]);

  // Live real-time cumulative length tooltip during branch tracing
  const traceLengthM = useMemo(() => {
    if (!traceStartNode || !traceEndPoint || !project.node_positions) return 0;
    const startPos = project.node_positions[traceStartNode];
    if (!startPos) return 0;
    const ppm = currentLevelPlan?.pixelsPerMeter || 0;
    const points = [startPos, ...traceWaypoints, traceEndPoint];
    return calculatePolylineLength(points, ppm);
  }, [traceStartNode, traceWaypoints, traceEndPoint, project.node_positions, currentLevelPlan?.pixelsPerMeter]);

  return (
    <div className="flex flex-col h-full bg-slate-100 border border-slate-200 rounded-lg overflow-hidden shadow-xs">
      {/* Hidden file input */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileUpload}
        accept=".pdf,image/png,image/jpeg,image/webp"
        className="hidden"
      />

      {/* Floor Plan Viewer Toolbar */}
      <FloorPlanToolbar
        activeLevel={activeLevel}
        allLevels={allLevels}
        onSelectLevel={setActiveLevel}
        onAddLevel={handleOpenAddLevelModal}
        onOpenManageLevels={() => setIsManageLevelsOpen(true)}
        defaultElevationM={defaultLevelElevation}
        planMetadata={currentLevelPlan}
        activeTool={activeTool}
        onSelectTool={setActiveTool}
        traceRacewayType={traceRacewayType}
        onChangeTraceRacewayType={setTraceRacewayType}
        traceConduitType={traceConduitType}
        onChangeTraceConduitType={setTraceConduitType}
        onUploadClick={() => fileInputRef.current?.click()}
        onOpenSheetPicker={() => setIsPagePickerOpen(true)}
        isPdf={isPdfPlan}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onZoomFit={handleZoomFit}
        zoomLevel={zoom}
        rotation={rotation}
        onRotate={handleRotate}
        onOpenCalibrateModal={() => {
          if (currentLevelPlan?.pixelsPerMeter) {
            setIsCalibrateModalOpen(true);
          } else {
            setActiveTool('calibrate');
          }
        }}
        drawerOpen={drawerOpen}
        onToggleDrawer={() => setDrawerOpen((prev) => !prev)}
      />

      {/* Main Interactive Drawing Viewport */}
      <div
        ref={containerRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        className={`relative flex-1 min-h-[650px] bg-slate-900 select-none overflow-hidden overscroll-contain touch-none ${
          activeTool === 'select'
            ? isPanning
              ? 'cursor-grabbing'
              : 'cursor-grab'
            : activeTool === 'calibrate'
            ? 'cursor-crosshair'
            : activeTool === 'add_node'
            ? 'cursor-cell'
            : 'cursor-crosshair'
        }`}
      >
        {/* GPU Transformed Layer */}
        <div
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`,
            transformOrigin: '0 0',
            width: drawingSize.width,
            height: drawingSize.height,
          }}
          className="absolute left-0 top-0 pointer-events-auto"
        >
          {/* HTML5 Canvas (Renders floor plan underlay) */}
          <canvas
            ref={canvasRef}
            width={drawingSize.width}
            height={drawingSize.height}
            className="absolute left-0 top-0 block bg-white shadow-2xl pointer-events-none"
          />

          {/* Interactive SVG Overlay (Matching Canvas Dimensions) */}
          <svg
            width={drawingSize.width}
            height={drawingSize.height}
            viewBox={`0 0 ${drawingSize.width} ${drawingSize.height}`}
            className="absolute left-0 top-0 pointer-events-auto overflow-visible"
          >
            {/* Defs for gradients & markers */}
            <defs>
              <filter id="nodeGlow" x="-20%" y="-20%" width="140%" height="140%">
                <feDropShadow dx="0" dy="2" stdDeviation="3" floodColor="#3b82f6" floodOpacity="0.4" />
              </filter>
              <filter id="branchShadow" x="-10%" y="-10%" width="120%" height="120%">
                <feDropShadow dx="0" dy="1" stdDeviation="2" floodColor="#000000" floodOpacity="0.25" />
              </filter>
            </defs>

            {/* Traced Cable Tray Branches */}
            {visibleLevelBranches.map((item, branchIdx) => {
              const {
                branch,
                posA,
                posB,
                shortName,
                lenStr,
                badgeW,
                badgeH,
                isVertical,
              } = item;

              const isSelected = selectedBranchId === branch.branch_id;
              const badgeLayout =
                branchBadgeLayouts[`${branch.branch_id}-${branchIdx}`] ||
                branchBadgeLayouts[branch.branch_id] || {
                  isShortBranch: false,
                  badgeX: (posA.x + posB.x) / 2,
                  badgeY: (posA.y + posB.y) / 2,
                };
              const { badgeX, badgeY, isShortBranch, leader } = badgeLayout;

              const branchPoints = branch.waypoints && branch.waypoints.length > 0
                ? [posA, ...branch.waypoints, posB]
                : [posA, posB];
              const pointsStr = branchPoints.map((p) => `${p.x},${p.y}`).join(' ');

              const isConduit = branch.raceway_type === 'conduit';
              const strokeColor = isSelected
                ? isConduit
                  ? '#14b8a6'
                  : '#3b82f6'
                : isConduit
                ? '#0d9488'
                : isVertical
                ? '#ec4899'
                : '#2563eb';
              const badgeStroke = isSelected
                ? isConduit
                  ? '#2dd4bf'
                  : '#60a5fa'
                : isConduit
                ? '#14b8a6'
                : isVertical
                ? '#f472b6'
                : '#3b82f6';
              const leaderColor = isSelected
                ? isConduit
                  ? '#2dd4bf'
                  : '#60a5fa'
                : isConduit
                ? '#0d9488'
                : isVertical
                ? '#ec4899'
                : '#60a5fa';

              return (
                <g
                  key={`${branch.branch_id}-${branch.node_from}-${branch.node_to}-${branchIdx}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedBranchId(branch.branch_id);
                    setSelectedNodeId(null);
                  }}
                  className="cursor-pointer group"
                >
                  <title>{`${branch.branch_id}: ${branch.length_m.toFixed(1)}m (${branch.node_from} → ${branch.node_to})`}</title>
                  {/* Invisible wide hit target */}
                  <polyline
                    points={pointsStr}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={22}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />

                  {/* Tray / Conduit Run Polyline */}
                  <polyline
                    points={pointsStr}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={isSelected ? (isConduit ? 5 : 6) : (isConduit ? 3 : 4)}
                    strokeDasharray={isConduit ? '8,4' : isVertical ? '6,4' : undefined}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    filter="url(#branchShadow)"
                  />

                  {/* Bend corner markers for intermediate waypoints */}
                  {branch.waypoints?.map((w, wIdx) => (
                    <circle
                      key={wIdx}
                      cx={w.x}
                      cy={w.y}
                      r={3}
                      fill={strokeColor}
                      stroke="#ffffff"
                      strokeWidth={1}
                      className="pointer-events-none"
                    />
                  ))}

                  {/* Leader line and arrowhead if branch is short */}
                  {isShortBranch && leader && (
                    <g className="pointer-events-none">
                      <line
                        x1={leader.lineStart.x}
                        y1={leader.lineStart.y}
                        x2={leader.lineEnd.x}
                        y2={leader.lineEnd.y}
                        stroke={leaderColor}
                        strokeWidth={1.5}
                        strokeDasharray="3,2"
                      />
                      <polygon
                        points={`${leader.arrowTip.x},${leader.arrowTip.y} ${leader.arrowWing1.x},${leader.arrowWing1.y} ${leader.arrowWing2.x},${leader.arrowWing2.y}`}
                        fill={leaderColor}
                      />
                      <circle
                        cx={leader.arrowTip.x}
                        cy={leader.arrowTip.y}
                        r={2}
                        fill={leaderColor}
                      />
                    </g>
                  )}

                  {/* Branch Tag Badge: Compact single-line pill */}
                  <g
                    transform={`translate(${badgeX}, ${badgeY}) rotate(${-rotation})`}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      branchBadgeMouseDownPosRef.current = { x: e.clientX, y: e.clientY };
                      if (activeTool === 'select' && e.button === 0) {
                        setDraggingBranchBadgeId(branch.branch_id);
                      }
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      const distMoved = Math.hypot(
                        e.clientX - branchBadgeMouseDownPosRef.current.x,
                        e.clientY - branchBadgeMouseDownPosRef.current.y
                      );
                      if (distMoved >= 6) return;
                      setSelectedBranchId(branch.branch_id);
                      setSelectedNodeId(null);
                    }}
                    className={activeTool === 'select' ? 'cursor-move' : 'cursor-pointer'}
                  >
                    <rect
                      x={-badgeW / 2}
                      y={-badgeH / 2}
                      width={badgeW}
                      height={badgeH}
                      rx={4}
                      fill={isSelected ? (isConduit ? '#0f766e' : '#1e3a8a') : isConduit ? '#134e4a' : isVertical ? '#4a044e' : '#0f172a'}
                      fillOpacity={0.92}
                      stroke={badgeStroke}
                      strokeWidth={isSelected ? 1.5 : 1}
                    />
                    <text
                      x={0}
                      y={3}
                      textAnchor="middle"
                      fontSize={8.5}
                      fontWeight="bold"
                      fontFamily="monospace"
                    >
                      <tspan fill={isSelected ? '#bfdbfe' : isConduit ? '#5eead4' : isVertical ? '#f472b6' : '#93c5fd'}>
                        {isConduit ? `${shortName} [C]` : shortName}
                      </tspan>
                      <tspan fill="#64748b">{' · '}</tspan>
                      <tspan fill="#ffffff">{lenStr}</tspan>
                    </text>
                  </g>
                </g>
              );
            })}

            {/* Rubber-band Line for Active Branch Tracing */}
            {traceStartNode && traceEndPoint && (
              <g className="pointer-events-none">
                {/* 1. Committed polyline segments */}
                {traceWaypoints.length > 0 && (
                  <polyline
                    points={[
                      project.node_positions?.[traceStartNode],
                      ...traceWaypoints,
                    ]
                      .filter(Boolean)
                      .map((p) => `${p!.x},${p!.y}`)
                      .join(' ')}
                    fill="none"
                    stroke="#2563eb"
                    strokeWidth={4}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                {/* 2. Waypoint corner markers */}
                {traceWaypoints.map((w, idx) => (
                  <circle
                    key={idx}
                    cx={w.x}
                    cy={w.y}
                    r={3.5}
                    fill="#3b82f6"
                    stroke="#ffffff"
                    strokeWidth={1.5}
                  />
                ))}

                {/* 3. Active rubber-band segment from last committed point to current cursor */}
                {(() => {
                  const lastPt =
                    traceWaypoints.length > 0
                      ? traceWaypoints[traceWaypoints.length - 1]
                      : project.node_positions?.[traceStartNode];
                  if (!lastPt) return null;
                  return (
                    <line
                      x1={lastPt.x}
                      y1={lastPt.y}
                      x2={traceEndPoint.x}
                      y2={traceEndPoint.y}
                      stroke={traceRacewayType === 'conduit' ? '#0d9488' : '#3b82f6'}
                      strokeWidth={3}
                      strokeDasharray={traceRacewayType === 'conduit' ? '8,4' : '4,4'}
                      strokeLinecap="round"
                    />
                  );
                })()}

                {/* 4. Floating cumulative length indicator */}
                <g transform={`translate(${traceEndPoint.x + 15}, ${traceEndPoint.y - 15}) rotate(${-rotation})`}>
                  <rect
                    x={0}
                    y={-16}
                    width={traceWaypoints.length > 0 ? 100 : 72}
                    height={22}
                    rx={4}
                    fill="#0f172a"
                    stroke="#3b82f6"
                    strokeWidth={1.5}
                  />
                  <text
                    x={traceWaypoints.length > 0 ? 50 : 36}
                    y={-2}
                    textAnchor="middle"
                    fill="#93c5fd"
                    fontSize={11}
                    fontWeight="bold"
                    fontFamily="monospace"
                  >
                    {traceLengthM.toFixed(1)}m{traceWaypoints.length > 0 ? ` (${traceWaypoints.length + 1} seg)` : ''}
                  </text>
                </g>
              </g>
            )}

            {/* Calibration Reference Line */}
            {activeTool === 'calibrate' && calibPoint1 && (
              <g className="pointer-events-none">
                <line
                  x1={calibPoint1.x}
                  y1={calibPoint1.y}
                  x2={mousePos.x}
                  y2={mousePos.y}
                  stroke="#6366f1"
                  strokeWidth={2.5}
                  strokeDasharray="5,3"
                />
                <circle cx={calibPoint1.x} cy={calibPoint1.y} r={5} fill="#6366f1" />
                <circle cx={mousePos.x} cy={mousePos.y} r={5} fill="#6366f1" />
                <g transform={`translate(${mousePos.x + 12}, ${mousePos.y - 10}) rotate(${-rotation})`}>
                  <rect x={0} y={-14} width={75} height={18} rx={3} fill="#1e1b4b" fillOpacity={0.9} />
                  <text x={37} y={-1} textAnchor="middle" fill="#a5b4fc" fontSize={10} fontFamily="monospace">
                    {calculateDistance(calibPoint1, mousePos).toFixed(1)} px
                  </text>
                </g>
              </g>
            )}

            {/* Shared Reference Origin Marker (for cross-level riser alignment) */}
            {currentLevelPlan?.referenceOrigin && (
              <g
                transform={`translate(${currentLevelPlan.referenceOrigin.x}, ${currentLevelPlan.referenceOrigin.y})`}
                className="pointer-events-none"
              >
                <line x1={-16} y1={0} x2={16} y2={0} stroke="#d97706" strokeWidth={1.5} strokeDasharray="3,2" />
                <line x1={0} y1={-16} x2={0} y2={16} stroke="#d97706" strokeWidth={1.5} strokeDasharray="3,2" />
                <circle r={9} fill="none" stroke="#f59e0b" strokeWidth={1.75} />
                <circle r={3} fill="#f59e0b" stroke="#ffffff" strokeWidth={1} />
                <g transform={`translate(12, -12) rotate(${-rotation})`}>
                  <rect
                    x={0}
                    y={-10}
                    width={54}
                    height={14}
                    rx={3}
                    fill="#78350f"
                    fillOpacity={0.92}
                    stroke="#f59e0b"
                    strokeWidth={1}
                  />
                  <text
                    x={27}
                    y={0}
                    textAnchor="middle"
                    fill="#fef3c7"
                    fontSize={8.5}
                    fontWeight="bold"
                    fontFamily="monospace"
                  >
                    REF (0,0)
                  </text>
                </g>
              </g>
            )}

            {/* Rectangular Equipment Drop Callout Boxes (Multi-Drop Grouping) */}
            {levelDropGrouping.groups.map((grp) => {
              const halfW = grp.boxWidth / 2;
              const halfH = grp.boxHeight / 2;
              const avgLen =
                grp.drops.find((d) => d.lengthM !== undefined)?.lengthM ?? 3.5;

              return (
                <g key={`drop-group-${grp.parentNodeId}`}>
                  {/* Dashed connector line from Parent Tray Node to Drop Rectangle */}
                  <line
                    x1={grp.parentPosition.x}
                    y1={grp.parentPosition.y}
                    x2={grp.boxPosition.x}
                    y2={grp.boxPosition.y}
                    stroke="#ec4899"
                    strokeWidth={2.5}
                    strokeDasharray="6,4"
                    className="pointer-events-none"
                  />

                  {/* Draggable Counter-Rotated Rectangular Callout Box */}
                  <g
                    transform={`translate(${grp.boxPosition.x}, ${grp.boxPosition.y}) rotate(${-rotation})`}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      nodeMouseDownPosRef.current = { x: e.clientX, y: e.clientY };
                      if (activeTool === 'select' && e.button === 0) {
                        setDraggingDropGroupParentId(grp.parentNodeId);
                      }
                    }}
                    className="cursor-move"
                  >
                    {/* Outer Rectangular Container */}
                    <rect
                      x={-halfW}
                      y={-halfH}
                      width={grp.boxWidth}
                      height={grp.boxHeight}
                      rx={5}
                      fill="#ffffff"
                      fillOpacity={0.96}
                      stroke="#db2777"
                      strokeWidth={2}
                      filter="url(#branchShadow)"
                    />

                    {/* Top Header Bar */}
                    <rect
                      x={-halfW}
                      y={-halfH}
                      width={grp.boxWidth}
                      height={grp.headerHeight}
                      rx={4}
                      fill="#db2777"
                    />
                    {/* Square bottom corners of header */}
                    <rect
                      x={-halfW}
                      y={-halfH + grp.headerHeight - 4}
                      width={grp.boxWidth}
                      height={4}
                      fill="#db2777"
                    />

                    {/* Header Title: Parent Node & Drop Height */}
                    <text
                      x={-halfW + 7}
                      y={-halfH + 13.5}
                      textAnchor="start"
                      fill="#ffffff"
                      fontSize={9}
                      fontWeight="bold"
                      fontFamily="monospace"
                    >
                      {`↓ ${grp.parentNodeId} (${avgLen.toFixed(1)}m)`}
                    </text>

                    {/* Header Quick '+' Button to add more drops */}
                    <g
                      onClick={(e) => {
                        e.stopPropagation();
                        const distMoved = Math.hypot(
                          e.clientX - nodeMouseDownPosRef.current.x,
                          e.clientY - nodeMouseDownPosRef.current.y
                        );
                        if (distMoved >= 6) return;
                        setRiserSourceNode(grp.parentNodeId);
                        setIsRiserModalOpen(true);
                      }}
                      className="cursor-pointer"
                    >
                      <title>{`Add another equipment drop to ${grp.parentNodeId}`}</title>
                      <rect
                        x={halfW - 19}
                        y={-halfH + 3}
                        width={15}
                        height={14}
                        rx={3}
                        fill="#be185d"
                        stroke="#fbcfe8"
                        strokeWidth={0.75}
                      />
                      <text
                        x={halfW - 11.5}
                        y={-halfH + 13}
                        textAnchor="middle"
                        fill="#ffffff"
                        fontSize={10}
                        fontWeight="bold"
                        fontFamily="monospace"
                      >
                        +
                      </text>
                    </g>

                    {/* Drop Endpoint Rows Inside the Rectangle */}
                    {grp.drops.map((drop, idx) => {
                      const rowTop = -halfH + grp.headerHeight + 2 + idx * grp.rowHeight;
                      const rowCenterY = rowTop + grp.rowHeight / 2;
                      const isRowSelected = selectedNodeId === drop.nodeId;

                      return (
                        <g
                          key={drop.nodeId}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (activeTool === 'trace_branch') {
                              handleNodeClick(drop.nodeId, e);
                              return;
                            }
                            const distMoved = Math.hypot(
                              e.clientX - nodeMouseDownPosRef.current.x,
                              e.clientY - nodeMouseDownPosRef.current.y
                            );
                            if (distMoved >= 6) return;
                            setSelectedNodeId(drop.nodeId);
                            setSelectedBranchId(null);
                            setEditingNodeId(drop.nodeId);
                          }}
                          className="cursor-pointer"
                        >
                          <title>{`Equipment Drop: ${drop.nodeId} (from ${grp.parentNodeId}) — Click to edit, drag box to move`}</title>
                          {/* Row highlight background */}
                          <rect
                            x={-halfW + 2}
                            y={rowTop}
                            width={grp.boxWidth - 4}
                            height={grp.rowHeight}
                            rx={2}
                            fill={isRowSelected ? '#fce7f3' : 'transparent'}
                          />
                          {/* Row separator line */}
                          {idx > 0 && (
                            <line
                              x1={-halfW + 6}
                              y1={rowTop}
                              x2={halfW - 6}
                              y2={rowTop}
                              stroke="#f1f5f9"
                              strokeWidth={1}
                            />
                          )}
                          {/* Terminal square marker */}
                          <rect
                            x={-halfW + 8}
                            y={rowCenterY - 3}
                            width={6}
                            height={6}
                            rx={1.5}
                            fill="#ec4899"
                          />
                          {/* Drop Endpoint Name */}
                          <text
                            x={-halfW + 19}
                            y={rowCenterY + 3.5}
                            textAnchor="start"
                            fill="#0f172a"
                            fontSize={10}
                            fontWeight="bold"
                            fontFamily="monospace"
                          >
                            {drop.nodeId}
                          </text>
                        </g>
                      );
                    })}
                  </g>
                </g>
              );
            })}

            {/* Placed Nodes on Active Level */}
            {activeLevelNodes.map(([nodeId, pos]) => {
              // Skip individual circle rendering for drop nodes consolidated inside a rectangular drop box
              if (levelDropGrouping.groupedDropNodeIds.has(nodeId)) {
                return null;
              }

              const isSelected = selectedNodeId === nodeId;
              const isSnapped = snappedNodeUnderMouse === nodeId;
              const isTraceOrigin = traceStartNode === nodeId;

              // Check if node has a vertical riser attached
              const hasRiser = project.branches.some(
                (b) => (b.node_from === nodeId || b.node_to === nodeId) && b.branch_type === 'vertical'
              );

              return (
                <g
                  key={nodeId}
                  transform={`translate(${pos.x}, ${pos.y})`}
                  onClick={(e) => handleNodeClick(nodeId, e)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setEditingNodeId(nodeId);
                  }}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    nodeMouseDownPosRef.current = { x: e.clientX, y: e.clientY };
                    if (activeTool === 'select' && e.button === 0) {
                      setDraggingNodeId(nodeId);
                    }
                  }}
                  className="cursor-pointer"
                >
                  {/* Invisible wide hit target for easy clicking/dragging */}
                  <circle r={14} fill="transparent" />

                  {/* Snap Ring in Branch Tracing mode */}
                  {(isSnapped || isTraceOrigin) && (
                    <circle
                      r={12}
                      fill="none"
                      stroke={isTraceOrigin ? '#3b82f6' : '#60a5fa'}
                      strokeWidth={2}
                      strokeDasharray="2,2"
                      className="animate-spin"
                    />
                  )}

                  {/* Concentric circle if connected to a vertical riser */}
                  {hasRiser && (
                    <circle
                      r={8.5}
                      fill="none"
                      stroke="#ec4899"
                      strokeWidth={1.5}
                    />
                  )}

                  {/* Main Node Body */}
                  <circle
                    r={isSelected ? 7 : 5}
                    fill={isSelected ? '#3b82f6' : hasRiser ? '#db2777' : '#1e293b'}
                    stroke="#ffffff"
                    strokeWidth={1.75}
                    filter="url(#nodeGlow)"
                  />

                  {/* Node Label (independently draggable in Select mode with leader line) */}
                  {(() => {
                    const labelW = Math.max(34, nodeId.length * 6.5 + 8);
                    const labelOffset = resolveNodeLabelOffset(pos.label_offset, rotation, labelW);
                    const labelDist = Math.hypot(labelOffset.x, labelOffset.y);
                    return (
                      <>
                        {labelDist > 20 && (
                          <line
                            x1={(labelOffset.x / labelDist) * 7}
                            y1={(labelOffset.y / labelDist) * 7}
                            x2={labelOffset.x}
                            y2={labelOffset.y}
                            stroke={hasRiser ? '#ec4899' : '#64748b'}
                            strokeWidth={1.25}
                            strokeDasharray="3,2"
                            className="pointer-events-none"
                          />
                        )}
                        <g
                          transform={`translate(${labelOffset.x}, ${labelOffset.y})`}
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            nodeMouseDownPosRef.current = { x: e.clientX, y: e.clientY };
                            if (activeTool === 'select' && e.button === 0) {
                              setDraggingNodeLabelId(nodeId);
                            }
                          }}
                          className={activeTool === 'select' ? 'cursor-move' : 'cursor-pointer'}
                        >
                          <title>{`${nodeId} — Drag label to reposition`}</title>
                          <g transform={rotation ? `rotate(${-rotation})` : undefined}>
                            <rect
                              x={-labelW / 2}
                              y={-8}
                              width={labelW}
                              height={16}
                              rx={3}
                              fill="transparent"
                            />
                            <text
                              x={0}
                              y={3.5}
                              textAnchor="middle"
                              fill="#0f172a"
                              stroke="#ffffff"
                              strokeWidth={2.5}
                              paintOrder="stroke"
                              fontSize={10}
                              fontWeight="bold"
                              fontFamily="monospace"
                            >
                              {nodeId}
                            </text>
                          </g>
                        </g>
                      </>
                    );
                  })()}
                </g>
              );
            })}
          </svg>
        </div>

        {/* Empty state hint if no floor plan uploaded */}
        {!currentPlanBuffer && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none p-6">
            <div className="bg-slate-900/85 backdrop-blur-md border border-slate-700/60 p-6 rounded-xl shadow-2xl max-w-md text-center pointer-events-auto space-y-3">
              <div className="w-12 h-12 bg-blue-500/10 text-blue-400 rounded-full flex items-center justify-center mx-auto">
                <Upload className="w-6 h-6" />
              </div>
              <h4 className="text-sm font-semibold text-white">
                No Floor Plan Attached for {activeLevel}
              </h4>
              <p className="text-xs text-slate-300 leading-relaxed">
                Upload an architectural PDF drawing or high-resolution PNG/JPG layout to trace cable trays directly on the plan.
              </p>
              <Button
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
              >
                Upload Drawing (PDF / Image)
              </Button>
            </div>
          </div>
        )}

        {/* Floating Tool Instructions Bar */}
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 bg-slate-900/90 backdrop-blur-md text-white text-xs px-4 py-2 rounded-full border border-slate-700 shadow-xl flex items-center gap-3">
          {activeTool === 'select' && (
            <span>Drag drawing to pan &bull; Click node to inspect &bull; Drag node to relocate</span>
          )}
          {activeTool === 'calibrate' && (
            <span>
              {!calibPoint1
                ? 'Click Point 1 on a known reference wall or column grid dimension'
                : 'Click Point 2 to complete dimension reference line'}
            </span>
          )}
          {activeTool === 'set_origin' && (
            <span>
              Click a common reference point (e.g. Grid A-1 or shaft corner) on this floor plan to align risers across levels
            </span>
          )}
          {activeTool === 'add_node' && (
            <span>Click anywhere on the floor plan drawing to place an equipment/junction node</span>
          )}
          {activeTool === 'trace_branch' && (
            <span>
              {!traceStartNode
                ? 'Click start node to begin cable tray run'
                : 'Click plan to add bend waypoints • Click destination node to finish (Hold Shift for 0°/45°/90° snap • Esc/Backspace to undo)'}
            </span>
          )}
        </div>

        {/* Level Summary Drawer */}
        <LevelDrawer
          isOpen={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          activeLevel={activeLevel}
          branches={project.branches}
          nodePositions={project.node_positions || {}}
          unplacedNodes={unplacedNodes}
          onSelectNode={(id) => {
            setSelectedNodeId(id);
            setSelectedBranchId(null);
          }}
          onSelectBranch={(id) => {
            setSelectedBranchId(id);
            setSelectedNodeId(null);
          }}
          onDeleteBranch={handleDeleteBranch}
          onDeleteNode={requestDeleteNode}
          onEditNode={(id) => setEditingNodeId(id)}
          onOpenRiserModal={(id) => {
            setRiserSourceNode(id);
            setIsRiserModalOpen(true);
          }}
          onPlaceUnplacedNode={(id) => {
            setActiveTool('add_node');
            setPlacementNodeIdOverride(id);
            setPlacementPoint({ x: drawingSize.width / 2, y: drawingSize.height / 2 });
            setIsPlacementModalOpen(true);
          }}
        />
      </div>

      {/* Calibration Modal */}
      <CalibrateModal
        isOpen={isCalibrateModalOpen}
        onClose={() => {
          setIsCalibrateModalOpen(false);
          setCalibPoint1(null);
          setCalibPoint2(null);
        }}
        point1={calibPoint1 || currentLevelPlan?.calibrationPoints?.[0] || null}
        point2={calibPoint2 || currentLevelPlan?.calibrationPoints?.[1] || null}
        existingBranchesCount={activeLevelBranches.length}
        manualBranchesCount={activeLevelBranches.filter((b) => b.is_manual_length).length}
        initialDistanceM={currentLevelPlan?.knownDistanceM}
        onConfirm={handleConfirmScale}
      />

      {/* Node Placement Popover / Modal */}
      <NodePlacementPopover
        isOpen={isPlacementModalOpen}
        onClose={() => {
          setIsPlacementModalOpen(false);
          setPlacementNodeIdOverride(null);
        }}
        clickPoint={placementPoint}
        activeLevel={activeLevel}
        defaultNodeId={placementNodeIdOverride || defaultNextNodeId}
        defaultElevationM={defaultLevelElevation}
        availableOptions={availableOptions}
        alreadyPlacedNodes={alreadyPlacedNodes}
        onConfirm={handleConfirmNodePlacement}
      />

      {/* Vertical Riser Modal */}
      {riserSourceNode && (
        <RiserModal
          isOpen={isRiserModalOpen}
          onClose={() => setIsRiserModalOpen(false)}
          sourceNodeId={riserSourceNode}
          sourcePosition={project.node_positions?.[riserSourceNode] || null}
          activeLevel={activeLevel}
          allLevels={allLevels}
          defaultBranchId={getNextBranchId(project.branches, activeLevel)}
          availableOptions={availableOptions}
          nodePositions={project.node_positions}
          floorPlans={project.floor_plans}
          existingDropNodes={
            levelDropGrouping.groups
              .find((g) => g.parentNodeId === riserSourceNode)
              ?.drops.map((d) => d.nodeId) || []
          }
          defaultConduitType={project.parameters.default_conduit_type || 'EMT'}
          drawingSize={drawingSize}
          rotation={rotation}
          onConfirm={handleConfirmRiser}
        />
      )}

      {/* Edit Node Modal */}
      {editingNodeId && (
        <EditNodeModal
          isOpen={Boolean(editingNodeId)}
          onClose={() => setEditingNodeId(null)}
          nodeId={editingNodeId}
          position={project.node_positions?.[editingNodeId] || null}
          allLevels={allLevels}
          connectedBranches={project.branches.filter(
            (b) => b.node_from === editingNodeId || b.node_to === editingNodeId
          )}
          connectedCables={project.cables.filter(
            (c) => c.source_node === editingNodeId || c.dest_node === editingNodeId
          )}
          existingNodeIds={alreadyPlacedNodes}
          equipmentDrops={
            levelDropGrouping.groups.find((g) => g.parentNodeId === editingNodeId)?.drops || []
          }
          onRemoveEquipmentDrop={handleRemoveEquipmentDrop}
          onResetDropBoxPosition={handleResetDropBoxPosition}
          onUpdateBranchExtraCable={handleUpdateBranchExtraCable}
          onUpdateBranchRaceway={handleUpdateBranchRaceway}
          onSave={handleSaveEditedNode}
          onAddRiser={(nodeId) => {
            setEditingNodeId(null);
            setRiserSourceNode(nodeId);
            setIsRiserModalOpen(true);
          }}
          onDeleteNode={(nodeId) => {
            setEditingNodeId(null);
            requestDeleteNode(nodeId);
          }}
        />
      )}

      {/* PDF Page Picker Modal */}
      <PdfPagePickerModal
        isOpen={isPagePickerOpen}
        onClose={() => setIsPagePickerOpen(false)}
        pdfData={currentPlanBuffer}
        currentPage={currentLevelPlan?.pageNumber || 1}
        onSelectPage={handleSelectPdfPage}
      />

      {/* Manage Levels (Rename, Reorder & Default Elevations) Modal */}
      <ManageLevelsModal
        isOpen={isManageLevelsOpen}
        onClose={() => setIsManageLevelsOpen(false)}
        levels={allLevels}
        branches={project.branches}
        nodePositions={project.node_positions}
        floorPlans={project.floor_plans}
        onSave={handleSaveManagedLevels}
      />

      {/* Add New Floor Level Modal */}
      <Dialog
        open={isAddLevelOpen}
        onOpenChange={(open) => {
          if (!open) setIsAddLevelOpen(false);
        }}
      >
        <DialogContent className="max-w-md p-6">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold flex items-center gap-2">
              <Layers className="w-5 h-5 text-blue-600" />
              Add New Floor Level
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Define the level name and optional default cable tray elevation (meters) used for newly placed nodes on this floor.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmAddLevel} className="space-y-4 my-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Level Name
              </label>
              <Input
                value={newLevelName}
                onChange={(e) => {
                  setNewLevelName(e.target.value);
                  setAddLevelError(null);
                }}
                placeholder="e.g. Level 2, Mezzanine, Roof"
                className="text-sm font-semibold"
                autoFocus
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Default Tray Elevation / Height (meters, optional)
              </label>
              <Input
                type="number"
                step="0.1"
                value={newLevelElevation}
                onChange={(e) => {
                  setNewLevelElevation(e.target.value);
                  setAddLevelError(null);
                }}
                placeholder="e.g. 3.2"
                className="text-sm font-mono"
              />
              <p className="text-[10px] text-slate-500 mt-1">
                Used as the default tray elevation when placing nodes on this level. You can modify it anytime in Manage Levels.
              </p>
            </div>

            {addLevelError && (
              <div className="text-xs text-red-600 font-medium bg-red-50 border border-red-200 rounded px-2.5 py-1.5">
                {addLevelError}
              </div>
            )}

            <DialogFooter className="mt-4 pt-3 border-t border-slate-200 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsAddLevelOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={!newLevelName.trim()}
                className="bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                Add Level
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Cascade Delete Confirmation Dialog */}
      <Dialog
        open={Boolean(cascadeNodeToDelete)}
        onOpenChange={(open) => !open && setCascadeNodeToDelete(null)}
      >
        <DialogContent className="max-w-md p-6">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold flex items-center gap-2 text-red-600">
              <AlertTriangle className="w-5 h-5 text-red-600" />
              Delete Node with Connected Branches?
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-600 mt-2">
              Node <span className="font-mono font-bold text-slate-900">{cascadeNodeToDelete}</span> is currently connected to{' '}
              <span className="font-bold text-red-600">
                {project.branches.filter(
                  (b) => b.node_from === cascadeNodeToDelete || b.node_to === cascadeNodeToDelete
                ).length}
              </span>{' '}
              cable tray branch(es).
            </DialogDescription>
          </DialogHeader>

          <p className="text-xs text-slate-500">
            Deleting this node will also remove all cable tray branches connected to it. This action cannot be undone.
          </p>

          <DialogFooter className="mt-4 pt-3 border-t border-slate-200 flex justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCascadeNodeToDelete(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => executeDeleteNode(cascadeNodeToDelete!, true)}
              className="bg-red-600 hover:bg-red-700 text-white flex items-center gap-1.5"
            >
              <Trash2 className="w-4 h-4" />
              Delete Node &amp; Branches
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default FloorPlanViewer;
