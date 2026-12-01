"""Database part of a planned P1 source cut. No CLI, credentials, provider or submission authority.

The protected caller pins the old primary's transport and supplies fresh reads of its immutable
operation hold and winning abort decision. The source database owner acts from the maintenance
database. The readonly source connection and separately migrated restore target stay independent.
"""

import hashlib
import json
import re
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal
from uuid import UUID

from psycopg import Connection, sql
from psycopg.pq import TransactionStatus

Conn = Connection[tuple[Any, ...]]
_OPEN = {"PUBLIC", "migrator"}
_CLOSED = {"readonly"}
_P1_LOGINS = {"migrator", "postgres", "readonly", "worker"}


class AdmissionError(RuntimeError):
    """The protected caller cannot establish the expected source state."""


@dataclass(frozen=True, repr=False)
class SourceCut:
    database: str
    cluster: str
    database_oid: int
    operation: UUID
    source_generation: str

    def prior_access(self) -> bytes:
        """Exact supported pre-cut CONNECT grants for the protected caller's private hold."""
        return json.dumps(
            {
                "v": 1,
                "grantor": "migrator",
                "connect": sorted(_OPEN),
                "grant_option": False,
                "database": self.database,
                "database_oid": self.database_oid,
                "cluster": self.cluster,
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()

    @property
    def prior_access_sha256(self) -> str:
        return hashlib.sha256(self.prior_access()).hexdigest()


@dataclass(frozen=True, repr=False)
class Decision:
    """A trusted reader returns these fields only after authenticating this exact operation."""

    cut: SourceCut
    state: Literal["held", "aborted"]


ReadDecision = Callable[[SourceCut], Decision | None]


def _idle(connection: Conn) -> None:
    if not connection.autocommit or connection.info.transaction_status != TransactionStatus.IDLE:
        raise AdmissionError("source verification requires idle autocommit connections")


def _identity(control: Conn, database: str, operation: UUID, generation: str) -> SourceCut:
    if not re.fullmatch("[a-f0-9]{64}", generation):
        raise AdmissionError("invalid protected operation or source generation")
    row = control.execute(
        "select c.system_identifier::text, d.oid from pg_control_system() c, pg_database d "
        "where current_database()='postgres' and session_user='migrator' "
        "and current_user='migrator' and current_setting('server_version_num')::int/10000=18 "
        "and current_setting('transaction_isolation')='read committed' "
        "and d.datname=%s and d.datname<>'postgres' and not d.datistemplate and d.datallowconn "
        "and d.datdba='migrator'::regrole",
        (database,),
    ).fetchone()
    if row is None:
        raise AdmissionError("unexpected source database or maintenance connection")
    return SourceCut(database, row[0], row[1], operation, generation)


def _lock(control: Conn, cut: SourceCut) -> sql.Identifier:
    if _identity(control, cut.database, cut.operation, cut.source_generation) != cut:
        raise AdmissionError("source identity differs from the pinned operation")
    # This transaction lock serializes local access changes. The committed ACL survives its loss.
    control.execute("select pg_advisory_xact_lock(%s)", ((0x474C4144 << 32) | cut.database_oid,))
    return sql.Identifier(cut.database)


def _grants(control: Conn, cut: SourceCut) -> set[str]:
    rows = control.execute(
        "select case when a.grantee=0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end, "
        "a.grantor=d.datdba and not a.is_grantable from pg_database d, "
        "lateral aclexplode(coalesce(d.datacl,acldefault('d',d.datdba))) a "
        "where d.oid=%s and a.privilege_type='CONNECT'",
        (cut.database_oid,),
    ).fetchall()
    grants = {who for who, _ in rows}
    if grants not in (_OPEN, _CLOSED) or not all(ordinary for _, ordinary in rows):
        raise AdmissionError("unexpected source CONNECT grants")
    return grants


def _require_roles(control: Conn, cut: SourceCut, allowed: set[str]) -> None:
    # The dedicated P1 cluster provisions one protected superuser and three unprivileged
    # application logins. An owner-role membership can change ACLs from a maintenance session.
    rows = control.execute(
        """
        select rolname, has_database_privilege(r.oid, %s::oid, 'CONNECT'),
               case when rolname='postgres' then rolsuper else
                   not (rolsuper or rolcreaterole or rolcreatedb or rolreplication or rolbypassrls)
                   and not exists (select from pg_auth_members m
                                   where r.oid in (m.member, m.roleid))
               end
        from pg_roles r where rolcanlogin
        """,
        (cut.database_oid,),
    ).fetchall()
    if (
        {name for name, _, _ in rows} != _P1_LOGINS
        or {name for name, connected, _ in rows if connected} != allowed
        or not all(profile_ok for _, _, profile_ok in rows)
    ):
        raise AdmissionError("unexpected source login, access or role membership")


def identify_source(
    control: Conn, database: str, operation: UUID, source_generation: str
) -> SourceCut:
    """Read the unmodified P1 access record before creating the external operation hold."""
    _idle(control)
    with control.transaction():
        cut = _identity(control, database, operation, source_generation)
        _lock(control, cut)
        if _grants(control, cut) != _OPEN:
            raise AdmissionError("a new hold requires the original P1 CONNECT grants")
        _require_roles(control, cut, _P1_LOGINS)
        return cut


def _require_closed(control: Conn, cut: SourceCut) -> None:
    if _grants(control, cut) != _CLOSED:
        raise AdmissionError("source writer admission is not closed")
    _require_roles(control, cut, {"postgres", "readonly"})


def close_admission(control: Conn, cut: SourceCut, read_decision: ReadDecision) -> None:
    """Close ordinary logins. Existing source sessions still need to drain."""
    _idle(control)
    with control.transaction():
        db = _lock(control, cut)
        if read_decision(cut) != Decision(cut, "held"):
            raise AdmissionError("no matching active source hold")
        if _grants(control, cut) == _OPEN:
            control.execute(sql.SQL("grant connect on database {} to readonly").format(db))
            control.execute(
                sql.SQL("revoke connect on database {} from public, migrator").format(db)
            )
        _require_closed(control, cut)


def require_drained(
    control: Conn, reader: Conn, cut: SourceCut, read_decision: ReadDecision
) -> None:
    """Verify the source reader, durable admission, prior sessions and prepared transactions."""
    _idle(control)
    _idle(reader)
    with control.transaction():
        _lock(control, cut)
        if read_decision(cut) != Decision(cut, "held"):
            raise AdmissionError("no matching active source hold")
        # PG18 holds a shared-object RowExclusiveLock on the database during client startup.
        # A connection can have passed CONNECT before its pg_stat_activity identity is filled.
        # Check startup first, then query sessions. New logins now see the committed ACL.
        starting = control.execute(
            "select exists(select from pg_locks where locktype='object' "
            "and classid='pg_database'::regclass and objid=%s and objsubid=0 "
            "and mode='RowExclusiveLock')",
            (cut.database_oid,),
        ).fetchone()
        if starting != (False,):
            raise AdmissionError("source sessions are still starting")
        _require_closed(control, cut)
        # Database OIDs can coincide across separately built clusters. Verify both identities.
        reader_ok = reader.execute(
            """
            select c.system_identifier::text=%s and d.oid=%s and current_database()=%s
                and session_user='readonly' and current_user='readonly'
                and not has_database_privilege(d.oid,'CREATE')
                and not exists (
                    select from pg_namespace n
                    where n.nspname !~ '^pg_' and n.nspname<>'information_schema'
                      and (n.nspowner=r.oid or has_schema_privilege(n.oid,'CREATE'))
                )
                and not exists (
                    select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
                    where p.prosecdef and n.nspname not in ('pg_catalog','information_schema')
                      and has_schema_privilege(n.oid,'USAGE')
                      and has_function_privilege(p.oid,'EXECUTE')
                )
                and not exists (
                    select from pg_class t join pg_namespace n on n.oid=t.relnamespace
                    where n.nspname !~ '^pg_' and n.nspname<>'information_schema'
                      and t.relkind in ('r','p','v','m','f') and t.relpersistence<>'t'
                      and (t.relowner=r.oid or has_table_privilege(t.oid,
                                'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES,MAINTAIN')
                           or has_any_column_privilege(t.oid,'INSERT,UPDATE,REFERENCES'))
                )
            from pg_control_system() c, pg_database d, pg_roles r
            where d.datname=current_database() and r.rolname=current_user
            """,
            (cut.cluster, cut.database_oid, cut.database),
        ).fetchone()
        if reader_ok != (True,):
            raise AdmissionError("source reader identity or privileges differ")
        active = control.execute(
            "select exists(select from pg_stat_activity where datid=%s "
            "and usename is distinct from 'readonly'), "
            "exists(select from pg_prepared_xacts where database=%s)",
            (cut.database_oid, cut.database),
        ).fetchone()
        if active != (False, False):
            raise AdmissionError("source sessions or prepared transactions have not drained")


def reopen_after_abort(control: Conn, cut: SourceCut, read_decision: ReadDecision) -> None:
    """Restore the exact recorded P1 grants after a matching protected abort."""
    _idle(control)
    with control.transaction():
        db = _lock(control, cut)
        if read_decision(cut) != Decision(cut, "aborted"):
            raise AdmissionError("no matching winning abort")
        if _grants(control, cut) == _CLOSED:
            _require_closed(control, cut)
            control.execute(sql.SQL("grant connect on database {} to public, migrator").format(db))
            control.execute(sql.SQL("revoke connect on database {} from readonly").format(db))
        if _grants(control, cut) != _OPEN:
            raise AdmissionError("source access restoration unconfirmed")
        _require_roles(control, cut, _P1_LOGINS)
