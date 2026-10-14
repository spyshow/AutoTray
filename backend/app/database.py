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
