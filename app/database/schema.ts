import type { DatabaseSync } from "node:sqlite";

// Version 0 includes databases created before migrations were introduced.
export function migrate(sql: DatabaseSync) {
  sql.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;");
  sql.exec("BEGIN IMMEDIATE");
  try {
    const version = Number(sql.prepare("PRAGMA user_version").get()?.user_version);
    if (version > 2) throw new Error("Database requires a newer version of Locked In.");
    if (version === 0) sql.exec(`
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS pacts(id INTEGER PRIMARY KEY, activity TEXT NOT NULL, days INTEGER NOT NULL, frequency TEXT NOT NULL, consequence TEXT NOT NULL, code TEXT UNIQUE NOT NULL, invite TEXT UNIQUE NOT NULL, started INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS members(user INTEGER REFERENCES users(id), pact INTEGER REFERENCES pacts(id), PRIMARY KEY(user,pact));
    CREATE TABLE IF NOT EXISTS attempts(key TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL);
    CREATE INDEX members_by_pact ON members(pact, user);
    CREATE TABLE proofs (
      id INTEGER PRIMARY KEY, pact INTEGER NOT NULL, author INTEGER NOT NULL,
      title TEXT NOT NULL, problem_number INTEGER, difficulty TEXT NOT NULL DEFAULT '',
      explanation TEXT NOT NULL, image BLOB, image_type TEXT,
      submitted_at INTEGER NOT NULL,
      FOREIGN KEY(author,pact) REFERENCES members(user,pact),
      UNIQUE(pact,author,problem_number),
      CHECK(length(trim(explanation)) > 0 OR image IS NOT NULL)
    );
    CREATE INDEX proofs_by_pact_time ON proofs(pact, submitted_at DESC);
    CREATE TABLE reviews (
      proof INTEGER PRIMARY KEY REFERENCES proofs(id),
      reviewer INTEGER NOT NULL REFERENCES users(id),
      decision TEXT NOT NULL CHECK(decision IN ('approved','rejected')),
      note TEXT NOT NULL, reviewed_at INTEGER NOT NULL,
      CHECK(decision != 'rejected' OR length(trim(note)) > 0)
    );
    CREATE TRIGGER require_peer BEFORE INSERT ON reviews
    WHEN NOT EXISTS (
      SELECT 1 FROM proofs p JOIN members m ON m.pact=p.pact
      WHERE p.id=NEW.proof AND m.user=NEW.reviewer AND p.author<>NEW.reviewer
    ) BEGIN SELECT RAISE(ABORT, 'Review requires another pact member'); END;
    PRAGMA user_version=1;
    `);
    if (version < 2) sql.exec(`
    CREATE TABLE google_accounts (
      subject TEXT PRIMARY KEY NOT NULL,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id)
    );
    PRAGMA user_version=2;
    `);
    sql.exec("COMMIT");
  } catch (error) {
    sql.exec("ROLLBACK");
    throw error;
  }
}
