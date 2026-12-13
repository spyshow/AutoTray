import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatNumber(val: number, decimals: number = 1): string {
  if (isNaN(val)) return "0.0";
  return val.toFixed(decimals);
}

export function parsePositiveNumberInput(raw: string | number): number | null {
  const s = String(raw ?? '').trim().replace(/,/g, '.');
  if (!s) return null;
  const val = parseFloat(s);
  if (isNaN(val) || !isFinite(val) || val <= 0) return null;
  return val;
}

export function getNextUniqueCableTag(
  existingCables: Array<{ cable_tag?: string }>
): string {
  const existing = new Set(
    existingCables.map(c => String(c.cable_tag || '').trim().toLowerCase())
  );
  let idx = existingCables.length + 1;
  while (existing.has(`c_new_${idx}`)) {
    idx++;
  }
  return `C_NEW_${idx}`;
}

/**
 * Auto-increments trailing or embedded digits in an identifier string while preserving zero-padding.
 * If no digits are found, appends '_1'.
 *
 * Examples:
 * - 'BR_L0_01' -> 'BR_L0_02'
 * - 'BR_L0_02' -> 'BR_L0_03'
 * - 'BR_L1_03' -> 'BR_L1_04'
 * - 'N01' -> 'N02'
 * - 'N011' -> 'N012'
 * - 'NODE_3' -> 'NODE_4'
 * - 'FEEDER' -> 'FEEDER_1'
 */
export function incrementIdentifier(str: string): string {
  if (!str) return "1";
  const match = str.match(/^(.*?)(\d+)(\D*)$/);
  if (!match) {
    return `${str}_1`;
  }
  const prefix = match[1];
  const numStr = match[2];
  const suffix = match[3];
  const nextNum = parseInt(numStr, 10) + 1;
  const padded = String(nextNum).padStart(numStr.length, "0");
  return `${prefix}${padded}${suffix}`;
}

/**
 * Normalizes a floor level string into a concise level code.
 *
 * Examples:
 * - 'Level 0' -> 'L0'
 * - 'Level 1' -> 'L1'
 * - 'Level 2' -> 'L2'
 * - 'Plan -3' -> 'L-3'
 * - 'Level -2' -> 'L-2'
 * - 'L0' -> 'L0'
 * - 'l1' -> 'L1'
 * - 'Roof' -> 'Roof'
 * - 'Mezzanine' -> 'Mezzanine'
 */
export function formatLevelCode(level: string): string {
  if (!level || !level.trim()) return 'L1';
  const trimmed = level.trim();
  const match = trimmed.match(/^(?:Level|Plan)\s*([+-]?\d+)$/i);
  if (match) {
    return `L${match[1]}`;
  }
  const lMatch = trimmed.match(/^L([+-]?\d+)$/i);
  if (lMatch) {
    return `L${lMatch[1]}`;
  }
  return trimmed.replace(/\s+/g, '_');
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Computes the next default sequential branch ID for a given level.
 * Pattern: BR_<LevelCode>_<SerialNumber> (e.g. BR_L0_33, BR_L1_01, BR_L-3_04).
 *
 * Finds existing branches matching the level code (or legacy uncondensed level prefix),
 * extracts the highest serial number, increments by 1, and ensures global uniqueness.
 */
export function getNextBranchId(
  existingBranches: Array<{ branch_id: string; level?: string }>,
  level: string
): string {
  const levelCode = formatLevelCode(level);
  const rawLevelCode = level && level.trim() ? level.trim().replace(/\s+/g, '_') : levelCode;
  const prefix = `BR_${levelCode}_`;

  const existingIdsSet = new Set(
    existingBranches.map((b) => b.branch_id.trim().toLowerCase())
  );

  let maxSerial = 0;
  let maxPadding = 2;

  const levelPatterns = [escapeRegExp(levelCode)];
  if (rawLevelCode.toLowerCase() !== levelCode.toLowerCase()) {
    levelPatterns.push(escapeRegExp(rawLevelCode));
  }
  const regex = new RegExp(`^BR_(?:${levelPatterns.join('|')})_(\\d+)$`, 'i');

  for (const b of existingBranches) {
    const trimmed = b.branch_id.trim();
    const match = trimmed.match(regex);
    if (match) {
      const numStr = match[1];
      const numVal = parseInt(numStr, 10);
      if (!isNaN(numVal) && numVal > maxSerial) {
        maxSerial = numVal;
        if (numStr.length > maxPadding) {
          maxPadding = numStr.length;
        }
      }
    }
  }

  let nextSerial = maxSerial + 1;
  let candidate = `${prefix}${String(nextSerial).padStart(maxPadding, '0')}`;

  while (existingIdsSet.has(candidate.toLowerCase())) {
    nextSerial++;
    candidate = `${prefix}${String(nextSerial).padStart(maxPadding, '0')}`;
  }

  return candidate;
}

/**
 * Condenses a branch ID for compact display on the floor plan canvas
 * by stripping redundant level prefixes (e.g. 'BR_Plan_-3_02' -> 'BR-02',
 * 'BR_L0_33' -> 'BR-33') while preserving full IDs in tooltips, tables, and exports.
 */
export function formatBranchCanvasLabel(branchId: string, activeLevel?: string): string {
  const trimmed = branchId.trim();
  if (!trimmed) return '';

  const serialMatch =
    trimmed.match(/^BR_.+_(\d+[A-Za-z0-9]*)$/i) ||
    trimmed.match(/^BR_(\d+[A-Za-z0-9]*)$/i);
  if (serialMatch) {
    return `BR-${serialMatch[1]}`;
  }

  let result = trimmed;
  if (activeLevel && activeLevel.trim()) {
    const levelCode = formatLevelCode(activeLevel);
    const rawLevelCode = activeLevel.trim().replace(/\s+/g, '_');
    const prefixPatterns = [escapeRegExp(`BR_${levelCode}_`)];
    if (rawLevelCode.toLowerCase() !== levelCode.toLowerCase()) {
      prefixPatterns.push(escapeRegExp(`BR_${rawLevelCode}_`));
    }
    const prefixRegex = new RegExp(`^(?:${prefixPatterns.join('|')})(.+)$`, 'i');
    const strippedMatch = trimmed.match(prefixRegex);
    if (strippedMatch && strippedMatch[1]) {
      result = `BR-${strippedMatch[1]}`;
    }
  }

  return result.length > 12 ? `${result.slice(0, 11)}…` : result;
}

