"""add error_reason to collections

Revision ID: 3319d12aa4c0
Revises: b588bb734c2e
Create Date: 2026-07-07 02:55:01.130251

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "3319d12aa4c0"
down_revision: Union[str, Sequence[str], None] = "b588bb734c2e"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column("collections", sa.Column("error_reason", sa.String(), nullable=True))


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("collections", "error_reason")
