import logging
import os
from pathlib import Path
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import declarative_base, sessionmaker

logger = logging.getLogger(__name__)

_BACKEND_DIR = Path(__file__).resolve().parent.parent
_ENV_PATH = _BACKEND_DIR / ".env"

try:
    from dotenv import load_dotenv
    if _ENV_PATH.exists():
        load_dotenv(_ENV_PATH)
except ImportError:
    # Fallback parser if python-dotenv is not yet installed in the active environment
    if _ENV_PATH.exists():
        for raw_line in _ENV_PATH.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and k not in os.environ:
                os.environ[k] = v

# Database URL defaults to backend/autotray.db (anchored to backend dir), overridable by DATABASE_URL
_DEFAULT_DB_PATH = (_BACKEND_DIR / "autotray.db").as_posix()
DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{_DEFAULT_DB_PATH}")

connect_args = {}
if DATABASE_URL.startswith("sqlite"):
    connect_args["check_same_thread"] = False

engine = create_engine(
    DATABASE_URL,
    connect_args=connect_args,
    echo=False,
)

if DATABASE_URL.startswith("sqlite"):
    @event.listens_for(engine, "connect")
    def _enable_sqlite_foreign_keys(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def init_and_migrate_db():
    """Ensure all tables exist and migrate any missing columns in existing SQLite DB."""
    Base.metadata.create_all(bind=engine)
    if engine.dialect.name != "sqlite":
        return

    alter_statements = [
        ("projects", "floor_plans", "ALTER TABLE projects ADD COLUMN floor_plans JSON DEFAULT '{}' NOT NULL"),
        ("projects", "node_positions", "ALTER TABLE projects ADD COLUMN node_positions JSON DEFAULT '{}' NOT NULL"),
        ("branches", "is_manual_length", "ALTER TABLE branches ADD COLUMN is_manual_length BOOLEAN DEFAULT 0 NOT NULL"),
        ("branches", "waypoints", "ALTER TABLE branches ADD COLUMN waypoints JSON DEFAULT '[]'"),
        ("branches", "extra_cable_m", "ALTER TABLE branches ADD COLUMN extra_cable_m FLOAT DEFAULT 0.0 NOT NULL"),
        ("branches", "raceway_type", "ALTER TABLE branches ADD COLUMN raceway_type VARCHAR(32) DEFAULT 'tray' NOT NULL"),
        ("branches", "conduit_type", "ALTER TABLE branches ADD COLUMN conduit_type VARCHAR(32) DEFAULT NULL"),
        ("branches", "badge_offset", "ALTER TABLE branches ADD COLUMN badge_offset JSON DEFAULT NULL"),
        ("project_parameters", "default_conduit_type", "ALTER TABLE project_parameters ADD COLUMN default_conduit_type VARCHAR(32) DEFAULT 'EMT' NOT NULL"),
        ("project_parameters", "max_tray_width_mm", "ALTER TABLE project_parameters ADD COLUMN max_tray_width_mm INTEGER DEFAULT 600 NOT NULL"),
    ]

    with engine.connect() as conn:
        cols_cache = {}
        for table_name, col_name, ddl in alter_statements:
            try:
                if table_name not in cols_cache:
                    res = conn.execute(text(f"PRAGMA table_info({table_name})")).fetchall()
                    cols_cache[table_name] = {r[1] for r in res}
                if cols_cache[table_name] and col_name not in cols_cache[table_name]:
                    conn.execute(text(ddl))
                    cols_cache[table_name].add(col_name)
            except Exception as ex:
                logger.warning("SQLite column migration failed (%s.%s): %s", table_name, col_name, ex)
        try:
            conn.commit()
        except Exception as ex:
            logger.warning("SQLite migration commit failed: %s", ex)


def get_db():
    """FastAPI dependency for yielding database session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
