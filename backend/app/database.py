import os
from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, sessionmaker

# Database URL defaults to local SQLite file 'autotray.db', but can be overridden by DATABASE_URL env var
# e.g. postgresql://user:password@localhost:5432/autotray
DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./autotray.db")

connect_args = {}
if DATABASE_URL.startswith("sqlite"):
    connect_args["check_same_thread"] = False

engine = create_engine(
    DATABASE_URL,
    connect_args=connect_args,
    echo=False,
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def init_and_migrate_db():
    """Ensure all tables exist and migrate any missing columns in existing SQLite DB."""
    from sqlalchemy import text
    Base.metadata.create_all(bind=engine)
    with engine.connect() as conn:
        try:
            # Check projects columns
            res = conn.execute(text("PRAGMA table_info(projects)")).fetchall()
            cols = {r[1] for r in res}
            if cols and "floor_plans" not in cols:
                conn.execute(text("ALTER TABLE projects ADD COLUMN floor_plans JSON DEFAULT '{}' NOT NULL"))
            if cols and "node_positions" not in cols:
                conn.execute(text("ALTER TABLE projects ADD COLUMN node_positions JSON DEFAULT '{}' NOT NULL"))
            
            # Check branches columns
            res_b = conn.execute(text("PRAGMA table_info(branches)")).fetchall()
            cols_b = {r[1] for r in res_b}
            if cols_b and "is_manual_length" not in cols_b:
                conn.execute(text("ALTER TABLE branches ADD COLUMN is_manual_length BOOLEAN DEFAULT 0 NOT NULL"))
            if cols_b and "waypoints" not in cols_b:
                conn.execute(text("ALTER TABLE branches ADD COLUMN waypoints JSON DEFAULT '[]'"))
            if cols_b and "extra_cable_m" not in cols_b:
                conn.execute(text("ALTER TABLE branches ADD COLUMN extra_cable_m FLOAT DEFAULT 0.0 NOT NULL"))
            if cols_b and "raceway_type" not in cols_b:
                conn.execute(text("ALTER TABLE branches ADD COLUMN raceway_type VARCHAR(32) DEFAULT 'tray' NOT NULL"))
            if cols_b and "conduit_type" not in cols_b:
                conn.execute(text("ALTER TABLE branches ADD COLUMN conduit_type VARCHAR(32) DEFAULT 'EMT'"))

            # Check project_parameters columns
            res_p = conn.execute(text("PRAGMA table_info(project_parameters)")).fetchall()
            cols_p = {r[1] for r in res_p}
            if cols_p and "default_conduit_type" not in cols_p:
                conn.execute(text("ALTER TABLE project_parameters ADD COLUMN default_conduit_type VARCHAR(32) DEFAULT 'EMT' NOT NULL"))
            if cols_p and "max_tray_width_mm" not in cols_p:
                conn.execute(text("ALTER TABLE project_parameters ADD COLUMN max_tray_width_mm INTEGER DEFAULT 600 NOT NULL"))
            conn.commit()
        except Exception as ex:
            # If not SQLite or columns already exist, pass safely
            pass


def get_db():
    """FastAPI dependency for yielding database session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
