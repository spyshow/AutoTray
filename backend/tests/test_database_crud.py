from fastapi.testclient import TestClient
from app.main import app
from app.database import init_and_migrate_db, SessionLocal
from app.seed import seed_cable_catalog, seed_demo_project_if_empty

# Ensure database is migrated and seeded for tests
init_and_migrate_db()
_db = SessionLocal()
try:
    seed_cable_catalog(_db)
    seed_demo_project_if_empty(_db)
finally:
    _db.close()

client = TestClient(app)


def test_list_projects_and_seed():
    response = client.get("/api/v1/projects")
    assert response.status_code == 200
    projects = response.json()
    assert len(projects) >= 1
    # Check that demo project exists
    demo = next((p for p in projects if p["id"] == "PRJ_DEMO_01"), None)
    assert demo is not None
    assert demo["name"] == "Industrial Refinery - Multi-Level Riser"
    assert demo["branches_count"] >= 18
    assert demo["cables_count"] >= 17


def test_get_project_detail():
    response = client.get("/api/v1/projects/PRJ_DEMO_01")
    assert response.status_code == 200
    data = response.json()
    assert data["id"] == "PRJ_DEMO_01"
    assert "parameters" in data
    assert len(data["branches"]) >= 18
    assert len(data["cables"]) >= 17
    assert data["latest_calculation"] is not None
    assert data["latest_calculation"]["summary"]["total_cables_routed"] >= 1


def test_create_update_delete_project():
    new_proj_payload = {
        "id": "PRJ_TEST_UNIT_01",
        "name": "Substation B Unit Test",
        "code": "SUB-B-01",
        "description": "Testing relational SQLite persistence",
        "parameters": {
            "spare_margin_pct": 25.0,
            "control_fill_pct": 35.0,
            "default_tray_height_mm": 100.0,
            "add_metallic_divider": True,
            "divider_width_mm": 20.0,
        },
        "branches": [
            {
                "branch_id": "TEST_BR_01",
                "node_from": "NODE_A",
                "node_to": "NODE_B",
                "level": "Ground",
                "branch_type": "horizontal",
                "length_m": 10.0,
                "tray_height_mm": 100.0,
            }
        ],
        "cables": [
            {
                "cable_tag": "TEST_CBL_01",
                "source_node": "NODE_A",
                "dest_node": "NODE_B",
                "cable_type": "power",
                "od_mm": 30.0,
                "count": 1,
            }
        ],
    }

    # 1. Create
    create_resp = client.post("/api/v1/projects", json=new_proj_payload)
    assert create_resp.status_code == 200
    created = create_resp.json()
    assert created["id"] == "PRJ_TEST_UNIT_01"
    assert created["parameters"]["spare_margin_pct"] == 25.0
    assert len(created["branches"]) == 1
    assert len(created["cables"]) == 1

    # 2. Update
    update_payload = {
        "name": "Substation B - Renamed",
        "description": "Updated description",
        "parameters": {
            "spare_margin_pct": 30.0,
            "control_fill_pct": 35.0,
            "default_tray_height_mm": 100.0,
            "add_metallic_divider": True,
            "divider_width_mm": 20.0,
        },
    }
    update_resp = client.put("/api/v1/projects/PRJ_TEST_UNIT_01", json=update_payload)
    assert update_resp.status_code == 200
    updated = update_resp.json()
    assert updated["name"] == "Substation B - Renamed"
    assert updated["parameters"]["spare_margin_pct"] == 30.0

    # 3. Calculate and Save
    calc_resp = client.post("/api/v1/projects/PRJ_TEST_UNIT_01/calculate")
    assert calc_resp.status_code == 200
    calc_data = calc_resp.json()
    assert calc_data["summary"]["total_cables_routed"] == 1
    assert calc_data["branches"][0]["branch_id"] == "TEST_BR_01"

    # Verify latest_calculation is returned on get
    get_resp = client.get("/api/v1/projects/PRJ_TEST_UNIT_01")
    assert get_resp.status_code == 200
    assert get_resp.json()["latest_calculation"] is not None

    # 4. Delete
    del_resp = client.delete("/api/v1/projects/PRJ_TEST_UNIT_01")
    assert del_resp.status_code == 200

    # Verify it is deleted
    get_after_del = client.get("/api/v1/projects/PRJ_TEST_UNIT_01")
    assert get_after_del.status_code == 404


def test_cable_catalog_endpoints():
    # 1. List catalog
    cat_resp = client.get("/api/v1/catalog")
    assert cat_resp.status_code == 200
    catalog = cat_resp.json()
    assert len(catalog) >= 50

    # 2. Search catalog
    search_resp = client.get("/api/v1/catalog?search=Flex")
    assert search_resp.status_code == 200
    results = search_resp.json()
    assert len(results) > 0
    assert all("flex" in r["designation"].lower() or "flex" in r["category_label"].lower() for r in results)

    # 3. Add custom item
    custom_item = {
        "code": "CUSTOM-SPEC-HV-01",
        "category": "CUSTOM_HV",
        "category_label": "High Voltage Custom Feeder",
        "voltage": "11 kV",
        "cores": 3,
        "size_mm2": 185.0,
        "conductor_type": "Compacted Copper",
        "insulation_sheath": "XLPE/SWA/PVC",
        "standard": "IEC 60502-2",
        "designation": "3x185 mm² Armoured 11kV",
        "od_mm": 62.5,
        "weight_kg_km": 8500.0,
        "current_air_a": 450.0,
    }
    add_resp = client.post("/api/v1/catalog", json=custom_item)
    assert add_resp.status_code == 200
    assert add_resp.json()["code"] == "CUSTOM-SPEC-HV-01"

    # Verify retrieval
    query_resp = client.get("/api/v1/catalog?search=CUSTOM-SPEC-HV-01")
    assert query_resp.status_code == 200
    found = query_resp.json()
    assert len(found) == 1
    assert found[0]["od_mm"] == 62.5

    # Clean up test catalog entry so live DB stays clean
    from app.db_models import CableCatalogModel
    cleanup_db = SessionLocal()
    try:
        cleanup_db.query(CableCatalogModel).filter(CableCatalogModel.code == "CUSTOM-SPEC-HV-01").delete()
        cleanup_db.commit()
    finally:
        cleanup_db.close()


def test_project_floor_plans_and_manual_length():
    proj_id = "PRJ_TEST_FLOORPLAN_01"
    create_payload = {
        "id": proj_id,
        "name": "Floor Plan Tracing Project Test",
        "code": "FP-001",
        "description": "Validating floor plan metadata & manual length override",
        "parameters": {
            "default_tray_height_mm": 60.0
        },
        "branches": [
            {
                "branch_id": "BR_FP_01",
                "node_from": "N01",
                "node_to": "N02",
                "level": "Level 1",
                "branch_type": "horizontal",
                "length_m": 12.5,
                "is_manual_length": True,
            }
        ],
        "cables": [],
        "floor_plans": {
            "Level 1": {
                "level": "Level 1",
                "fileName": "ground_floor_drawing.pdf",
                "pageNumber": 1,
                "pixelsPerMeter": 48.5,
                "knownDistanceM": 6.0,
                "imageWidth": 3200,
                "imageHeight": 2400,
            }
        },
        "node_positions": {
            "N01": {"x": 450, "y": 620, "level": "Level 1"},
            "N02": {"x": 1050, "y": 620, "level": "Level 1"},
        },
    }

    # 1. Create project
    create_resp = client.post("/api/v1/projects", json=create_payload)
    assert create_resp.status_code == 200
    created = create_resp.json()
    assert created["id"] == proj_id
    assert created["branches"][0]["is_manual_length"] is True
    assert "Level 1" in created["floor_plans"]
    assert created["floor_plans"]["Level 1"]["pixelsPerMeter"] == 48.5
    assert "N01" in created["node_positions"]
    assert created["node_positions"]["N01"]["x"] == 450

    # 2. Get project
    get_resp = client.get(f"/api/v1/projects/{proj_id}")
    assert get_resp.status_code == 200
    detail = get_resp.json()
    assert detail["branches"][0]["is_manual_length"] is True
    assert detail["floor_plans"]["Level 1"]["fileName"] == "ground_floor_drawing.pdf"
    assert detail["node_positions"]["N02"]["y"] == 620

    # 3. Update project
    update_payload = {
        "floor_plans": {
            "Level 1": {
                "level": "Level 1",
                "fileName": "ground_floor_v2.pdf",
                "pageNumber": 2,
                "pixelsPerMeter": 50.0,
                "knownDistanceM": 6.0,
                "imageWidth": 3200,
                "imageHeight": 2400,
            }
        },
        "node_positions": {
            "N01": {"x": 480, "y": 620, "level": "Level 1"},
            "N02": {"x": 1080, "y": 620, "level": "Level 1"},
            "N03": {"x": 1080, "y": 1200, "level": "Level 1"},
        },
    }
    update_resp = client.put(f"/api/v1/projects/{proj_id}", json=update_payload)
    assert update_resp.status_code == 200
    updated = update_resp.json()
    assert updated["floor_plans"]["Level 1"]["pixelsPerMeter"] == 50.0
    assert updated["floor_plans"]["Level 1"]["fileName"] == "ground_floor_v2.pdf"
    assert "N03" in updated["node_positions"]

    # 4. Cleanup
    del_resp = client.delete(f"/api/v1/projects/{proj_id}")
    assert del_resp.status_code == 200


def test_branch_extra_cable_m_persistence():
    proj_id = "PRJ_TEST_EXTRA_CABLE_01"
    client.delete(f"/api/v1/projects/{proj_id}")

    payload = {
        "id": proj_id,
        "name": "Extra Cable Persistence Test",
        "code": "EC-01",
        "parameters": {},
        "branches": [
            {
                "branch_id": "BR_DROP_1",
                "node_from": "N1",
                "node_to": "EQ_1",
                "level": "Level 1",
                "branch_type": "vertical",
                "length_m": 3.0,
                "extra_cable_m": 2.5,
            }
        ],
        "cables": [],
    }
    create_resp = client.post("/api/v1/projects", json=payload)
    assert create_resp.status_code == 200
    created = create_resp.json()
    assert created["branches"][0]["extra_cable_m"] == 2.5

    get_resp = client.get(f"/api/v1/projects/{proj_id}")
    assert get_resp.status_code == 200
    assert get_resp.json()["branches"][0]["extra_cable_m"] == 2.5

    client.delete(f"/api/v1/projects/{proj_id}")


def test_branch_conduit_raceway_persistence():
    proj_id = "PRJ_TEST_CONDUIT_01"
    client.delete(f"/api/v1/projects/{proj_id}")

    payload = {
        "id": proj_id,
        "name": "Conduit Persistence Test",
        "code": "CDT-01",
        "parameters": {"default_conduit_type": "RGS"},
        "branches": [
            {
                "branch_id": "CDT_BR_1",
                "node_from": "N1",
                "node_to": "EQ_1",
                "level": "Level 1",
                "branch_type": "vertical",
                "raceway_type": "conduit",
                "conduit_type": "RGS",
                "length_m": 4.0,
            }
        ],
        "cables": [],
    }
    create_resp = client.post("/api/v1/projects", json=payload)
    assert create_resp.status_code == 200
    created = create_resp.json()
    assert created["parameters"]["default_conduit_type"] == "RGS"
    assert created["parameters"]["max_tray_width_mm"] == 600
    assert created["branches"][0]["raceway_type"] == "conduit"
    assert created["branches"][0]["conduit_type"] == "RGS"

    upd_resp = client.put(
        f"/api/v1/projects/{proj_id}",
        json={"parameters": {"default_conduit_type": "RGS", "max_tray_width_mm": 500}},
    )
    assert upd_resp.status_code == 200
    assert upd_resp.json()["parameters"]["max_tray_width_mm"] == 500

    get_resp = client.get(f"/api/v1/projects/{proj_id}")
    assert get_resp.status_code == 200
    detail = get_resp.json()
    assert detail["parameters"]["max_tray_width_mm"] == 500
    assert detail["branches"][0]["raceway_type"] == "conduit"
    assert detail["branches"][0]["conduit_type"] == "RGS"

    client.delete(f"/api/v1/projects/{proj_id}")


def test_zero_safety_margin_and_branch_badge_offset_persistence():
    """Bugs #12 & #13: structural_safety_margin_pct=0.0 and Branch.badge_offset must survive create & update."""
    proj_id = "PRJ_TEST_OFFSET_01"
    client.delete(f"/api/v1/projects/{proj_id}")

    payload = {
        "id": proj_id,
        "name": "Badge Offset & Zero Margin Test",
        "code": "BO-01",
        "parameters": {"structural_safety_margin_pct": 0.0},
        "branches": [
            {
                "branch_id": "BR_OFF_1",
                "node_from": "N1",
                "node_to": "N2",
                "level": "Level 1",
                "branch_type": "horizontal",
                "length_m": 5.0,
                "badge_offset": {"x": 42.5, "y": -18.0},
            }
        ],
        "cables": [],
    }
    create_resp = client.post("/api/v1/projects", json=payload)
    assert create_resp.status_code == 200
    created = create_resp.json()
    assert created["parameters"]["structural_safety_margin_pct"] == 0.0
    assert created["branches"][0]["badge_offset"] == {"x": 42.5, "y": -18.0}

    upd_resp = client.put(
        f"/api/v1/projects/{proj_id}",
        json={
            "parameters": {"structural_safety_margin_pct": 0.0},
            "branches": [
                {
                    "branch_id": "BR_OFF_1",
                    "node_from": "N1",
                    "node_to": "N2",
                    "level": "Level 1",
                    "branch_type": "horizontal",
                    "length_m": 5.0,
                    "badge_offset": {"x": -10.0, "y": 24.0},
                }
            ],
        },
    )
    assert upd_resp.status_code == 200
    updated = upd_resp.json()
    assert updated["parameters"]["structural_safety_margin_pct"] == 0.0
    assert updated["branches"][0]["badge_offset"] == {"x": -10.0, "y": 24.0}

    client.delete(f"/api/v1/projects/{proj_id}")


def test_database_url_anchored_to_backend_dir():
    """Bug #14: Default DATABASE_URL must anchor to backend/autotray.db, not relative CWD."""
    from pathlib import Path
    from app.database import DATABASE_URL

    expected_path = (Path(__file__).resolve().parent.parent / "autotray.db").as_posix()
    assert expected_path in DATABASE_URL


def test_alembic_upgrade_head_creates_all_tables(tmp_path):
    """Bug #10: Running alembic upgrade head on a fresh SQLite DB must create all ORM tables."""
    import os
    import sqlite3
    import subprocess
    import sys

    db_file = tmp_path / "fresh_alembic.db"
    env = os.environ.copy()
    env["DATABASE_URL"] = f"sqlite:///{db_file.as_posix()}"
    backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    proc = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=backend_dir,
        env=env,
        capture_output=True,
        text=True,
    )
    assert proc.returncode == 0, f"alembic failed: {proc.stderr}"

    con = sqlite3.connect(str(db_file))
    try:
        tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    finally:
        con.close()

    for expected in {"projects", "project_parameters", "branches", "cables", "node_fittings", "cable_catalog", "calculation_results"}:
        assert expected in tables, f"Missing table {expected} after alembic upgrade head"




