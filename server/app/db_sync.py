import os

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

SYNC_DATABASE_URL = os.environ.get(
    "SYNC_DATABASE_URL",
    "postgresql+psycopg://postgres:postgres@localhost:5432/open_archivist",
)

sync_engine = create_engine(
    SYNC_DATABASE_URL,
    # psycopg3 automatically switches a repeated query to a server-side
    # prepared statement after a few executions (`prepare_threshold`,
    # default 5). That cached plan is tied to the table's OID at prepare
    # time - if the table is ever dropped and recreated on the same
    # connection (as this project's test suite does between tests via
    # Base.metadata.create_all/drop_all), the next execution of that same
    # query raises `psycopg.errors.FeatureNotSupported: cached plan must
    # not change result type`. Disabling server-side prepare avoids this
    # whole class of staleness bug - this app's actual query volume per
    # worker process doesn't need the marginal perf benefit anyway.
    connect_args={"prepare_threshold": None},
)
SyncSessionLocal = sessionmaker(bind=sync_engine, expire_on_commit=False)
