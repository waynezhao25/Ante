import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Client } from "pg";
import { importSQLite, migratePostgres } from "./database.mjs";
import { migrate as migrateSQLite } from "../app/database/schema.ts";

async function sqliteFixture(t, version) {
  const dir = await mkdtemp(join(process.cwd(), ".ante-import-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "accounts.db");
  const sqlite = new DatabaseSync(path);
  try {
    migrateSQLite(sqlite);
    sqlite.exec(`
      INSERT INTO users VALUES (10, 'owner@example.test', 'saved-hash'), (20, 'peer@example.test', '');
      INSERT INTO sessions VALUES ('saved-token', 10, 4102444800000);
      INSERT INTO pacts VALUES (11, 'Study', 30, 'Every day', '', '0012', 'invite', 1760000000000);
      INSERT INTO members VALUES (10, 11), (20, 11);
      INSERT INTO attempts VALUES ('saved-key', 3, 4102444800000);
      INSERT INTO proofs VALUES (30, 11, 10, 'Problem', NULL, '', '', X'AABBCC', 'image/png', 1760000001000);
      INSERT INTO reviews VALUES (30, 20, 'approved', 'Nice work', 1760000002000);
      INSERT INTO google_accounts VALUES ('saved-google-sub', 20);
    `);
    if (version < 2) sqlite.exec("DROP TABLE google_accounts");
    if (version === 0) sqlite.exec("DROP TABLE reviews; DROP TABLE proofs");
    sqlite.exec(`PRAGMA user_version=${version}`);
  } finally {
    sqlite.close();
  }
  return path;
}

async function postgresFixture(t) {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await client.connect();
  const schema = `ante_import_${randomUUID().replaceAll("-", "")}`;
  t.after(async () => {
    try {
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally {
      await client.end();
    }
  });
  await client.query(`CREATE SCHEMA ${schema}`);
  await client.query(`SET search_path TO ${schema}`);
  return client;
}

test("migrates PostgreSQL twice without reapplying the schema", { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const client = await postgresFixture(t);
  await migratePostgres(client);
  await migratePostgres(client);
  assert.deepEqual((await client.query("SELECT name FROM ante_migrations ORDER BY name")).rows, [
    { name: "001-initial.sql" }, { name: "002-proof-media.sql" }, { name: "003-profiles.sql" },
    { name: "004-profile-posts.sql" }, { name: "005-pact-rules.sql" }, { name: "006-proof-objects.sql" },
    { name: "007-proof-upload-cleanup.sql" },
    { name: "008-proof-review-jobs.sql" },
  ]);
});

test("upgrades the existing proof schema while preserving written work and legacy images", { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const client = await postgresFixture(t);
  await client.query(await readFile("app/database/migrations/001-initial.sql", "utf8"));
  await client.query(`
    CREATE TABLE ante_migrations (name TEXT PRIMARY KEY);
    INSERT INTO ante_migrations VALUES ('001-initial.sql');
    INSERT INTO users (id, email, hash) VALUES (10, 'owner@example.test', '');
    INSERT INTO pacts VALUES (11, 'Study', 30, 'Every day', '', '0012', 'invite', 0);
    INSERT INTO members VALUES (10, 11);
    INSERT INTO proofs (id, pact, author, title, problem_number, difficulty, explanation, image, image_type, submitted_at)
    VALUES (20, 11, 10, 'Written proof', 2, 'Easy', 'Original explanation', NULL, NULL, 1000),
           (21, 11, 10, 'Image proof', 3, 'Hard', '', decode('aabbcc', 'hex'), 'image/jpeg', 2000);
  `);
  await migratePostgres(client);
  assert.equal((await client.query("SELECT * FROM proof_review_jobs")).rowCount, 0);
  const { rows } = await client.query(`
    SELECT title, problem_number, difficulty, explanation, image, image_type, submitted_at,
      image_key, video_key, submission_id FROM proofs ORDER BY id
  `);
  assert.deepEqual(rows, [
    {
      title: "Written proof", problem_number: 2, difficulty: "Easy", explanation: "Original explanation",
      image: null, image_type: null, submitted_at: "1000", image_key: null, video_key: null, submission_id: null,
    },
    {
      title: "Image proof", problem_number: 3, difficulty: "Hard", explanation: "",
      image: Buffer.from("aabbcc", "hex"), image_type: "image/jpeg", submitted_at: "2000",
      image_key: null, video_key: null, submission_id: null,
    },
  ]);
});

for (const version of [0, 1, 2]) {
  test(`imports SQLite v${version} with original IDs and bytes into an empty PostgreSQL schema`, { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
    const client = await postgresFixture(t);
    const path = await sqliteFixture(t, version);
    const before = await readFile(path);
    await migratePostgres(client);
    await importSQLite(client, path);

    assert.deepEqual(await readFile(path), before);
    assert.deepEqual((await client.query("SELECT id, hash FROM users ORDER BY id")).rows, [
      { id: 10, hash: "saved-hash" }, { id: 20, hash: "" },
    ]);
    assert.deepEqual((await client.query("SELECT * FROM sessions")).rows, [
      { token: "saved-token", user_id: 10, expires: "4102444800000" },
    ]);
    assert.deepEqual((await client.query("SELECT code FROM pacts")).rows, [{ code: "0012" }]);
    assert.deepEqual((await client.query("SELECT * FROM attempts")).rows, [
      { key: "saved-key", count: 3, until: "4102444800000" },
    ]);
    assert.deepEqual((await client.query("SELECT id, image, submitted_at FROM proofs")).rows,
      version === 0 ? [] : [{ id: 30, image: Buffer.from("aabbcc", "hex"), submitted_at: "1760000001000" }]);
    assert.deepEqual((await client.query("SELECT proof, reviewer, decision FROM reviews")).rows,
      version === 0 ? [] : [{ proof: 30, reviewer: 20, decision: "approved" }]);
    assert.deepEqual((await client.query("SELECT * FROM google_accounts")).rows,
      version < 2 ? [] : [{ subject: "saved-google-sub", user_id: 20 }]);
    await assert.rejects(importSQLite(client, path), /must be empty/);
    assert.deepEqual((await client.query("INSERT INTO users(email,hash) VALUES('new@example.test','') RETURNING id")).rows,
      [{ id: 21 }]);
    assert.deepEqual((await client.query("INSERT INTO pacts(activity,days,frequency,consequence,code,invite,started) VALUES('Read', 1, 'Every day', '', '0013', 'new-invite', 0) RETURNING id")).rows,
      [{ id: 12 }]);
    assert.deepEqual((await client.query("INSERT INTO proofs(pact,author,title,explanation,submitted_at) VALUES(11, 20, 'Proof', 'Details', 0) RETURNING id")).rows,
      [{ id: version === 0 ? 1 : 31 }]);
  });
}

test("rolls back the entire import when a source row violates target constraints", { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const client = await postgresFixture(t);
  const path = await sqliteFixture(t, 2);
  const sqlite = new DatabaseSync(path);
  try {
    sqlite.exec("PRAGMA foreign_keys=OFF; INSERT INTO members VALUES(999, 11)");
  } finally {
    sqlite.close();
  }
  await migratePostgres(client);
  await assert.rejects(importSQLite(client, path), { code: "23503" });
  assert.deepEqual((await client.query("SELECT id FROM users")).rows, []);
  assert.deepEqual((await client.query("INSERT INTO users(email,hash) VALUES('new@example.test','') RETURNING id")).rows,
    [{ id: 1 }]);
});

test("upgrades inline media from 005 and enforces exactly one storage source", { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const client = await postgresFixture(t);
  await client.query("CREATE TABLE ante_migrations (name TEXT PRIMARY KEY)");
  for (const file of ["001-initial", "002-proof-media", "003-profiles", "004-profile-posts", "005-pact-rules"]) {
    await client.query(await readFile(`app/database/migrations/${file}.sql`, "utf8"));
    await client.query("INSERT INTO ante_migrations VALUES ($1)", [file + ".sql"]);
  }
  const id = randomUUID();
  const bytes = Buffer.from("original photo");
  await client.query("INSERT INTO proof_media (id, bytes) VALUES ($1, $2)", [id, bytes]);
  await client.query(`
    INSERT INTO users VALUES (1, 'author@example.test', '');
    INSERT INTO pacts (id, activity, days, frequency, consequence, code, invite, started)
      VALUES (1, 'Study', 7, 'Every day', '', '1234', 'invite', 0);
    INSERT INTO members (user_id, pact) VALUES (1, 1);
  `);
  await client.query(`
    INSERT INTO proofs (pact, author, title, explanation, submitted_at, submission_id, media_content_type, image_key)
    VALUES (1, 1, 'Study', '', 1000, $1, 'image/png', $2)
  `, [randomUUID(), id]);
  await migratePostgres(client);
  await migratePostgres(client);
  const media = await client.query("SELECT m.* FROM proofs p JOIN proof_media m ON m.id=p.image_key");
  assert.deepEqual(media.rows, [{ id, bytes, object_key: null }]);
  for (const [data, key] of [[null, null], [bytes, "proofs/both"]]) {
    await assert.rejects(client.query("INSERT INTO proof_media VALUES ($1,$2,$3)", [randomUUID(), data, key]),
      { code: "23514", constraint: "proof_media_one_source" });
  }
});
