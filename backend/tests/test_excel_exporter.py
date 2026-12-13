import io
import openpyxl
from app.models import CalculationParameters, Branch, Cable
from app.routing_engine import solve_routing_and_sizing
from app.excel_exporter import generate_excel_report
from app.sample_generator import generate_sample_excel_workbook


def test_excel_export_generation():
    params = CalculationParameters()
    branches = [
        Branch(branch_id="BR_01", node_from="A", node_to="B", level="Level 1", length_m=10.0),
        Branch(branch_id="RISER_01", node_from="B", node_to="C", level="Transition", branch_type="vertical", length_m=4.5),
    ]
    cables = [
        Cable(cable_tag="C1", source_node="A", dest_node="C", cable_type="power", od_mm=20.0, count=2),
        Cable(cable_tag="C2", source_node="A", dest_node="C", cable_type="control", od_mm=12.0, count=4),
    ]
    calc_resp = solve_routing_and_sizing(params, branches, cables)

    excel_stream = generate_excel_report(calc_resp)
    assert isinstance(excel_stream, io.BytesIO)
    content = excel_stream.getvalue()
    assert len(content) > 1000

    # Read back with openpyxl to verify valid workbook and expected sheets
    wb = openpyxl.load_workbook(io.BytesIO(content))
    expected_sheets = ["Executive Summary", "Tray Sizing Results", "Cable Schedule", "Diagnostics", "Bill of Materials", "Fittings & Reducers"]
    assert wb.sheetnames == expected_sheets

    # Verify content in Tray Sizing Results
    ws_branches = wb["Tray Sizing Results"]
    assert ws_branches.max_row >= 3  # Header + 2 branches
    assert ws_branches.cell(row=2, column=1).value == "BR_01"

    # Verify Bill of Materials sheet content
    ws_bom = wb["Bill of Materials"]
    assert ws_bom.max_row >= 5
    assert "Bill of Materials" in str(ws_bom.cell(row=1, column=1).value)

    # Verify Fittings & Reducers sheet content
    ws_fittings = wb["Fittings & Reducers"]
    assert ws_fittings.max_row >= 5
    assert "FITTINGS & REDUCERS SCHEDULE" in str(ws_fittings.cell(row=2, column=1).value)


def test_sample_template_generation():
    template_stream = generate_sample_excel_workbook()
    assert isinstance(template_stream, io.BytesIO)
    content = template_stream.getvalue()
    assert len(content) > 1000

    wb = openpyxl.load_workbook(io.BytesIO(content))
    assert "Cables" in wb.sheetnames
    assert "Branches" in wb.sheetnames
    assert wb["Cables"].max_row > 10
    assert wb["Branches"].max_row > 10


def test_excel_export_with_conduit_branches():
    params = CalculationParameters()
    branches = [
        Branch(branch_id="BR_01", node_from="A", node_to="B", level="Level 1", raceway_type="tray", length_m=10.0),
        Branch(branch_id="CDT_01", node_from="B", node_to="EQ_1", level="Level 1", branch_type="vertical", raceway_type="conduit", conduit_type="PVC", length_m=4.5),
    ]
    cables = [
        Cable(cable_tag="C1", source_node="A", dest_node="EQ_1", cable_type="power", od_mm=20.0, count=2),
    ]
    calc_resp = solve_routing_and_sizing(params, branches, cables)
    excel_stream = generate_excel_report(calc_resp)
    wb = openpyxl.load_workbook(io.BytesIO(excel_stream.getvalue()))

    ws_bom = wb["Bill of Materials"]
    bom_values = [ws_bom.cell(row=r, column=c).value for r in range(1, ws_bom.max_row + 1) for c in range(1, 7)]
    assert any("CONDUIT RACEWAY MATERIAL SCHEDULE" in str(v) for v in bom_values if v)
    assert any("3.0m" in str(v) and "PVC" in str(v) for v in bom_values if v)


def test_excel_export_multi_tier_split_branch():
    params = CalculationParameters(spare_margin_pct=0.0, max_tray_width_mm=600)
    branches = [
        Branch(branch_id="BR_SPLIT", node_from="A", node_to="B", level="Level 1", length_m=10.0),
    ]
    cables = [
        Cable(cable_tag="C_BIG", source_node="A", dest_node="B", cable_type="power", od_mm=42.5, count=10),
    ]
    calc_resp = solve_routing_and_sizing(params, branches, cables)
    excel_stream = generate_excel_report(calc_resp)
    wb = openpyxl.load_workbook(io.BytesIO(excel_stream.getvalue()))

    ws_summary = wb["Executive Summary"]
    summary_values = [str(ws_summary.cell(row=r, column=c).value or "") for r in range(1, ws_summary.max_row + 1) for c in range(1, 5)]
    assert any("Multi-Tier Split Branches" in v for v in summary_values)
    assert not any(">900mm" in v for v in summary_values)

    ws_branches = wb["Tray Sizing Results"]
    branch_values = [str(ws_branches.cell(row=r, column=c).value or "") for r in range(1, ws_branches.max_row + 1) for c in range(1, 22)]
    assert any("2 × 450 mm" in v for v in branch_values)


def test_excel_export_sanitizes_formulas_control_chars_and_includes_data_width():
    """Bug #19: Prevent Excel formula injection/EPLAN '=' #NAME? bugs, illegal chars, cell overflow, and include Data Width."""
    params = CalculationParameters(spare_margin_pct=0.0)
    branches = [
        Branch(branch_id="=BR_01", node_from="=P181+M-EX3", node_to="A\x0bB\x00C", level="Level 1", length_m=10.0),
    ]
    cables = [
        Cable(cable_tag="=CMD|calc", source_node="=P181+M-EX3", dest_node="A\x0bB\x00C", cable_type="Data Cat6", od_mm=8.0, count=5, category="data"),
    ]
    calc_resp = solve_routing_and_sizing(params, branches, cables)
    # Also ensure long routed cables list > 32767 chars doesn't overflow Excel cell limit
    calc_resp.branches[0].cables_routed = [f"CABLE_{i:05d}" for i in range(4000)]

    excel_stream = generate_excel_report(calc_resp)
    wb = openpyxl.load_workbook(io.BytesIO(excel_stream.getvalue()))

    ws_branches = wb["Tray Sizing Results"]
    headers = [ws_branches.cell(row=1, column=c).value for c in range(1, ws_branches.max_column + 1)]
    assert "Data Width (mm)" in headers
    data_w_col = headers.index("Data Width (mm)") + 1
    assert float(ws_branches.cell(row=2, column=data_w_col).value) == calc_resp.branches[0].data_width_mm
    assert calc_resp.branches[0].data_width_mm > 0

    # EPLAN '=' and '=CMD' values must be text strings, NOT formulas (data_type != 'f')
    for col_idx in (1, 2, 3):
        cell = ws_branches.cell(row=2, column=col_idx)
        assert cell.data_type == "s"
    assert len(str(ws_branches.cell(row=2, column=ws_branches.max_column).value)) <= 32767

    ws_cables = wb["Cable Schedule"]
    tag_cell = ws_cables.cell(row=2, column=1)
    assert tag_cell.data_type == "s"
    assert "=CMD|calc" in str(tag_cell.value)


