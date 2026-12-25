"""Disposable PostgreSQL fixtures for the local publisher command and its tests."""

import os
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4


HERE = Path(__file__).resolve().parent
MIGRATIONS = HERE.parents[2] / "app" / "database" / "migrations"


class TrialConfigError(ValueError):
    pass


class FakeSender:
    def __init__(self):
        self.messages = []
        self.offline = False

    def send(self, body):
        if self.offline:
            raise ConnectionError("Simulated Outage")
        self.messages.append(body)
        return {"MessageId": f"fake-{len(self.messages)}"}


@contextmanager
def synthetic_database():
    """Yield a connection factory scoped to a fresh schema in local ante_test."""
    url = os.getenv("TEST_DATABASE_URL", "")
    try:
        target = urlsplit(url)
        local = (target.scheme in {"postgresql", "postgres"}
                 and target.hostname == "127.0.0.1" and target.port == 55432
                 and target.path == "/ante_test" and not target.query and not target.fragment)
    except ValueError:
        local = False
    if not local:
        raise TrialConfigError("Set TEST_DATABASE_URL to local ante_test at 127.0.0.1:55432.")

    # The offline sender tests and --help work without the PostgreSQL driver.
    import psycopg
    from psycopg import sql

    schema = "ante_fixture_" + uuid4().hex
    name = sql.Identifier(schema)

    def connect():
        return psycopg.connect(
            url, autocommit=True, connect_timeout=4,
            options=f"-c search_path={schema} -c lock_timeout=1500 -c statement_timeout=5000",
        )

    # A setup failure rolls back schema creation along with the fixture.
    with connect() as db, db.transaction():
        if db.execute("SELECT current_database()").fetchone() != ("ante_test",):
            raise TrialConfigError("TEST_DATABASE_URL must connect to ante_test.")
        db.execute(sql.SQL("CREATE SCHEMA {}").format(name))
        for migration in sorted(MIGRATIONS.glob("[0-9][0-9][0-9]-*.sql")):
            db.execute(migration.read_text())
        db.execute((HERE / "tests" / "synthetic-proof.sql").read_text())

    try:
        yield connect
    finally:
        with connect() as db:
            db.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(name))


def simulate_worker(connect, messages):
    """Replay one local delivery after commit as if deletion had failed."""
    from .worker import Result, consume

    calls = 0

    def simulated_reader(_work):
        nonlocal calls
        calls += 1
        return Result((0,), "unclear", "insufficient_detail", ())

    body, = messages
    for _ in range(2):
        disposition = consume(connect, body, simulated_reader, enabled=True,
                              synthetic_pact_ids=[1], provider="local", model="simulated")
        if disposition != "ack":
            raise RuntimeError("Unexpected simulated disposition")
    with connect() as conn:
        row = conn.execute("""
            SELECT j.state, j.attempt_count, r.outcome, p.assessment
            FROM proof_review_jobs j JOIN proofs p ON p.id=j.proof_id
            JOIN proof_analysis_runs r ON r.job_id=j.id
        """).fetchall()
    if calls != 1 or row != [("completed", 1, "succeeded", "unavailable")]:
        raise RuntimeError("Unexpected simulated result")
    print("local-simulation deliveries=2 simulated_reviews=1")
