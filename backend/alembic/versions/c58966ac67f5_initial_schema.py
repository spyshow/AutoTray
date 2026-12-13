"""initial_schema

Revision ID: c58966ac67f5
Revises: 
Create Date: 2026-10-06 14:20:31.272683

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'c58966ac67f5'
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    from app.database import Base
    import app.db_models  # noqa: F401
    Base.metadata.create_all(bind=op.get_bind())


def downgrade() -> None:
    """Downgrade schema."""
    from app.database import Base
    import app.db_models  # noqa: F401
    Base.metadata.drop_all(bind=op.get_bind())
