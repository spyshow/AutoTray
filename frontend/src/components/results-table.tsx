'use client';

import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  useReactTable,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  getExpandedRowModel,
  ColumnDef,
  flexRender,
  SortingState,
  ExpandedState,
  PaginationState,
} from '@tanstack/react-table';
import { BranchSizingResult } from '@/lib/types';
import { getStoredPageSize, setStoredPageSize } from '@/lib/page-size-storage';
import { cn } from '@/lib/utils';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  ChevronRight,
  ChevronDown,
  Search,
  ArrowUpDown,
  Download,
  CheckCircle2,
  AlertOctagon,
  AlertTriangle,
  ArrowUpRight,
  Layers,
  Sparkles,
} from 'lucide-react';

interface ResultsTableProps {
  data: BranchSizingResult[];
  onExportExcel: () => void;
  isExporting?: boolean;
  structuralSafetyMarginPct?: number;
}

export function ResultsTable({ data, onExportExcel, isExporting, structuralSafetyMarginPct = 15 }: ResultsTableProps) {
  const [globalFilter, setGlobalFilter] = useState('');
  const [levelFilter, setLevelFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [expanded, setExpanded] = useState<ExpandedState>({});
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 10,
  });

  // Restore saved page size preference from localStorage
  useEffect(() => {
    const saved = getStoredPageSize('results');
    if (saved && saved !== pagination.pageSize) {
      setPagination(prev => ({ ...prev, pageSize: saved }));
    }
  }, []);

  // Reset page when search or filters change
  useEffect(() => {
    setPagination(prev => ({ ...prev, pageIndex: 0 }));
  }, [globalFilter, levelFilter, statusFilter]);

  // Measure sticky header and toolbar offsets dynamically
  const [headerOffset, setHeaderOffset] = useState(57);
  const [toolbarHeight, setToolbarHeight] = useState(56);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [isDesktop, setIsDesktop] = useState(true);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const media = window.matchMedia('(min-width: 1024px)');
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

  const levels = useMemo(() => {
    const set = new Set(data.map(d => d.level));
    return ['ALL', ...Array.from(set)];
  }, [data]);

  const filteredData = useMemo(() => {
    return data.filter(item => {
      if (levelFilter !== 'ALL' && item.level !== levelFilter) return false;
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
      if (!globalFilter) return true;
      const q = globalFilter.toLowerCase();
      return (
        item.branch_id.toLowerCase().includes(q) ||
        item.node_from.toLowerCase().includes(q) ||
        item.node_to.toLowerCase().includes(q) ||
        item.level.toLowerCase().includes(q) ||
        item.cables_routed.some(c => c.toLowerCase().includes(q))
      );
    });
  }, [data, levelFilter, statusFilter, globalFilter]);

  // Guard against out-of-range page index when rows shrink
  useEffect(() => {
    const maxPageIndex = Math.max(0, Math.ceil(filteredData.length / pagination.pageSize) - 1);
    if (pagination.pageIndex > maxPageIndex) {
      setPagination(prev => ({ ...prev, pageIndex: maxPageIndex }));
    }
  }, [filteredData.length, pagination.pageSize, pagination.pageIndex]);

  const columns = useMemo<ColumnDef<BranchSizingResult>[]>(
    () => [
      {
        id: 'expander',
        header: () => null,
        cell: ({ row }) => {
          return row.getCanExpand() ? (
            <button
              onClick={row.getToggleExpandedHandler()}
              className="p-1 hover:bg-slate-200 rounded transition text-slate-600"
              title="View Routed Cables"
            >
              {row.getIsExpanded() ? (
                <ChevronDown className="h-4 w-4 text-blue-600" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
            </button>
          ) : null;
        },
      },
      {
        accessorKey: 'branch_id',
        header: ({ column }) => (
          <Button
            variant="ghost"
            size="sm"
            className="p-0 hover:bg-transparent font-bold"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          >
            Tray Segment
            <ArrowUpDown className="ml-1 h-3.5 w-3.5" />
          </Button>
        ),
        cell: ({ row }) => (
          <div className="font-mono font-semibold text-slate-900 flex items-center gap-1.5">
            {row.original.branch_id}
          </div>
        ),
      },
      {
        id: 'route_span',
        header: 'Nodes (From ➔ To)',
        cell: ({ row }) => (
          <div className="flex items-center gap-1 text-xs">
            <span className="font-medium text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded">
              {row.original.node_from}
            </span>
            <span className="text-slate-400">➔</span>
            <span className="font-medium text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded">
              {row.original.node_to}
            </span>
          </div>
        ),
      },
      {
        accessorKey: 'level',
        header: 'Level / Raceway',
        cell: ({ row }) => {
          const lvl = row.original.level;
          const isRiser = row.original.branch_type === 'vertical' || lvl.toLowerCase().includes('transition');
          const isConduit = row.original.raceway_type === 'conduit';
          return (
            <div className="flex flex-col gap-1 items-start">
              {isRiser ? (
                <Badge variant="riser" className="text-[11px] font-normal">
                  Vertical Riser
                </Badge>
              ) : (
                <Badge variant="secondary" className="text-[11px] font-normal">
                  {lvl}
                </Badge>
              )}
              {isConduit && (
                <Badge variant="outline" className="text-[10px] bg-teal-50 text-teal-800 border-teal-300 font-semibold">
                  Conduit ({row.original.conduit_type || 'EMT'})
                </Badge>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: 'length_m',
        header: ({ column }) => (
          <Button
            variant="ghost"
            size="sm"
            className="p-0 hover:bg-transparent font-bold text-center"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          >
            Length
            <ArrowUpDown className="ml-1 h-3.5 w-3.5" />
          </Button>
        ),
        cell: ({ row }) => (
          <div className="text-center font-mono font-medium text-slate-800 text-xs">
            {row.original.length_m} m
          </div>
        ),
      },
      {
        accessorKey: 'cable_count',
        header: ({ column }) => (
          <Button
            variant="ghost"
            size="sm"
            className="p-0 hover:bg-transparent font-bold text-center"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          >
            Cables
            <ArrowUpDown className="ml-1 h-3.5 w-3.5" />
          </Button>
        ),
        cell: ({ row }) => (
          <div className="text-center font-medium">
            <span className="font-bold text-slate-900">{row.original.cable_count}</span>
            <div className="text-[10px] text-slate-500">
              P:{row.original.power_cables_count} | C:{row.original.control_cables_count} | D:{row.original.data_cables_count}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'calculated_width_mm',
        header: 'Req. Width / Area',
        cell: ({ row }) => {
          const isConduit = row.original.raceway_type === 'conduit';
          return (
            <div className="text-right font-mono text-slate-700">
              {row.original.calculated_width_mm} {isConduit ? 'mm²' : 'mm'}
            </div>
          );
        },
      },
      {
        accessorKey: 'recommended_commercial_width_mm',
        header: 'Standard Size',
        cell: ({ row }) => {
          if (row.original.raceway_type === 'conduit') {
            const conduits = row.original.conduits || [];
            return (
              <div className="text-center">
                <span className="inline-block bg-teal-900 text-white font-mono font-bold text-xs px-2 py-0.5 rounded">
                  {row.original.conduit_summary || 'Conduit'}
                </span>
                {conduits.length > 0 && (
                  <span className="block text-[10px] text-teal-700 mt-0.5">
                    {conduits.map(c => `${c.category}:${c.trade_size}(${c.fill_pct}%)`).join(' ')}
                  </span>
                )}
              </div>
            );
          }
          const tiers = row.original.tray_tiers ?? 1;
          const isSplit = tiers > 1;
          return (
            <div className="text-center">
              <span
                className={`inline-block font-mono font-bold text-xs px-2 py-0.5 rounded ${
                  isSplit
                    ? 'bg-indigo-900 text-amber-200 ring-1 ring-amber-400/50'
                    : 'bg-slate-900 text-white'
                }`}
              >
                {isSplit
                  ? `${tiers} × ${row.original.recommended_commercial_width_mm} mm`
                  : `W: ${row.original.recommended_commercial_width_mm} mm`}
              </span>
              <span className="block text-[10px] text-slate-500">
                H: {row.original.tray_height_mm} mm
                {isSplit && ` • Total: ${tiers * row.original.recommended_commercial_width_mm} mm`}
              </span>
            </div>
          );
        },
      },
      {
        accessorKey: 'fill_ratio_pct',
        header: ({ column }) => (
          <Button
            variant="ghost"
            size="sm"
            className="p-0 hover:bg-transparent font-bold text-right"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          >
            Fill Ratio (%)
            <ArrowUpDown className="ml-1 h-3.5 w-3.5" />
          </Button>
        ),
        cell: ({ row }) => {
          const fill = row.original.fill_ratio_pct;
          const isConduit = row.original.raceway_type === 'conduit';
          const maxNec = isConduit && row.original.conduits && row.original.conduits.length > 0
            ? Math.min(...row.original.conduits.map(c => c.nec_limit_pct))
            : null;
          const barColor = isConduit
            ? (maxNec !== null && fill > maxNec ? 'bg-red-500' : 'bg-teal-500')
            : (fill > 90 ? 'bg-red-500' : fill > 70 ? 'bg-amber-500' : 'bg-emerald-500');
          return (
            <div className="w-28 space-y-1 ml-auto">
              <div className="flex justify-between text-xs font-mono font-semibold">
                <span>{fill}%</span>
                {maxNec !== null && (
                  <span className="text-[10px] text-slate-400 font-normal">max {maxNec}%</span>
                )}
              </div>
              <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                <div
                  className={`h-full ${barColor}`}
                  style={{ width: `${Math.min(fill, 100)}%` }}
                />
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: 'total_load_kg_m',
        header: ({ column }) => (
          <Button
            variant="ghost"
            size="sm"
            className="p-0 hover:bg-transparent font-bold text-center"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
          >
            Load &amp; Span
            <ArrowUpDown className="ml-1 h-3.5 w-3.5" />
          </Button>
        ),
        cell: ({ row }) => {
          const load = row.original.total_load_kg_m ?? 0;
          const span = row.original.recommended_support_span_m ?? 2.0;
          const count = row.original.supports_count ?? 1;
          const mType = row.original.support_mounting_type === 'wall_cantilever' ? 'Wall' : 'Ceiling';
          const isConduit = row.original.raceway_type === 'conduit';
          return (
            <div className="text-center">
              <span className="font-mono font-bold text-xs text-indigo-900 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200">
                {load} kg/m
              </span>
              <div className="text-[10px] text-slate-500 mt-0.5">
                Span: <strong>{span}m</strong> &bull; {count} {isConduit ? 'clamps' : `supp. (${mType})`}
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => {
          const s = row.original.status;
          const warnings = row.original.warnings || [];
          return (
            <div className="flex flex-col gap-1 items-start">
              {s === 'OK' && (
                <Badge variant="success" className="gap-1">
                  <CheckCircle2 className="h-3 w-3" /> OK
                </Badge>
              )}
              {s === 'OVERFILL_SPLIT_TIER' && (
                <Badge variant="destructive" className="gap-1 animate-pulse">
                  <AlertOctagon className="h-3 w-3" />{' '}
                  {(row.original.tray_tiers ?? 1) > 1
                    ? `${row.original.tray_tiers}-Tier Split`
                    : 'Overfill Split'}
                </Badge>
              )}
              {s !== 'OK' && s !== 'OVERFILL_SPLIT_TIER' && (
                <Badge variant="secondary">EMPTY</Badge>
              )}
              {warnings.map((w, idx) => (
                <Badge
                  key={idx}
                  variant="outline"
                  className="text-[10px] bg-amber-50 text-amber-800 border-amber-300 font-normal flex items-center gap-1 max-w-[220px] truncate"
                  title={w}
                >
                  <AlertTriangle className="h-2.5 w-2.5 text-amber-600 shrink-0" />
                  <span className="truncate">{w}</span>
                </Badge>
              ))}
            </div>
          );
        },
      },
    ],
    []
  );

  const table = useReactTable({
    data: filteredData,
    columns,
    state: {
      sorting,
      expanded,
      pagination,
    },
    onSortingChange: setSorting,
    onExpandedChange: setExpanded,
    onPaginationChange: setPagination,
    autoResetPageIndex: false,
    getRowCanExpand: row => (row.original.cables_detail?.length || 0) > 0 || (row.original.cables_routed?.length || 0) > 0,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
  });

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
      {/* Controls Bar - Sticky right under App Header */}
      <div
        ref={toolbarRef}
        style={{ top: `${headerOffset}px` }}
        className="sticky z-20 bg-white/95 backdrop-blur-sm rounded-t-xl border-b border-slate-200 p-3 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-3 transition-[top] duration-75"
      >
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search branch, nodes, cables..."
              value={globalFilter}
              onChange={e => setGlobalFilter(e.target.value)}
              className="pl-8 text-xs h-9 bg-slate-50"
            />
          </div>

          {/* Level Filter */}
          <select
            value={levelFilter}
            onChange={e => setLevelFilter(e.target.value)}
            className="text-xs h-9 rounded-md border border-slate-300 bg-slate-50 px-2 py-1 text-slate-700"
          >
            {levels.map(l => (
              <option key={l} value={l}>
                {l === 'ALL' ? 'All Elevations' : l}
              </option>
            ))}
          </select>

          {/* Status Filter */}
          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            className="text-xs h-9 rounded-md border border-slate-300 bg-slate-50 px-2 py-1 text-slate-700"
          >
            <option value="ALL">All Statuses</option>
            <option value="OK">OK Only</option>
            <option value="OVERFILL_SPLIT_TIER">Multi-Tier Split Only</option>
            <option value="EMPTY">Empty Trays</option>
          </select>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
          <Button
            onClick={onExportExcel}
            disabled={isExporting}
            variant="default"
            size="sm"
            className="bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
          >
            <Download className="h-4 w-4 mr-1.5" />
            {isExporting ? 'Generating...' : 'Export Excel Report'}
          </Button>
        </div>
      </div>

      {/* Sizing Table */}
      <Table containerClassName={isDesktop ? "overflow-visible min-w-full" : "overflow-x-auto min-w-full"}>
        <TableHeader>
          {table.getHeaderGroups().map(headerGroup => (
            <TableRow key={headerGroup.id} className="bg-slate-100 hover:bg-slate-100 border-b border-slate-200">
              {headerGroup.headers.map(header => (
                <TableHead
                  key={header.id}
                  style={isDesktop ? { top: `${headerOffset + toolbarHeight}px` } : undefined}
                  className={cn(
                    "bg-slate-100 border-b border-slate-200 text-xs font-bold text-slate-700 py-3 whitespace-nowrap",
                    isDesktop && "sticky z-10 shadow-xs"
                  )}
                >
                  {header.isPlaceholder
                    ? null
                    : flexRender(header.column.columnDef.header, header.getContext())}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
          <TableBody>
            {table.getRowModel().rows?.length ? (
              table.getRowModel().rows.map(row => {
                const isZebra = row.index % 2 === 1;
                return (
                  <React.Fragment key={row.id}>
                    <TableRow
                      data-state={row.getIsSelected() && 'selected'}
                      className={
                        row.getIsExpanded()
                          ? 'bg-blue-50/50 hover:bg-blue-50/70 border-b border-blue-200/50'
                          : isZebra
                          ? 'bg-slate-50/70 hover:bg-slate-100/80 border-b border-slate-200/80'
                          : 'bg-white hover:bg-slate-50/80 border-b border-slate-200/80'
                      }
                    >
                      {row.getVisibleCells().map(cell => (
                        <TableCell key={cell.id} className="text-xs py-2.5">
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </TableCell>
                      ))}
                    </TableRow>

                  {/* Expandable Sub-Row (Routed Cables List & Structural Breakdown) */}
                  {row.getIsExpanded() && (
                    <TableRow className="bg-slate-50/70 hover:bg-slate-50/70 border-b-2 border-slate-200">
                      <TableCell colSpan={columns.length} className="p-4">
                        <div className="rounded-lg border border-slate-200 bg-white p-3 shadow-inner space-y-3">
                          {/* Structural Loading & Support Analysis Card */}
                          {(() => {
                            const isConduit = row.original.raceway_type === 'conduit';
                            return (
                              <>
                                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                                  <div>
                                    <span className="text-[10px] text-slate-500 block uppercase font-medium">Cables Weight</span>
                                    <strong className="text-slate-800 font-mono">{row.original.cable_load_kg_m ?? 0} kg/m</strong>
                                  </div>
                                  <div>
                                    <span className="text-[10px] text-slate-500 block uppercase font-medium">
                                      {isConduit ? 'Conduit Type' : 'Tray Steel Weight'}
                                    </span>
                                    <strong className="text-slate-800 font-mono">
                                      {isConduit ? (row.original.conduit_type || 'EMT') : `${row.original.tray_dead_load_kg_m ?? 0} kg/m`}
                                    </strong>
                                  </div>
                                  <div>
                                    <span className="text-[10px] text-slate-500 block uppercase font-medium">
                                      Design Load (+{structuralSafetyMarginPct}%)
                                    </span>
                                    <strong className="text-indigo-700 font-mono">{row.original.total_load_kg_m ?? 0} kg/m</strong>
                                  </div>
                                  <div>
                                    <span className="text-[10px] text-slate-500 block uppercase font-medium">
                                      {isConduit ? 'Clamp Span (NEC)' : 'Safe Span (IEC 61537)'}
                                    </span>
                                    <strong className="text-emerald-700 font-mono">{row.original.recommended_support_span_m ?? 2.0} m</strong>
                                  </div>
                                  <div>
                                    <span className="text-[10px] text-slate-500 block uppercase font-medium">
                                      {isConduit
                                        ? 'Conduit Clamps / Straps'
                                        : `Supports (${row.original.support_mounting_type === 'wall_cantilever' ? 'Wall' : 'Ceiling'})`}
                                    </span>
                                    <strong className="text-amber-700 font-mono">{row.original.supports_count ?? 1} pcs</strong>
                                    {!isConduit && (
                                      <span className="text-[10px] text-slate-400 ml-1">({row.original.load_utilization_pct ?? 0}% util)</span>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center justify-between mb-1">
                                  <span className="font-semibold text-xs text-slate-800 flex items-center gap-1.5">
                                    <Layers className="h-3.5 w-3.5 text-blue-600" />
                                    Cables Routed in {isConduit ? 'Conduit' : 'Tray'} [{row.original.branch_id}] ({row.original.cable_count} items)
                                  </span>
                                  <div className="text-[11px] text-slate-500 flex items-center gap-2">
                                    <span>Length: <strong className="font-mono text-slate-700">{row.original.length_m} m</strong></span>
                                    <span>&bull;</span>
                                    {isConduit ? (
                                      <span>Raceway: <strong className="font-mono text-teal-700">{row.original.conduit_summary || row.original.conduit_type || 'EMT'}</strong></span>
                                    ) : (
                                      <span>Tray Side Height: <strong className="font-mono text-slate-700">{row.original.tray_height_mm} mm</strong></span>
                                    )}
                                  </div>
                                </div>

                                <div className="overflow-x-auto max-h-56 text-xs">
                                  <table className="w-full text-left border-collapse">
                                    <thead>
                                      <tr className="border-b border-slate-200 text-slate-600 font-semibold bg-slate-50">
                                        <th className="p-1.5">Cable Tag</th>
                                        <th className="p-1.5">Source ➔ Dest</th>
                                        <th className="p-1.5">Category</th>
                                        <th className="p-1.5">Formation</th>
                                        <th className="p-1.5 text-right">OD (mm)</th>
                                        <th className="p-1.5 text-right">Qty</th>
                                        <th className="p-1.5 text-right">{isConduit ? 'Area (mm²)' : 'Width (mm)'}</th>
                                        <th className="p-1.5 text-right">Weight (kg/m)</th>
                                        <th className="p-1.5 text-right">Total Wt (kg)</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {row.original.cables_detail && row.original.cables_detail.length > 0 ? (
                                        row.original.cables_detail.map((cd, idx) => (
                                          <tr key={idx} className={idx % 2 === 1 ? 'bg-slate-50/70 hover:bg-slate-100/70' : 'bg-white hover:bg-slate-50/80'}>
                                            <td className="p-1.5 font-mono font-medium text-slate-900">{cd.cable_tag}</td>
                                            <td className="p-1.5 text-slate-600">{cd.source_node} ➔ {cd.dest_node}</td>
                                            <td className="p-1.5">
                                              <Badge
                                                variant="outline"
                                                className={`text-[10px] uppercase ${
                                                  cd.cable_type === 'power'
                                                    ? 'border-amber-300 text-amber-800 bg-amber-50'
                                                    : 'border-blue-300 text-blue-800 bg-blue-50'
                                                }`}
                                              >
                                                {cd.cable_type}
                                              </Badge>
                                            </td>
                                            <td className="p-1.5">
                                              {cd.formation ? (
                                                <Badge variant="secondary" className="text-[10px] font-normal">
                                                  {cd.formation === 'trefoil' ? 'Trefoil (Δ)' : cd.formation === 'flat_touching' ? 'Flat Touching' : 'Flat Spaced'}
                                                </Badge>
                                              ) : (
                                                <span className="text-slate-400 text-[11px]">-</span>
                                              )}
                                            </td>
                                            <td className="p-1.5 text-right font-mono">{cd.od_mm}</td>
                                            <td className="p-1.5 text-right font-mono">{cd.count}</td>
                                            <td className="p-1.5 text-right font-mono font-semibold text-slate-800">
                                              {cd.width_contribution_mm} {isConduit ? 'mm²' : 'mm'}
                                            </td>
                                            <td className="p-1.5 text-right font-mono text-slate-700">
                                              {cd.weight_kg_m ?? '-'}
                                            </td>
                                            <td className="p-1.5 text-right font-mono font-semibold text-slate-800">
                                              {cd.total_weight_kg ? `${cd.total_weight_kg} kg` : '-'}
                                            </td>
                                          </tr>
                                        ))
                                      ) : (
                                        row.original.cables_routed.map((tag, idx) => (
                                          <tr key={idx} className="hover:bg-slate-50">
                                            <td className="p-1.5 font-mono font-medium text-slate-900">{tag}</td>
                                            <td colSpan={8} className="p-1.5 text-slate-500 italic">Routed via shortest path</td>
                                          </tr>
                                        ))
                                      )}
                                    </tbody>
                                  </table>
                                </div>
                              </>
                            );
                          })()}
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </React.Fragment>
                );
              })
            ) : (
              <TableRow>
                <TableCell colSpan={columns.length} className="h-24 text-center text-slate-500">
                  No branch sizing records found matching query.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>

        {/* Pagination Bar */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3 border-t border-slate-200 bg-slate-50 text-xs rounded-b-xl">
          <div className="flex flex-wrap items-center gap-3 text-slate-500">
            <span>Showing {table.getRowModel().rows.length} of {filteredData.length} branches</span>
            <div className="flex items-center gap-1.5 border-l border-slate-200 pl-3">
              <span>Lines per page:</span>
              <select
                value={pagination.pageSize}
                onChange={e => {
                  const newSize = Number(e.target.value);
                  setStoredPageSize(newSize, 'results');
                  setPagination({ pageIndex: 0, pageSize: newSize });
                }}
                className="h-7 px-2 text-xs bg-white border border-slate-300 rounded font-medium text-slate-700 focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer"
              >
                {[10, 20, 50, 100].map(size => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
              className="h-8 px-3 text-xs"
            >
              Previous
            </Button>
            <span className="font-semibold text-slate-700">
              Page {table.getState().pagination.pageIndex + 1} of {table.getPageCount() || 1}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
              className="h-8 px-3 text-xs"
            >
              Next
            </Button>
          </div>
        </div>
      </div>
  );
}
