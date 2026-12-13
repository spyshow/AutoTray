import math
import re
from typing import List, Dict, Tuple, Set, Optional, Any
import networkx as nx

from .models import (
    CalculationParameters,
    Branch,
    Cable,
    BranchSizingResult,
    CableRoutingResult,
    CableRoutedDetail,
    CalculationSummary,
    Diagnostics,
    CalculationResponse,
    BranchStatus,
    ConduitSizingItem,
    TrayBomItem,
    ConduitBomItem,
    AccessoryBomItem,
    CableBomItem,
    FittingBomItem,
    ReducerBomItem,
    BillOfMaterials,
    NodeFittingConfig,
    NodePortReducer,
    ConnectedBranchInfo,
    CalculatedNodeFitting,
    FittingType,
    ReducerType,
)
from .cable_catalog import lookup_catalog_cable_od, lookup_catalog_cable_weight_kg_km

FITTING_TYPE_NAMES = {
    "horizontal_tee": "Equal Tee (Horizontal Tee)",
    "horizontal_half_tee": "Half Equal Tee (Offset Branch)",
    "horizontal_cross": "Crosspiece (4-Way Cross)",
    "horizontal_elbow_90": "90° Flat Bend (Horizontal 90°)",
    "horizontal_elbow_45": "45° Flat Bend (Horizontal 45°)",
    "vertical_inside_riser": "90° Inside Riser Bend (Upward)",
    "vertical_outside_riser": "90° Outside Riser Bend (Downward)",
    "vertical_inside_riser_45": "45° Inside Riser Bend (Upward)",
    "vertical_outside_riser_45": "45° Outside Riser Bend (Downward)",
    "vertical_downward_tee": "Vertical Downward Skewed Tee",
    "vertical_upward_tee": "Vertical Upward Skewed Tee",
    "skewed_downward_bend": "Right Downward Skewed Bend",
    "electrical_board_outlet": "Electrical Board Outlet / Drop Flange",
    "straight_coupler": "Straight Splice Coupler",
    "closed_bend": "Closed Bend / Terminal End",
    "end_cap": "End Cap / Terminal Drop",
    "none": "None / Pass-Through",
}

STANDARD_COMMERCIAL_WIDTHS = [50, 75, 100, 150, 200, 300, 400, 450, 500, 600, 700]

NEC_CONDUIT_TRADE_SIZES = ['1/2"', '3/4"', '1"', '1-1/4"', '1-1/2"', '2"', '2-1/2"', '3"', '3-1/2"', '4"']

# NEC Chapter 9 Table 4 100% internal cross-sectional area (mm^2)
NEC_CONDUIT_INTERNAL_AREA_MM2: Dict[str, Dict[str, float]] = {
    "EMT": {
        '1/2"': 196.0, '3/4"': 343.0, '1"': 556.0, '1-1/4"': 968.0, '1-1/2"': 1314.0,
        '2"': 2165.0, '2-1/2"': 3783.0, '3"': 5701.0, '3-1/2"': 7451.0, '4"': 9521.0,
    },
    "RGS": {
        '1/2"': 204.0, '3/4"': 353.0, '1"': 573.0, '1-1/4"': 984.0, '1-1/2"': 1333.0,
        '2"': 2198.0, '2-1/2"': 3137.0, '3"': 4840.0, '3-1/2"': 6461.0, '4"': 8316.0,
    },
    "PVC": {
        '1/2"': 184.0, '3/4"': 327.0, '1"': 535.0, '1-1/4"': 938.0, '1-1/2"': 1282.0,
        '2"': 2127.0, '2-1/2"': 3029.0, '3"': 4693.0, '3-1/2"': 6277.0, '4"': 8091.0,
    },
    "FMC": {
        '1/2"': 204.0, '3/4"': 344.0, '1"': 527.0, '1-1/4"': 824.0, '1-1/2"': 1198.0,
        '2"': 2107.0, '2-1/2"': 3167.0, '3"': 4560.0, '3-1/2"': 6194.0, '4"': 8107.0,
    },
}


def nec_fill_limit_pct(cable_count: int) -> float:
    """NEC Chapter 9 Table 1 allowable fill percentage: 53% (1), 31% (2), 40% (3+)."""
    if cable_count <= 1:
        return 53.0
    if cable_count == 2:
        return 31.0
    return 40.0


def size_conduit_category_group(
    cables_in_cat: List[Cable],
    category_name: str,
    conduit_type: str,
    parameters: CalculationParameters,
) -> Tuple[List[ConduitSizingItem], List[str]]:
    """Size one cable category group into NEC trade-size conduits, splitting parallel conduits above 4\"."""
    c_type = conduit_type if conduit_type in NEC_CONDUIT_INTERNAL_AREA_MM2 else "EMT"
    area_table = NEC_CONDUIT_INTERNAL_AREA_MM2[c_type]
    max_area_4in = area_table['4"']

    individual_cables: List[Tuple[float, str]] = []
    for c in cables_in_cat:
        eff_od = get_effective_cable_od(c, parameters)
        area_mm2 = math.pi * (eff_od ** 2) / 4.0
        for _ in range(max(1, c.count)):
            individual_cables.append((area_mm2, c.cable_tag))

    if not individual_cables:
        return [], []

    individual_cables.sort(key=lambda x: x[0], reverse=True)
    warnings: List[str] = []

    # Guard for oversized single cable exceeding 4" 53% limit
    oversized: List[Tuple[float, str]] = []
    normal: List[Tuple[float, str]] = []
    max_single_allowable = max_area_4in * 0.53
    for area_val, tag in individual_cables:
        if area_val > max_single_allowable:
            oversized.append((area_val, tag))
            warnings.append(
                f"Cable '{tag}' ({round(area_val, 1)} mm²) exceeds 4\" {c_type} 53% NEC limit ({round(max_single_allowable, 1)} mm²)"
            )
        else:
            normal.append((area_val, tag))

    buckets: List[List[float]] = []
    for area_val, _ in oversized:
        buckets.append([area_val])

    if normal:
        n_conduits = 1
        while True:
            cand_buckets: List[List[float]] = [[] for _ in range(n_conduits)]
            cand_sums = [0.0 for _ in range(n_conduits)]
            for area_val, _ in normal:
                min_idx = min(range(n_conduits), key=lambda idx: cand_sums[idx])
                cand_buckets[min_idx].append(area_val)
                cand_sums[min_idx] += area_val

            all_fit = True
            for b_list, b_sum in zip(cand_buckets, cand_sums):
                if not b_list:
                    continue
                limit = nec_fill_limit_pct(len(b_list)) / 100.0
                if b_sum > max_area_4in * limit:
                    all_fit = False
                    break

            if all_fit or n_conduits >= len(normal):
                buckets.extend([b_list for b_list in cand_buckets if b_list])
                break
            n_conduits += 1

    grouped: Dict[str, Dict[str, Any]] = {}
    for b_list in buckets:
        k = len(b_list)
        b_area = sum(b_list)
        limit_pct = nec_fill_limit_pct(k)
        limit_frac = limit_pct / 100.0

        chosen_ts = '4"'
        for ts in NEC_CONDUIT_TRADE_SIZES:
            if b_area <= area_table[ts] * limit_frac:
                chosen_ts = ts
                break

        internal_area = area_table[chosen_ts]
        fill_pct = round((b_area / internal_area) * 100.0, 1)

        if chosen_ts not in grouped:
            grouped[chosen_ts] = {
                "category": category_name,
                "conduit_type": c_type,
                "trade_size": chosen_ts,
                "quantity": 0,
                "cable_count": 0,
                "cable_area_mm2": 0.0,
                "internal_area_mm2": internal_area,
                "nec_limit_pct": limit_pct,
                "fill_pct": 0.0,
            }
        g = grouped[chosen_ts]
        g["quantity"] += 1
        g["cable_count"] += k
        g["cable_area_mm2"] = round(g["cable_area_mm2"] + b_area, 2)
        g["nec_limit_pct"] = min(g["nec_limit_pct"], limit_pct)
        g["fill_pct"] = max(g["fill_pct"], fill_pct)

    size_order = {ts: idx for idx, ts in enumerate(NEC_CONDUIT_TRADE_SIZES)}
    items = [
        ConduitSizingItem(**data)
        for _, data in sorted(grouped.items(), key=lambda x: size_order.get(x[0], 999))
    ]
    return items, warnings


def format_conduit_summary(conduits: List[ConduitSizingItem]) -> str:
    if not conduits:
        return ""
    if len(conduits) == 1:
        c = conduits[0]
        return f"{c.quantity} × {c.trade_size} {c.conduit_type}"
    cat_short = {"power": "P", "control": "C", "data": "D", "empty": "Empty"}
    parts = []
    for c in conduits:
        tag = cat_short.get(c.category, c.category[:1].upper())
        parts.append(f"{c.quantity} × {c.trade_size} {c.conduit_type} ({tag})")
    return " + ".join(parts)

# Standard IEC 61537 / NEMA VE 1 Safe Working Load (SWL) curves for industrial cable trays
LOAD_SPAN_CURVES: Dict[int, List[Dict[str, float]]] = {
    60: [
        {"span_m": 3.0, "allowable_kg_m": 40.0},
        {"span_m": 2.5, "allowable_kg_m": 75.0},
        {"span_m": 2.0, "allowable_kg_m": 125.0},
        {"span_m": 1.5, "allowable_kg_m": 220.0},
    ],
    100: [
        {"span_m": 3.0, "allowable_kg_m": 65.0},
        {"span_m": 2.5, "allowable_kg_m": 110.0},
        {"span_m": 2.0, "allowable_kg_m": 180.0},
        {"span_m": 1.5, "allowable_kg_m": 320.0},
    ],
}


def resolve_cable_weight_kg_m(cable: Any, eff_od: float = 15.0) -> float:
    """Resolve linear cable weight (kg/m) via multi-tier lookup (explicit, catalog, empirical density)."""
    explicit_m = getattr(cable, "weight_kg_m", None)
    if explicit_m is not None and explicit_m > 0:
        return float(explicit_m)
    explicit_km = getattr(cable, "weight_kg_km", None)
    if explicit_km is not None and explicit_km > 0:
        return float(explicit_km) / 1000.0

    c_type = str(getattr(cable, "cable_type", "") or "")
    cat_wt = lookup_catalog_cable_weight_kg_km(c_type)
    if cat_wt is not None and cat_wt > 0:
        return float(cat_wt) / 1000.0

    od = eff_od if eff_od > 0 else 15.0
    cat = (getattr(cable, "category", None) or "").lower()
    density = 0.0022
    if "ctrl" in cat or "control" in cat:
        density = 0.0018
    elif "sig" in cat or "data" in cat or "bus" in cat:
        density = 0.0014

    est = round(od * od * density, 3)
    return max(est, 0.05)


def calculate_tray_dead_load_kg_m(
    width_mm: int,
    height_mm: float = 60.0,
    thickness_mm: float = 1.5,
    has_cover: bool = False,
) -> float:
    """Calculate tray steel dead load per meter (kg/m) factoring thickness and optional cover."""
    steel_density = 7850.0
    t = max(thickness_mm, 0.8) * 1e-3
    perimeter_m = (width_mm + 2 * height_mm + 30) * 1e-3
    tray_body_kg_m = perimeter_m * t * steel_density * 0.85
    cover_kg_m = 0.0
    if has_cover:
        cover_perimeter_m = (width_mm + 30) * 1e-3
        cover_thickness_m = 1.2 * 1e-3
        cover_kg_m = cover_perimeter_m * cover_thickness_m * steel_density
    return round(tray_body_kg_m + cover_kg_m, 2)


def calculate_optimal_support_span(
    total_load_kg_m: float,
    tray_height_mm: float = 60.0,
) -> Tuple[float, float, float]:
    """Evaluate IEC 61537 / NEMA VE 1 curve to determine maximum safe support span (m)."""
    curve_key = 100 if tray_height_mm >= 90 else 60
    curve = LOAD_SPAN_CURVES[curve_key]
    for entry in curve:
        if total_load_kg_m <= entry["allowable_kg_m"]:
            util = round((total_load_kg_m / entry["allowable_kg_m"]) * 100.0, 1)
            return entry["span_m"], entry["allowable_kg_m"], util
    min_entry = curve[-1]
    util = round((total_load_kg_m / min_entry["allowable_kg_m"]) * 100.0, 1)
    return min_entry["span_m"], min_entry["allowable_kg_m"], util


def calculate_branch_supports_count(
    length_m: float,
    span_m: float,
    near_fitting_count: int = 0,
) -> int:
    """NEMA VE-2 support counting: linear interval spans + dedicated fitting proximity supports."""
    if length_m <= 0:
        return 0
    linear = max(1, math.ceil(length_m / span_m))
    return linear + near_fitting_count


def get_effective_cable_od(cable: Cable, parameters: CalculationParameters) -> float:
    """Return explicit cable OD or resolve it from default settings / technical catalog based on cable type."""
    if cable.od_mm is not None and cable.od_mm > 0:
        return cable.od_mm

    c_type_raw = str(cable.cable_type or "").strip()
    c_type_lower = c_type_raw.lower()
    c_type_clean = re.sub(r"\s*(?:mm²|mm2|sqmm|\bmm\b)\s*$", "", c_type_lower, flags=re.IGNORECASE).strip()

    if parameters.custom_od_by_type:
        # Pass 1: exact match (unit-stripped or raw lowercase)
        for k, v in parameters.custom_od_by_type.items():
            k_lower = k.strip().lower()
            k_clean = re.sub(r"\s*(?:mm²|mm2|sqmm|\bmm\b)\s*$", "", k_lower, flags=re.IGNORECASE).strip()
            if not k_clean or not c_type_clean or v <= 0:
                continue
            if k_clean == c_type_clean or k_lower == c_type_lower:
                return float(v)
        # Pass 2: bounded token match for non-numeric-spec custom names (e.g. "PROFINET" in "PROFINET CAT6")
        for k, v in parameters.custom_od_by_type.items():
            k_lower = k.strip().lower()
            k_clean = re.sub(r"\s*(?:mm²|mm2|sqmm|\bmm\b)\s*$", "", k_lower, flags=re.IGNORECASE).strip()
            if not k_clean or not c_type_clean or v <= 0:
                continue
            if re.search(r"\d+\s*[xXgG*×/]\s*\d+", k_clean):
                continue
            if re.search(rf"(?<![\da-z.]){re.escape(k_clean)}(?![\da-z.])", c_type_clean):
                return float(v)

    # Technical handbook catalog lookup (e.g. 4x50 -> 32.1, 4x240 -> 70.2, 3x16 -> 18.4)
    catalog_od = lookup_catalog_cable_od(c_type_raw)
    if catalog_od is not None and catalog_od > 0:
        return catalog_od

    if any(k in c_type_lower for k in ["pwr", "power", "feeder", "motor", "mv", "lv", "400v"]):
        return parameters.default_power_od_mm
    elif any(k in c_type_lower for k in ["sig", "signal", "sensor", "thermocouple", "instrument"]):
        return parameters.default_signal_od_mm
    elif any(k in c_type_lower for k in ["data", "bus", "eth", "net", "cat", "fiber", "prof", "modbus"]):
        return parameters.default_data_od_mm
    elif any(k in c_type_lower for k in ["ctrl", "control", "24v"]):
        return parameters.default_control_od_mm

    return parameters.default_global_od_mm


def is_single_core_power(c: Cable) -> bool:
    """Detect if a power cable is single-core (1-core)."""
    s = str(c.cable_type or "").strip().lower()
    if re.search(r"^(?:1\s*[xX\*\/]|1\s*(?:c|core|cores)\b|1c_)", s):
        return True
    if any(k in s for k in ["1 core", "1core", "1-core", "single core", "single-core"]):
        return True
    return False


def get_single_core_formation(c: Cable, default_formation: Optional[str]) -> str:
    """Resolve formation ('trefoil', 'flat_touching', 'flat_spaced') for single-core cable."""
    if getattr(c, "formation", None):
        f = str(c.formation).strip().lower()
        if f in ("trefoil", "trifoly", "tri"):
            return "trefoil"
        if "touch" in f or "near" in f:
            return "flat_touching"
        if "space" in f:
            return "flat_spaced"
    f_def = str(default_formation or "trefoil").strip().lower()
    if "touch" in f_def or "near" in f_def:
        return "flat_touching"
    if "space" in f_def:
        return "flat_spaced"
    return "trefoil"


def calculate_power_cable_width(c: Cable, od_mm: float, default_formation: Optional[str]) -> tuple[float, str, float]:
    """
    Calculate floor width contribution (mm), resolved formation, and vertical bundle height (mm).
    - Multi-core power: single layer with 1 OD spacing (w = 2.0 * OD * count, h = OD).
    - Single-core power:
      * trefoil ('trifoly'):
        triplets = count // 3
        remainder = count % 3
        width = triplets * 2.0 * OD + remainder * (2/3 if count == 1 else 1.0) * OD
        bundle_height = OD * (1.0 + sqrt(3)/2.0) ≈ 1.866 * OD
      * flat_touching ('near each other'):
        width = 1.0 * OD * count
        bundle_height = OD
      * flat_spaced:
        width = 2.0 * OD * count
        bundle_height = OD
    """
    if not is_single_core_power(c):
        return (od_mm * 2.0 * c.count, "flat_spaced", od_mm)

    formation = get_single_core_formation(c, default_formation)
    if formation == "trefoil":
        full_trefoils = c.count // 3
        rem = c.count % 3
        rem_factor = (2.0 / 3.0) if c.count == 1 else 1.0
        w = (full_trefoils * 2.0 * od_mm) + (rem * rem_factor * od_mm)
        bundle_h = od_mm * (1.0 + (math.sqrt(3.0) / 2.0))
        return (w, "trefoil", bundle_h)
    elif formation == "flat_touching":
        return (od_mm * 1.0 * c.count, "flat_touching", od_mm)
    else:  # flat_spaced
        return (od_mm * 2.0 * c.count, "flat_spaced", od_mm)


def levenshtein_distance(s1: str, s2: str) -> int:
    """Calculates Levenshtein edit distance between two strings."""
    if s1 == s2:
        return 0
    if not s1:
        return len(s2)
    if not s2:
        return len(s1)
    prev = list(range(len(s2) + 1))
    for i, c1 in enumerate(s1):
        curr = [i + 1]
        for j, c2 in enumerate(s2):
            ins = prev[j + 1] + 1
            dele = curr[j] + 1
            sub = prev[j] + (c1 != c2)
            curr.append(min(ins, dele, sub))
        prev = curr
    return prev[-1]


def strip_leading_zeros_in_numbers(s: str) -> str:
    """Strips leading zeros in number sequences (e.g. N024 -> N24, 005 -> 5)."""
    return re.sub(r"(?<=\D)0+(?=\d)|^0+(?=\d)", "", s)


def find_node_suggestion(target: str, existing_nodes: Set[str], exclude: Optional[str] = None) -> Optional[str]:
    """Finds the most likely intended node name if there is a typo or transposition."""
    target_clean = target.strip().upper()
    exclude_clean = exclude.strip().upper() if exclude else None
    target_normalized = strip_leading_zeros_in_numbers(target_clean)
    best_candidate = None
    min_dist = 999
    # Sort nodes for deterministic selection
    for n in sorted(existing_nodes):
        n_clean = n.strip().upper()
        if exclude_clean and n_clean == exclude_clean:
            continue
        if n_clean == target_clean:
            return n

        # Do NOT treat intentional zero-padded nodes (e.g. N024 vs N24) as typos of each other
        if target_normalized == strip_leading_zeros_in_numbers(n_clean):
            continue

        d = levenshtein_distance(target_clean, n_clean)
        if d <= 2 and d < min_dist:
            min_dist = d
            best_candidate = n
    # If no candidate found excluding exclude, try including it as fallback
    if not best_candidate and exclude_clean:
        for n in sorted(existing_nodes):
            n_clean = n.strip().upper()
            if n_clean == target_clean:
                return n
            if target_normalized == strip_leading_zeros_in_numbers(n_clean):
                continue
            d = levenshtein_distance(target_clean, n_clean)
            if d <= 2 and d < min_dist:
                min_dist = d
                best_candidate = n
    return best_candidate


def detect_default_fitting_type(connected: List[ConnectedBranchInfo]) -> str:
    count = len(connected)
    if count == 0:
        return "none"
    if count == 1:
        return "end_cap"
    if count == 2:
        has_vertical = any(b.branch_type == "vertical" for b in connected)
        has_horizontal = any(b.branch_type == "horizontal" for b in connected)
        levels = {b.level for b in connected}
        if (has_vertical and has_horizontal) or len(levels) > 1:
            return "vertical_inside_riser"
        return "horizontal_elbow_90"
    if count == 3:
        return "horizontal_tee"
    return "horizontal_cross"


def is_45_deg_fitting(fitting_type: str) -> bool:
    return fitting_type in ("horizontal_elbow_45", "vertical_inside_riser_45", "vertical_outside_riser_45")


def calculate_network_node_fittings(
    branches: List[Branch],
    branch_results: Optional[List[BranchSizingResult]] = None,
    user_configs: Optional[Dict[str, NodeFittingConfig]] = None,
    default_tray_height_mm: float = 60.0,
) -> List[CalculatedNodeFitting]:
    sizing_map = {r.branch_id: r for r in (branch_results or [])}
    node_branches_map: Dict[str, List[ConnectedBranchInfo]] = {}
    node_levels_map: Dict[str, Set[str]] = {}
    canonical_nodes: Dict[str, str] = {}
    user_configs_by_upper: Dict[str, NodeFittingConfig] = {
        k.strip().upper(): v for k, v in (user_configs or {}).items()
    }

    def get_canon(node_str: str) -> str:
        s = (node_str or "").strip()
        key = s.upper()
        if key not in canonical_nodes:
            canonical_nodes[key] = s
        return canonical_nodes[key]

    tray_branches = [b for b in branches if (getattr(b, "raceway_type", "tray") or "tray") != "conduit"]
    for b in tray_branches:
        f = get_canon(b.node_from or "")
        t = get_canon(b.node_to or "")
        res = sizing_map.get(b.branch_id)
        width = res.recommended_commercial_width_mm if res else 100
        height = b.tray_height_mm or default_tray_height_mm or 60.0
        tiers = max(1, int(getattr(res, "tray_tiers", 1) or 1)) if res else 1

        b_info = ConnectedBranchInfo(
            branch_id=b.branch_id,
            node_from=f,
            node_to=t,
            level=b.level or "Level 1",
            branch_type=b.branch_type or "horizontal",
            width_mm=width,
            height_mm=height,
            length_m=b.length_m or 0.0,
            tiers=tiers,
        )

        if f:
            node_branches_map.setdefault(f, []).append(b_info)
            node_levels_map.setdefault(f, set()).add(b.level or "Level 1")
        if t and t != f:
            node_branches_map.setdefault(t, []).append(b_info)
            node_levels_map.setdefault(t, set()).add(b.level or "Level 1")

    calculated_nodes: List[CalculatedNodeFitting] = []
    for node_id, connected in node_branches_map.items():
        levels = sorted(list(node_levels_map.get(node_id, {"Level 1"})))
        level_display = " / ".join(levels)
        detected_type = detect_default_fitting_type(connected)
        user_cfg = user_configs_by_upper.get(node_id.upper())
        selected_type = user_cfg.fitting_type if (user_cfg and user_cfg.fitting_type) else detected_type
        user_override = bool(user_cfg and user_cfg.user_override and user_cfg.fitting_type)

        max_width = max([b.width_mm for b in connected], default=100)
        max_height = max([b.height_mm for b in connected], default=default_tray_height_mm)
        max_tiers = max([b.tiers for b in connected], default=1)

        reducers: Dict[str, NodePortReducer] = {}
        for b in connected:
            if b.width_mm < max_width and selected_type != "none":
                saved_reducer = user_cfg.reducers.get(b.branch_id) if (user_cfg and user_cfg.reducers) else None
                reducers[b.branch_id] = NodePortReducer(
                    branch_id=b.branch_id,
                    from_width_mm=max_width,
                    to_width_mm=b.width_mm,
                    height_mm=max_height,
                    reducer_type=saved_reducer.reducer_type if saved_reducer else "concentric",
                    enabled=saved_reducer.enabled if saved_reducer is not None else True,
                    quantity=b.tiers,
                )

        is_45 = is_45_deg_fitting(selected_type)
        default_qty = (2 if is_45 else 1) * max_tiers
        qty_mult = user_cfg.quantity_multiplier if (user_cfg and user_cfg.quantity_multiplier is not None) else default_qty

        calculated_nodes.append(
            CalculatedNodeFitting(
                node_id=node_id,
                level=level_display,
                connected_branches=connected,
                detected_fitting_type=detected_type,
                selected_fitting_type=selected_type,
                user_override=user_override,
                width_mm=max_width,
                height_mm=max_height,
                tiers=max_tiers,
                reducers=reducers,
                include_cover=user_cfg.include_cover if user_cfg else False,
                quantity_multiplier=qty_mult,
                notes=user_cfg.notes if user_cfg else None,
            )
        )

    calculated_nodes.sort(key=lambda n: n.node_id)
    return calculated_nodes


def solve_routing_and_sizing(
    parameters: CalculationParameters,
    branches: List[Branch],
    cables: List[Cable],
    node_fittings: Optional[Dict[str, NodeFittingConfig]] = None,
) -> CalculationResponse:
    # 1. Build Undirected Weighted Graph with Canonical Node Mapping
    G = nx.Graph()
    edge_to_branch: Dict[Tuple[str, str], Branch] = {}
    branch_map: Dict[str, Branch] = {}
    canonical_nodes: Dict[str, str] = {}  # UPPERCASE -> Original Display Case
    self_loop_branches: Dict[str, List[Branch]] = {}  # node -> branches where node_from == node_to

    default_h = parameters.default_tray_height_mm if parameters.default_tray_height_mm > 0 else 60.0

    def get_canonical(node_str: str) -> str:
        s = node_str.strip()
        key = s.upper()
        if key not in canonical_nodes:
            canonical_nodes[key] = s
        return canonical_nodes[key]

    for b in branches:
        branch_map[b.branch_id] = b
        u = get_canonical(b.node_from)
        v = get_canonical(b.node_to)

        # Ensure nodes exist in graph
        G.add_node(u, level=b.level)
        G.add_node(v, level=b.level)

        tray_h = b.tray_height_mm if (b.tray_height_mm is not None and b.tray_height_mm > 0) else default_h
        seg_len = max(b.length_m, 0.01)

        # If this is a local self-loop branch (e.g. from P101 to P101)
        if u == v:
            self_loop_branches.setdefault(u, []).append(b)
            continue

        # Handle parallel branches between the same two nodes: keep shorter branch for routing
        if G.has_edge(u, v):
            existing_len = G[u][v].get("length_m", float("inf"))
            if seg_len < existing_len:
                G[u][v]["branch_id"] = b.branch_id
                G[u][v]["length_m"] = seg_len
                G[u][v]["extra_cable_m"] = float(getattr(b, "extra_cable_m", 0.0) or 0.0)
                G[u][v]["tray_height_mm"] = tray_h
                G[u][v]["branch_type"] = b.branch_type
                G[u][v]["level"] = b.level
                edge_to_branch[(u, v)] = b
                edge_to_branch[(v, u)] = b
        else:
            G.add_edge(
                u,
                v,
                branch_id=b.branch_id,
                length_m=seg_len,
                extra_cable_m=float(getattr(b, "extra_cable_m", 0.0) or 0.0),
                tray_height_mm=tray_h,
                branch_type=b.branch_type,
                level=b.level,
            )
            edge_to_branch[(u, v)] = b
            edge_to_branch[(v, u)] = b

    # Diagnostics: missing nodes and disconnected nodes
    all_graph_nodes = set(G.nodes).union(set(self_loop_branches.keys()))
    missing_nodes: Set[str] = set()
    unrouted_cables: List[str] = []
    cable_routing_results: List[CableRoutingResult] = []

    # Map each branch_id to list of routed cables passing through it
    branch_routed_cables: Dict[str, List[Cable]] = {b.branch_id: [] for b in branches}
    node_fittings_by_upper: Dict[str, NodeFittingConfig] = {
        k.strip().upper(): v for k, v in (node_fittings or {}).items()
    }

    total_routed_cable_length = 0.0

    # 2. Cable Routing (Dijkstra Shortest Path)
    for c in cables:
        eff_od = get_effective_cable_od(c, parameters)
        c_wt_m = resolve_cable_weight_kg_m(c, eff_od)
        s_raw = c.source_node.strip()
        d_raw = c.dest_node.strip()
        s_node = canonical_nodes.get(s_raw.upper(), s_raw)
        d_node = canonical_nodes.get(d_raw.upper(), d_raw)

        src_missing = s_node not in all_graph_nodes
        dst_missing = d_node not in all_graph_nodes

        if src_missing:
            missing_nodes.add(s_node)
        if dst_missing:
            missing_nodes.add(d_node)

        if src_missing or dst_missing:
            unrouted_cables.append(c.cable_tag)
            missing_parts = []
            if src_missing:
                s_sugg = find_node_suggestion(s_node, all_graph_nodes, exclude=d_node)
                s_hint = f" (Did you mean '{s_sugg}'?)" if (s_sugg and s_sugg != s_node) else ""
                panel_hint = f" [Panel: {c.source_panel}]" if (c.source_panel and c.source_panel != s_node) else ""
                missing_parts.append(f"Source '{s_node}'{panel_hint}{s_hint}")
            if dst_missing:
                d_sugg = find_node_suggestion(d_node, all_graph_nodes, exclude=s_node)
                d_hint = f" (Did you mean '{d_sugg}'?)" if (d_sugg and d_sugg != d_node) else ""
                panel_hint = f" [Panel: {c.dest_panel}]" if (c.dest_panel and c.dest_panel != d_node) else ""
                missing_parts.append(f"Dest '{d_node}'{panel_hint}{d_hint}")
            reason = f"Endpoint missing in branch network: {', '.join(missing_parts)}"
            cable_routing_results.append(
                CableRoutingResult(
                    cable_tag=c.cable_tag,
                    source_node=s_node,
                    dest_node=d_node,
                    cable_type=c.cable_type,
                    od_mm=eff_od,
                    count=c.count,
                    status="UNROUTED",
                    unrouted_reason=reason,
                    source_panel=c.source_panel,
                    dest_panel=c.dest_panel,
                )
            )
            continue

        # If source and dest are the same node
        if s_node == d_node:
            # Check if an explicit self-loop branch exists (e.g. branch between P101 and P101)
            if s_node in self_loop_branches and len(self_loop_branches[s_node]) > 0:
                local_b = self_loop_branches[s_node][0]
                local_extra = float(getattr(local_b, "extra_cable_m", 0.0) or 0.0)
                local_cable_len = local_b.length_m + local_extra
                branch_routed_cables[local_b.branch_id].append(c)
                total_routed_cable_length += local_cable_len * c.count
                cable_routing_results.append(
                    CableRoutingResult(
                        cable_tag=c.cable_tag,
                        source_node=s_node,
                        dest_node=d_node,
                        cable_type=c.cable_type,
                        od_mm=eff_od,
                        count=c.count,
                        status="ROUTED",
                        path_nodes=[s_node],
                        path_branches=[local_b.branch_id],
                        total_length_m=round(local_cable_len, 2),
                        source_panel=c.source_panel,
                        dest_panel=c.dest_panel,
                        weight_kg_m=round(c_wt_m, 3),
                    )
                )
            else:
                # Internal panel wiring (Source & Destination are identical)
                # Valid local connection; does not require external tray routing.
                cable_routing_results.append(
                    CableRoutingResult(
                        cable_tag=c.cable_tag,
                        source_node=s_node,
                        dest_node=d_node,
                        cable_type=c.cable_type,
                        od_mm=eff_od,
                        count=c.count,
                        status="LOCAL",
                        path_nodes=[s_node],
                        path_branches=[],
                        total_length_m=0.0,
                        unrouted_reason=f"Local panel wiring inside {s_node} (no external tray required)",
                        source_panel=c.source_panel,
                        dest_panel=c.dest_panel,
                        weight_kg_m=round(c_wt_m, 3),
                    )
                )
            continue

        try:
            path_nodes = nx.shortest_path(G, source=s_node, target=d_node, weight="length_m")
            path_branches: List[str] = []
            cable_len = 0.0

            for i in range(len(path_nodes) - 1):
                u = path_nodes[i]
                v = path_nodes[i + 1]
                b_match = edge_to_branch.get((u, v))
                if b_match:
                    path_branches.append(b_match.branch_id)
                    cable_len += b_match.length_m + float(getattr(b_match, "extra_cable_m", 0.0) or 0.0)
                    branch_routed_cables[b_match.branch_id].append(c)
                else:
                    edge_data = G.get_edge_data(u, v) or {}
                    b_id = edge_data.get("branch_id", f"{u}-{v}")
                    path_branches.append(b_id)
                    cable_len += edge_data.get("length_m", 1.0) + float(edge_data.get("extra_cable_m", 0.0) or 0.0)
                    if b_id in branch_routed_cables:
                        branch_routed_cables[b_id].append(c)

            total_routed_cable_length += cable_len * c.count
            cable_routing_results.append(
                CableRoutingResult(
                    cable_tag=c.cable_tag,
                    source_node=s_node,
                    dest_node=d_node,
                    cable_type=c.cable_type,
                    od_mm=eff_od,
                    count=c.count,
                    status="ROUTED",
                    path_nodes=path_nodes,
                    path_branches=path_branches,
                    total_length_m=round(cable_len, 2),
                    source_panel=c.source_panel,
                    dest_panel=c.dest_panel,
                    weight_kg_m=round(c_wt_m, 3),
                )
            )
        except nx.NetworkXNoPath:
            unrouted_cables.append(c.cable_tag)
            d_sugg = find_node_suggestion(d_node, all_graph_nodes, exclude=s_node)
            suggestion_text = f" (Did you mean '{d_sugg}'?)" if (d_sugg and d_sugg != d_node) else ""
            reason = f"No tray path exists between '{s_node}' and '{d_node}'.{suggestion_text}"
            cable_routing_results.append(
                CableRoutingResult(
                    cable_tag=c.cable_tag,
                    source_node=s_node,
                    dest_node=d_node,
                    cable_type=c.cable_type,
                    od_mm=eff_od,
                    count=c.count,
                    status="UNROUTED",
                    unrouted_reason=reason,
                    source_panel=c.source_panel,
                    dest_panel=c.dest_panel,
                )
            )
        except Exception as e:
            unrouted_cables.append(c.cable_tag)
            cable_routing_results.append(
                CableRoutingResult(
                    cable_tag=c.cable_tag,
                    source_node=s_node,
                    dest_node=d_node,
                    cable_type=c.cable_type,
                    od_mm=eff_od,
                    count=c.count,
                    status="UNROUTED",
                    unrouted_reason=str(e),
                    source_panel=c.source_panel,
                    dest_panel=c.dest_panel,
                )
            )

    # 3. Tray / Conduit Sizing Calculation per Branch
    branch_results: List[BranchSizingResult] = []
    max_fill_pct = 0.0
    max_fill_branch_id: Optional[str] = None
    overfilled_count = 0
    total_tray_length = sum(
        b.length_m for b in branches if (getattr(b, "raceway_type", "tray") or "tray") != "conduit"
    )

    for b in branches:
        routed_c_list = branch_routed_cables.get(b.branch_id, [])
        tray_h = b.tray_height_mm if (b.tray_height_mm is not None and b.tray_height_mm > 0) else default_h
        if tray_h <= 0:
            tray_h = 60.0

        def get_category(c: Cable) -> str:
            if getattr(c, "category", None):
                cat_lower = str(c.category).strip().lower()
                if cat_lower in ["power", "control", "signal", "data", "bus"]:
                    return cat_lower
            s = c.cable_type.strip().lower().replace(",", ".")
            if not s:
                return "control"

            # 1. Multi-pair / group cable check (e.g. "4x2 0.56mm²", "4x2x0.56", "2x2x0.75")
            m_pair = re.search(r"(\d+)\s*[xX*×]\s*(\d+)\s*(?:[xX*×Gg]+|\s+)\s*([\d\.]+)", s)
            if m_pair:
                try:
                    groups = int(m_pair.group(1))
                    wires_per_group = int(m_pair.group(2))
                    total_wires = groups * wires_per_group
                    pair_size = float(m_pair.group(3))
                    if pair_size <= 1.5 or total_wires > 7:
                        return "control"
                    if pair_size > 1.5:
                        return "power"
                except (ValueError, TypeError):
                    pass
                return "control"

            # 2. Multi-conductor pattern (ignore voltage ratings via negative lookahead)
            m_core = re.search(
                r"(?:^|[^\d.])(\d+)\s*(?:c|core|cores)?\s*(?:[gG]\s*[xX*×]?|[xX*×]{1,2}|[\*×\/])\s*(\d+(?:\.\d+)?)(?!\s*(?:kv|v|hz|ma|a)\b)",
                s,
                re.IGNORECASE,
            )
            if m_core:
                try:
                    wires = int(m_core.group(1))
                    size = float(m_core.group(2))
                    if size <= 1.5 or wires > 7:
                        return "control"
                    if size > 1.5:
                        return "power"
                except (ValueError, TypeError):
                    pass
                return "control"

            # 3. Single core area or bare numeric size
            m_area = re.search(r"(?:^|[^\d.])(\d+(?:\.\d+)?)\s*(?:mm2|sqmm|mm²|\bmm\b)", s, re.IGNORECASE) or re.match(r"^\s*(\d+(?:\.\d+)?)\s*$", s)
            if m_area:
                try:
                    size = float(m_area.group(1))
                    if size <= 1.5:
                        return "control"
                    if size > 1.5:
                        return "power"
                except (ValueError, TypeError):
                    pass

            # 4. Wire/core count only
            m_wires = re.search(r"(?:^|[^\d])(\d+)\s*(?:c|core|cores|wire|wires)\b", s, re.IGNORECASE)
            if m_wires:
                try:
                    if int(m_wires.group(1)) > 7:
                        return "control"
                except (ValueError, TypeError):
                    pass

            # 5. Explicit Data / Bus / Communication keywords
            if any(k in s for k in ["data", "bus", "eth", "net", "cat", "fiber", "prof", "modbus", "fieldbus"]):
                return "data"
            # 6. Explicit Power keywords
            if any(k in s for k in ["pwr", "power", "feeder", "motor", "mv", "lv", "400v", "1kv", "volt", "high voltage"]):
                return "power"
            return "control"

        pwr_cables = [c for c in routed_c_list if get_category(c) == "power"]
        ctrl_cables = [c for c in routed_c_list if get_category(c) in ("control", "signal")]
        data_cables = [c for c in routed_c_list if get_category(c) in ("data", "bus")]

        total_cable_items = sum(c.count for c in routed_c_list)
        pwr_count = sum(c.count for c in pwr_cables)
        ctrl_count = sum(c.count for c in ctrl_cables)
        data_count = sum(c.count for c in data_cables)
        raceway_type = (getattr(b, "raceway_type", "tray") or "tray").lower()
        if raceway_type != "conduit":
            raceway_type = "tray"

        if raceway_type == "conduit":
            c_type = (
                getattr(b, "conduit_type", None)
                or getattr(parameters, "default_conduit_type", "EMT")
                or "EMT"
            ).upper()
            if c_type not in NEC_CONDUIT_INTERNAL_AREA_MM2:
                c_type = "EMT"
            area_table = NEC_CONDUIT_INTERNAL_AREA_MM2[c_type]

            conduits_list: List[ConduitSizingItem] = []
            branch_warnings = []
            if total_cable_items == 0:
                conduits_list.append(
                    ConduitSizingItem(
                        category="empty",
                        conduit_type=c_type,
                        trade_size='1/2"',
                        quantity=1,
                        cable_count=0,
                        cable_area_mm2=0.0,
                        internal_area_mm2=area_table['1/2"'],
                        nec_limit_pct=53.0,
                        fill_pct=0.0,
                    )
                )
                status = BranchStatus.EMPTY.value
                fill_pct = 0.0
            else:
                for cat_cables, cat_label in (
                    (pwr_cables, "power"),
                    (ctrl_cables, "control"),
                    (data_cables, "data"),
                ):
                    if cat_cables:
                        cat_items, cat_warns = size_conduit_category_group(
                            cat_cables, cat_label, c_type, parameters
                        )
                        conduits_list.extend(cat_items)
                        branch_warnings.extend(cat_warns)

                status = BranchStatus.OK.value
                fill_pct = max((ci.fill_pct for ci in conduits_list), default=0.0)

            if fill_pct > max_fill_pct and total_cable_items > 0:
                max_fill_pct = fill_pct
                max_fill_branch_id = b.branch_id

            cables_detail = []
            for c in routed_c_list:
                eff_od = get_effective_cable_od(c, parameters)
                c_area = (math.pi * (eff_od ** 2) / 4.0) * c.count
                c_wt_m = resolve_cable_weight_kg_m(c, eff_od)
                c_tot_wt = round(c_wt_m * b.length_m * c.count, 2)
                cables_detail.append(
                    CableRoutedDetail(
                        cable_tag=c.cable_tag,
                        source_node=c.source_node,
                        dest_node=c.dest_node,
                        cable_type=c.cable_type,
                        od_mm=eff_od,
                        count=c.count,
                        width_contribution_mm=round(c_area, 2),
                        formation=None,
                        source_panel=c.source_panel,
                        dest_panel=c.dest_panel,
                        weight_kg_m=round(c_wt_m, 3),
                        total_weight_kg=c_tot_wt,
                    )
                )

            unique_cables_routed = list(dict.fromkeys(c.cable_tag for c in routed_c_list))
            cable_load_kg_m = round(
                sum(resolve_cable_weight_kg_m(c, get_effective_cable_od(c, parameters)) * c.count for c in routed_c_list),
                2,
            )
            if b.weight_override_kg_m is not None and b.weight_override_kg_m > 0:
                cable_load_kg_m = float(b.weight_override_kg_m)

            safety_margin = getattr(parameters, "structural_safety_margin_pct", 15.0) / 100.0
            total_design_load = round(cable_load_kg_m * (1.0 + safety_margin), 2)
            span_m = 1.5 if c_type == "FMC" else 3.0
            total_conduits_qty = sum(ci.quantity for ci in conduits_list)
            supp_count = max(1, math.ceil(b.length_m / span_m)) * max(1, total_conduits_qty)
            m_type = b.mounting_type or getattr(parameters, "default_mounting_type", "ceiling_trapeze") or "ceiling_trapeze"
            total_area_mm2 = round(sum(ci.cable_area_mm2 for ci in conduits_list), 1)

            branch_results.append(
                BranchSizingResult(
                    branch_id=b.branch_id,
                    node_from=b.node_from,
                    node_to=b.node_to,
                    level=b.level,
                    branch_type=b.branch_type,
                    raceway_type="conduit",
                    conduit_type=c_type,
                    conduits=conduits_list,
                    conduit_summary=format_conduit_summary(conduits_list),
                    length_m=round(b.length_m, 2),
                    tray_height_mm=0.0,
                    cable_count=total_cable_items,
                    power_cables_count=pwr_count,
                    control_cables_count=ctrl_count,
                    data_cables_count=data_count,
                    power_width_mm=0.0,
                    control_width_mm=0.0,
                    data_width_mm=0.0,
                    barrier_width_mm=0.0,
                    calculated_width_mm=total_area_mm2,
                    recommended_commercial_width_mm=0,
                    tray_tiers=0,
                    fill_ratio_pct=round(fill_pct, 1),
                    cables_routed=unique_cables_routed,
                    cables_detail=cables_detail,
                    status=status,
                    warnings=branch_warnings,
                    cable_load_kg_m=cable_load_kg_m,
                    tray_dead_load_kg_m=0.0,
                    total_load_kg_m=total_design_load,
                    recommended_support_span_m=span_m,
                    supports_count=supp_count,
                    support_mounting_type=m_type,
                    load_utilization_pct=0.0,
                )
            )
            continue

        # 3a. Power Cable Width (Trefoil, Flat Touching, or Flat Spaced for 1-core; 2x OD for multi-core)
        pwr_width_mm = 0.0
        branch_warnings: List[str] = []
        for c in pwr_cables:
            eff_od = get_effective_cable_od(c, parameters)
            w_c, c_form, b_h = calculate_power_cable_width(c, eff_od, parameters.single_core_power_formation)
            pwr_width_mm += w_c
            if c_form == "trefoil" and b_h > tray_h:
                branch_warnings.append(
                    f"Trefoil bundle height ({round(b_h, 1)} mm) for cable '{c.cable_tag}' exceeds tray height ({round(tray_h, 1)} mm)"
                )

        # 3b. Control & Data Cable Width (Multilayer Area vs Single Layer Flat Touching)
        ctrl_fill_fraction = max(parameters.control_fill_pct / 100.0, 0.05)
        ctrl_method = getattr(parameters, "control_cable_laying_method", "multi_layer") or "multi_layer"

        if ctrl_method == "single_layer":
            # Single Layer Flat (Touching): Width = sum(OD * count)
            ctrl_width_mm = sum(get_effective_cable_od(c, parameters) * c.count for c in ctrl_cables)
            data_width_mm = sum(get_effective_cable_od(c, parameters) * c.count for c in data_cables)
        else:
            # Multilayer Area: Area / (tray_height * (fill_pct / 100))
            ctrl_area_mm2 = sum((math.pi * (get_effective_cable_od(c, parameters)**2) / 4.0) * c.count for c in ctrl_cables)
            ctrl_width_mm = (ctrl_area_mm2 / (tray_h * ctrl_fill_fraction)) if ctrl_area_mm2 > 0 else 0.0

            data_area_mm2 = sum((math.pi * (get_effective_cable_od(c, parameters)**2) / 4.0) * c.count for c in data_cables)
            data_width_mm = (data_area_mm2 / (tray_h * ctrl_fill_fraction)) if data_area_mm2 > 0 else 0.0

        # 3d. Metallic Divider / Barrier
        barrier_width_mm = 0.0
        if parameters.add_metallic_divider:
            has_power = pwr_count > 0
            has_other = (ctrl_count + data_count) > 0
            if has_power and has_other:
                barrier_width_mm = parameters.divider_width_mm

        # 3e. Required Calculated Width with Spare Margin
        # Width_req = (Width_pwr + Width_ctrl + Width_data + Barrier) * (1 + Spare Margin)
        raw_width = pwr_width_mm + ctrl_width_mm + data_width_mm + barrier_width_mm
        spare_factor = 1.0 + (parameters.spare_margin_pct / 100.0)
        calculated_width = raw_width * spare_factor

        # 3f. Standard Commercial Selection
        cables_detail: List[CableRoutedDetail] = []
        for c in routed_c_list:
            c_cat = get_category(c)
            eff_od = get_effective_cable_od(c, parameters)
            if c_cat == "power":
                w_c, c_form, _ = calculate_power_cable_width(c, eff_od, parameters.single_core_power_formation)
                w_contrib = w_c * spare_factor
                c_form_val = c_form
            else:
                if ctrl_method == "single_layer":
                    w_contrib = eff_od * c.count * spare_factor
                    c_form_val = "flat_touching"
                else:
                    c_area = (math.pi * (eff_od**2) / 4.0) * c.count
                    w_contrib = (c_area / (tray_h * ctrl_fill_fraction)) * spare_factor
                    c_form_val = None
            c_wt_m = resolve_cable_weight_kg_m(c, eff_od)
            c_tot_wt = round(c_wt_m * b.length_m * c.count, 2)
            cables_detail.append(
                CableRoutedDetail(
                    cable_tag=c.cable_tag,
                    source_node=c.source_node,
                    dest_node=c.dest_node,
                    cable_type=c.cable_type,
                    od_mm=eff_od,
                    count=c.count,
                    width_contribution_mm=round(w_contrib, 2),
                    formation=c_form_val,
                    source_panel=c.source_panel,
                    dest_panel=c.dest_panel,
                    weight_kg_m=round(c_wt_m, 3),
                    total_weight_kg=c_tot_wt,
                )
            )

        raw_max_w = int(getattr(parameters, "max_tray_width_mm", 600) or 600)
        allowed_widths = [w for w in STANDARD_COMMERCIAL_WIDTHS if w <= raw_max_w]
        if not allowed_widths:
            allowed_widths = [STANDARD_COMMERCIAL_WIDTHS[0]]
        min_std_width = allowed_widths[0]
        max_std_width = allowed_widths[-1]

        if total_cable_items == 0:
            rec_width = min_std_width
            tray_tiers = 1
            fill_pct = 0.0
            status = BranchStatus.EMPTY.value
        else:
            # Find next standard commercial width >= calculated_width
            matched_width = next((w for w in allowed_widths if w >= calculated_width), None)

            if matched_width is not None:
                rec_width = matched_width
                tray_tiers = 1
                status = BranchStatus.OK.value
                fill_pct = round((calculated_width / float(rec_width)) * 100.0, 1)
            else:
                tray_tiers = max(2, math.ceil(calculated_width / float(max_std_width)))
                per_tier_width = calculated_width / float(tray_tiers)
                rec_width = next((w for w in allowed_widths if w >= per_tier_width), max_std_width)
                status = BranchStatus.OVERFILL_SPLIT_TIER.value
                fill_pct = round((calculated_width / float(tray_tiers * rec_width)) * 100.0, 1)
                overfilled_count += 1

        if fill_pct > max_fill_pct and total_cable_items > 0:
            max_fill_pct = fill_pct
            max_fill_branch_id = b.branch_id

        # Unique routed cable tags preserving order
        unique_cables_routed = list(dict.fromkeys(c.cable_tag for c in routed_c_list))

        # Structural Loading & Support Span Calculation
        cable_load_kg_m = round(sum(resolve_cable_weight_kg_m(c, get_effective_cable_od(c, parameters)) * c.count for c in routed_c_list), 2)
        if b.weight_override_kg_m is not None and b.weight_override_kg_m > 0:
            cable_load_kg_m = float(b.weight_override_kg_m)

        safety_margin = getattr(parameters, "structural_safety_margin_pct", 15.0) / 100.0
        sheet_thk = getattr(parameters, "tray_sheet_thickness_mm", 1.5)
        u_canon = get_canonical(b.node_from)
        v_canon = get_canonical(b.node_to)
        has_cover = bool(
            (u_canon.upper() in node_fittings_by_upper and node_fittings_by_upper[u_canon.upper()].include_cover)
            or (v_canon.upper() in node_fittings_by_upper and node_fittings_by_upper[v_canon.upper()].include_cover)
        )
        single_tray_dead_load = calculate_tray_dead_load_kg_m(rec_width, tray_h, sheet_thk, has_cover)
        tray_dead_load = round(single_tray_dead_load * tray_tiers, 2)
        cable_load_per_tier = cable_load_kg_m / float(tray_tiers)
        per_tier_design_load = round((cable_load_per_tier * (1.0 + safety_margin)) + single_tray_dead_load, 2)
        total_design_load = round((cable_load_kg_m * (1.0 + safety_margin)) + tray_dead_load, 2)

        span_m, allowable_swl, load_util = calculate_optimal_support_span(per_tier_design_load, tray_h)
        u_deg = G.degree(u_canon) if u_canon in G else 0
        v_deg = G.degree(v_canon) if v_canon in G else 0
        near_fittings = (1 if u_deg >= 2 else 0) + (1 if v_deg >= 2 else 0)
        near_fitting_allowance = 1 if near_fittings > 0 else 0
        supp_count = calculate_branch_supports_count(b.length_m, span_m, near_fitting_allowance) * tray_tiers
        m_type = b.mounting_type or getattr(parameters, "default_mounting_type", "ceiling_trapeze") or "ceiling_trapeze"

        branch_results.append(
            BranchSizingResult(
                branch_id=b.branch_id,
                node_from=b.node_from,
                node_to=b.node_to,
                level=b.level,
                branch_type=b.branch_type,
                raceway_type="tray",
                conduit_type=None,
                conduits=[],
                conduit_summary=None,
                length_m=round(b.length_m, 2),
                tray_height_mm=round(tray_h, 1),
                cable_count=total_cable_items,
                power_cables_count=pwr_count,
                control_cables_count=ctrl_count,
                data_cables_count=data_count,
                power_width_mm=round(pwr_width_mm, 2),
                control_width_mm=round(ctrl_width_mm, 2),
                data_width_mm=round(data_width_mm, 2),
                barrier_width_mm=round(barrier_width_mm, 2),
                calculated_width_mm=round(calculated_width, 1),
                recommended_commercial_width_mm=rec_width,
                tray_tiers=tray_tiers,
                fill_ratio_pct=round(fill_pct, 1),
                cables_routed=unique_cables_routed,
                cables_detail=cables_detail,
                status=status,
                warnings=branch_warnings,
                cable_load_kg_m=cable_load_kg_m,
                tray_dead_load_kg_m=tray_dead_load,
                total_load_kg_m=total_design_load,
                recommended_support_span_m=span_m,
                supports_count=supp_count,
                support_mounting_type=m_type,
                load_utilization_pct=load_util,
            )
        )

    # 4. Diagnostics: Disconnected nodes
    disconnected_nodes: List[str] = []
    if G.number_of_nodes() > 0:
        deg_0 = [n for n, d in G.degree() if d == 0]
        disconnected_nodes.extend(deg_0)
        components = list(nx.connected_components(G))
        if len(components) > 1:
            components.sort(key=len, reverse=True)
            for comp in components[1:]:
                for n in comp:
                    if n not in disconnected_nodes:
                        disconnected_nodes.append(n)

    total_routed_count = len(cables) - len(unrouted_cables)

    summary = CalculationSummary(
        total_cables_routed=total_routed_count,
        unrouted_cables=unrouted_cables,
        total_branches=len(branches),
        max_fill_branch_id=max_fill_branch_id,
        max_fill_pct=round(max_fill_pct, 1),
        total_cable_length_routed_m=round(total_routed_cable_length, 2),
        total_tray_length_m=round(total_tray_length, 2),
        overfilled_branches_count=overfilled_count,
    )

    diagnostics = Diagnostics(
        disconnected_nodes=sorted(list(set(disconnected_nodes))),
        missing_nodes_referenced_in_cables=sorted(list(missing_nodes)),
        unrouted_cables_details=[c for c in cable_routing_results if c.status == "UNROUTED"],
    )

    calculated_nodes = calculate_network_node_fittings(
        branches=branches,
        branch_results=branch_results,
        user_configs=node_fittings,
        default_tray_height_mm=default_h,
    )

    bom = generate_bill_of_materials(parameters, branch_results, cable_routing_results, calculated_nodes)
    summary.total_tray_length_m = bom.total_tray_length_m
    summary.total_conduit_length_m = bom.total_conduit_length_m

    return CalculationResponse(
        summary=summary,
        branches=branch_results,
        cables=cable_routing_results,
        diagnostics=diagnostics,
        bom=bom,
        nodes=calculated_nodes,
    )


def generate_bill_of_materials(
    parameters: CalculationParameters,
    branches: List[BranchSizingResult],
    cables: List[CableRoutingResult],
    node_fittings: Optional[List[CalculatedNodeFitting]] = None,
) -> BillOfMaterials:
    """Generate industrial Bill of Materials (BOM) & Material Take-Off."""
    tray_branches = [b for b in branches if (getattr(b, "raceway_type", "tray") or "tray") != "conduit"]
    conduit_branches = [b for b in branches if (getattr(b, "raceway_type", "tray") or "tray") == "conduit"]

    # 1. Trays aggregated by (recommended_commercial_width_mm, tray_height_mm, branch_type)
    tray_groups: Dict[tuple, Dict[str, Any]] = {}
    total_tray_len = 0.0
    total_sections = 0

    for b in tray_branches:
        tiers = max(1, int(getattr(b, "tray_tiers", 1) or 1))
        run_len = b.length_m * tiers
        key = (b.recommended_commercial_width_mm, b.tray_height_mm, b.branch_type)
        if key not in tray_groups:
            tray_groups[key] = {
                "width_mm": b.recommended_commercial_width_mm,
                "height_mm": b.tray_height_mm,
                "branch_type": b.branch_type,
                "total_length_m": 0.0,
                "branch_count": 0,
            }
        tray_groups[key]["total_length_m"] += run_len
        tray_groups[key]["branch_count"] += tiers
        total_tray_len += run_len

    tray_items: List[TrayBomItem] = []
    for key, data in sorted(tray_groups.items(), key=lambda x: (x[0][0], x[0][1], x[0][2])):
        sec_count = math.ceil(data["total_length_m"] / 3.0) if data["total_length_m"] > 0 else 0
        total_sections += sec_count
        tray_items.append(
            TrayBomItem(
                width_mm=data["width_mm"],
                height_mm=data["height_mm"],
                branch_type=data["branch_type"],
                total_length_m=round(data["total_length_m"], 2),
                section_count_3m=sec_count,
                branch_count=data["branch_count"],
            )
        )

    # 1B. Conduits aggregated by (conduit_type, trade_size)
    conduit_groups: Dict[tuple, Dict[str, Any]] = {}
    total_conduit_len = 0.0
    total_conduit_sticks = 0
    size_order = {ts: idx for idx, ts in enumerate(NEC_CONDUIT_TRADE_SIZES)}

    for b in conduit_branches:
        for ci in getattr(b, "conduits", []) or []:
            key = (ci.conduit_type, ci.trade_size)
            if key not in conduit_groups:
                conduit_groups[key] = {
                    "conduit_type": ci.conduit_type,
                    "trade_size": ci.trade_size,
                    "total_length_m": 0.0,
                    "branch_count": 0,
                }
            run_len = b.length_m * ci.quantity
            conduit_groups[key]["total_length_m"] += run_len
            conduit_groups[key]["branch_count"] += ci.quantity
            total_conduit_len += run_len

    conduit_items: List[ConduitBomItem] = []
    for key, data in sorted(conduit_groups.items(), key=lambda x: (x[0][0], size_order.get(x[0][1], 999))):
        t_len = round(data["total_length_m"], 2)
        sticks = math.ceil(t_len / 3.0) if t_len > 0 else 0
        total_conduit_sticks += sticks
        c_type = data["conduit_type"]
        t_size = data["trade_size"]
        if c_type == "FMC":
            note = f"Nominal 3.0m unit — Trade Size {t_size} Flexible Metallic Conduit (FMC)"
        else:
            note = f"Standard 3.0m (10ft) per conduit — Trade Size {t_size} {c_type}"
        conduit_items.append(
            ConduitBomItem(
                conduit_type=c_type,
                trade_size=t_size,
                total_length_m=t_len,
                sticks_3m=sticks,
                branch_count=data["branch_count"],
                notes=note,
            )
        )

    # 2. Accessories & Hardware
    accessories: List[AccessoryBomItem] = []
    if tray_branches:
        total_joints = sum(
            max(0, math.ceil(b.length_m / 3.0) - 1) * max(1, int(getattr(b, "tray_tiers", 1) or 1))
            for b in tray_branches
        )
        total_tier_branches = sum(max(1, int(getattr(b, "tray_tiers", 1) or 1)) for b in tray_branches)
        total_connection_joints = max(total_tier_branches, total_joints + total_tier_branches)
        coupler_qty = total_connection_joints * 2
        hardware_bolts_qty = coupler_qty * 4
        accessories.extend([
            AccessoryBomItem(
                item_name="Straight Splice Coupler Plates",
                category="Coupler",
                description="Galvanized steel side-rail coupler plates (2 per standard 3m joint/connection)",
                quantity=coupler_qty,
                unit="pcs",
            ),
            AccessoryBomItem(
                item_name="Joint Hardware Sets (M8x20 Bolts & Flange Nuts)",
                category="Hardware",
                description="High-tensile zinc-plated fasteners for coupler plates (4 bolts per plate)",
                quantity=hardware_bolts_qty,
                unit="sets",
            ),
        ])

    # Generate width-sized and mounting-type-specific support hardware (tray branches only)
    support_groups: Dict[tuple, Dict[str, Any]] = {}
    for b in tray_branches:
        w = b.recommended_commercial_width_mm
        qty = b.supports_count or 1
        m_type = getattr(b, "support_mounting_type", None) or "ceiling_trapeze"
        key = (m_type, w)
        if key not in support_groups:
            if m_type == "wall_cantilever":
                name = f"Cantilever Wall Support Bracket ({w}mm Tray)"
                desc = f"Heavy-duty hot-dip galvanized steel cantilever arm with slotted wall-anchor base for {w}mm cable tray runs."
            else:
                name = f"Trapeze Ceiling Support Hanger ({w}mm Tray)"
                desc = f"Ceiling suspension assembly: 41×41mm Unistrut channel sized for {w}mm tray, dual M10 threaded drop rods, nuts & channel spring nuts."
            support_groups[key] = {
                "item_name": name,
                "category": "Support",
                "description": desc,
                "quantity": 0,
                "unit": "pcs",
            }
        support_groups[key]["quantity"] += qty

    for _, s_data in sorted(support_groups.items(), key=lambda x: (x[0][0], x[0][1])):
        accessories.append(AccessoryBomItem(**s_data))

    if parameters.add_metallic_divider and tray_branches:
        divider_len = sum(
            b.length_m for b in tray_branches
            if b.power_cables_count > 0 and (b.control_cables_count + b.data_cables_count) > 0
        )
        if divider_len > 0:
            divider_pcs = math.ceil(divider_len / 3.0)
            accessories.append(
                AccessoryBomItem(
                    item_name=f"Perforated Metallic Barrier Divider ({parameters.divider_width_mm}mm)",
                    category="Divider",
                    description="Continuous EMI metallic segregation strip (3.0m sections) for separating power & control",
                    quantity=divider_pcs,
                    unit="pcs (3m)",
                )
            )

    # Conduit couplings & clamps/straps
    for c_item in conduit_items:
        c_type = c_item.conduit_type
        t_size = c_item.trade_size
        accessories.append(
            AccessoryBomItem(
                item_name=f"{c_type} Conduit Coupling ({t_size})",
                category="Conduit Fitting",
                description=f"Threaded/compression inline coupling for {t_size} {c_type} conduit (1 per 3.0m length)",
                quantity=c_item.sticks_3m,
                unit="pcs",
            )
        )
        clamp_span = 1.5 if c_type == "FMC" else 3.0
        clamp_qty = max(1, math.ceil(c_item.total_length_m / clamp_span)) if c_item.total_length_m > 0 else 0
        accessories.append(
            AccessoryBomItem(
                item_name=f"Conduit Saddle Clamp / Strap ({t_size} {c_type})",
                category="Conduit Support",
                description=f"Galvanized mounting strap & anchor hardware for {t_size} {c_type} conduit",
                quantity=clamp_qty,
                unit="pcs",
            )
        )

    # 3. Cable Length Summary
    cable_groups: Dict[str, Dict[str, Any]] = {}
    total_cable_len = 0.0

    for c in cables:
        if c.status != "ROUTED":
            continue
        c_type = c.cable_type.strip()
        if c_type not in cable_groups:
            cable_groups[c_type] = {
                "cable_type": c_type,
                "cable_count": 0,
                "total_routed_length_m": 0.0,
            }
        run_len = c.total_length_m * c.count
        cable_groups[c_type]["cable_count"] += c.count
        cable_groups[c_type]["total_routed_length_m"] += run_len
        total_cable_len += run_len

    cables_summary: List[CableBomItem] = []
    for c_type, c_data in sorted(cable_groups.items(), key=lambda x: x[0]):
        cnt = c_data["cable_count"]
        tot = c_data["total_routed_length_m"]
        avg = round(tot / cnt, 2) if cnt > 0 else 0.0
        cables_summary.append(
            CableBomItem(
                cable_type=c_type,
                cable_count=cnt,
                total_routed_length_m=round(tot, 2),
                avg_length_m=avg,
            )
        )

    # 4. Fittings & Reducers
    fitting_groups: Dict[tuple, Dict[str, Any]] = {}
    reducer_groups: Dict[tuple, Dict[str, Any]] = {}

    if node_fittings:
        for node in node_fittings:
            if node.selected_fitting_type != "none":
                f_type = node.selected_fitting_type
                f_key = (f_type, node.width_mm, node.height_mm)
                f_name = FITTING_TYPE_NAMES.get(f_type, f_type)
                if f_key not in fitting_groups:
                    fitting_groups[f_key] = {
                        "fitting_type": f_type,
                        "fitting_name": f_name,
                        "width_mm": node.width_mm,
                        "height_mm": node.height_mm,
                        "quantity": 0,
                        "nodes": [],
                    }
                mult = node.quantity_multiplier if getattr(node, "quantity_multiplier", None) is not None else (2 if is_45_deg_fitting(f_type) else 1)
                fitting_groups[f_key]["quantity"] += mult
                fitting_groups[f_key]["nodes"].append(node.node_id)

            for r in node.reducers.values():
                if r.enabled and r.from_width_mm > r.to_width_mm:
                    r_key = (r.from_width_mm, r.to_width_mm, r.height_mm, r.reducer_type)
                    if r_key not in reducer_groups:
                        reducer_groups[r_key] = {
                            "from_width_mm": r.from_width_mm,
                            "to_width_mm": r.to_width_mm,
                            "height_mm": r.height_mm,
                            "reducer_type": r.reducer_type,
                            "quantity": 0,
                            "locations": [],
                        }
                    reducer_groups[r_key]["quantity"] += max(1, int(getattr(r, "quantity", 1) or 1))
                    reducer_groups[r_key]["locations"].append({"node_id": node.node_id, "branch_id": r.branch_id})

    fittings: List[FittingBomItem] = [
        FittingBomItem(**data)
        for _, data in sorted(fitting_groups.items(), key=lambda x: (-x[0][1], x[0][0]))
    ]
    reducers: List[ReducerBomItem] = [
        ReducerBomItem(**data)
        for _, data in sorted(reducer_groups.items(), key=lambda x: (-x[0][0], -x[0][1]))
    ]

    total_cable_weight_kg = round(
        sum(
            (c.weight_kg_m if (getattr(c, "weight_kg_m", None) is not None and c.weight_kg_m > 0) else resolve_cable_weight_kg_m(c, c.od_mm))
            * c.total_length_m * c.count
            for c in cables if c.status == "ROUTED"
        ),
        2,
    )
    total_tray_weight_kg = round(sum(b.tray_dead_load_kg_m * b.length_m for b in tray_branches), 2)
    total_installation_weight_kg = round(total_cable_weight_kg + total_tray_weight_kg, 2)
    total_supports_count = sum(b.supports_count for b in tray_branches)

    return BillOfMaterials(
        trays=tray_items,
        conduits=conduit_items,
        accessories=accessories,
        cables_summary=cables_summary,
        fittings=fittings,
        reducers=reducers,
        total_tray_length_m=round(total_tray_len, 2),
        total_sections_3m=total_sections,
        total_conduit_length_m=round(total_conduit_len, 2),
        total_conduit_sticks_3m=total_conduit_sticks,
        total_cable_length_m=round(total_cable_len, 2),
        total_fittings_count=sum(f.quantity for f in fittings),
        total_reducers_count=sum(r.quantity for r in reducers),
        total_cable_weight_kg=total_cable_weight_kg,
        total_tray_weight_kg=total_tray_weight_kg,
        total_installation_weight_kg=total_installation_weight_kg,
        total_supports_count=total_supports_count,
    )

