"""account session_version

Revision ID: c9d4e8f2a103
Revises: b7e3f0a5c612
Create Date: 2026-12-12 21:10:00

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "c9d4e8f2a103"
down_revision: Union[str, Sequence[str], None] = "b7e3f0a5c612"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "accounts",
        sa.Column("session_version", sa.Integer(), server_default="1", nullable=False),
    )


def downgrade() -> None:
    op.drop_column("accounts", "session_version")
