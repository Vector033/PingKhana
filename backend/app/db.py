from collections.abc import AsyncIterator

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.config import get_settings


class Base(DeclarativeBase):
    pass


_db_url = get_settings().database_url
# Supabase transaction pooler (:6543) does not support asyncpg prepared statements.
_connect_args = (
    {"statement_cache_size": 0, "prepared_statement_cache_size": 0}
    if ".pooler.supabase.com:6543/" in _db_url
    else {}
)

engine = create_async_engine(
    _db_url,
    pool_size=3,
    max_overflow=5,
    pool_recycle=280,
    pool_timeout=10,
    pool_pre_ping=True,
    connect_args=_connect_args,
)
SessionLocal = async_sessionmaker(engine, expire_on_commit=False)


async def get_session() -> AsyncIterator[AsyncSession]:
    async with SessionLocal() as session:
        yield session
