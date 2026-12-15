// Design experiment only. Nothing here is installed into the application schema.
// Run from the repo root with Node 22.16+, TEST_DATABASE_URL pointing at local ante_test.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Pool } from "pg";
import { migratePostgres } from "../../scripts/database.mjs";
import { finishProofUpload, reserveProofUpload } from "../../app/database/proof-uploads.ts";
import { storeProofReview } from "../../app/database/proof-reviews.ts";
import { readPactWorkspace } from "../../app/database/pact-workspace.ts";

test("rehearse the provider-independent handoff in a disposable schema", async (t) => {
  const url = new URL(process.env.TEST_DATABASE_URL);
  assert.ok(
    ["127.0.0.1", "localhost"].includes(url.hostname) &&
      url.port === "55432" &&
      url.pathname === "/ante_test",
  );
  const schema = "reader_lab_" + randomUUID().replaceAll("-", "");
  const admin = new Pool({ connectionString: url.href, max: 1 });
  url.searchParams.set("options", "-c search_path=" + schema);
  const sql = new Pool({ connectionString: url.href, max: 4 });
  t.after(async () => {
    await sql.end();
    try {
      await admin.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    } finally {
      await admin.end();
    }
  });
  await admin.query("CREATE SCHEMA " + schema);
  const client = await sql.connect();
  try {
    assert.equal((await client.query("SELECT current_schema() AS name")).rows[0].name, schema);
    await migratePostgres(client);
  } finally {
    client.release();
  }

  // Only synthetic accounts exist here. The trigger stands in for a future opt-in enqueue.
  await sql.query(`
    INSERT INTO users(id,email,hash) VALUES (1,'author@example.test',''), (2,'peer@example.test','');
    INSERT INTO pacts(id,activity,days,frequency,consequence,code,invite,started,time_zone,first_day,tracking_from)
      VALUES (1,'Practice coding',7,'Every day','','lab','lab',0,'UTC',CURRENT_DATE-1,CURRENT_DATE-1);
    INSERT INTO members(user_id,pact) VALUES (1,1),(2,1);
    CREATE TABLE lab_jobs (
      proof integer PRIMARY KEY REFERENCES proofs(id), token uuid, lease_until timestamptz,
      done boolean NOT NULL DEFAULT false
    );
    CREATE TABLE lab_results (
      proof integer PRIMARY KEY REFERENCES lab_jobs(proof), finding text NOT NULL
    );
    CREATE FUNCTION lab_enqueue() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO lab_jobs(proof) VALUES (NEW.id);
      RETURN NEW;
    END $$;
    CREATE TRIGGER lab_proof AFTER INSERT ON proofs FOR EACH ROW
      WHEN (NEW.scheduled_day IS NOT NULL AND NEW.assessment = 'unavailable')
      EXECUTE FUNCTION lab_enqueue();
  `);
  const count = async () =>
    (
      await sql.query(`
    SELECT (SELECT count(*)::int FROM proofs) AS saved,
           (SELECT count(*)::int FROM lab_jobs) AS jobs,
           (SELECT count(*)::int FROM lab_results) AS results
  `)
    ).rows[0];

  const reserve = async () => {
    const member = { pactId: 1, authorId: 1, submissionId: randomUUID() };
    const state = await reserveProofUpload(sql, member, "image/jpeg", 128);
    assert.equal(state.status, "pending");
    // Exercise the database boundary after file validation, without connecting to S3.
    return () =>
      finishProofUpload(sql, member, { ...member, title: "Practice", explanation: "" }, state.upload);
  };
  await reserve(); // abandoned upload
  assert.deepEqual(await count(), { saved: 0, jobs: 0, results: 0 });

  // Simulate a database error writing the job. The same submission can be retried.
  const first = await reserve();
  await sql.query("ALTER TABLE lab_jobs ADD CONSTRAINT fail_once CHECK (false)");
  await assert.rejects(first(), { code: "23514" });
  assert.deepEqual(await count(), { saved: 0, jobs: 0, results: 0 });
  await sql.query("ALTER TABLE lab_jobs DROP CONSTRAINT fail_once");
  const saves = [first, await reserve(), await reserve()];
  for (const result of await Promise.all([...saves, ...saves].map((save) => save()))) {
    assert.equal(result.status, "saved");
  }
  assert.deepEqual(await count(), { saved: 3, jobs: 3, results: 0 });
  const original = (await sql.query("SELECT id,submitted_at,scheduled_day FROM proofs ORDER BY id")).rows;
  const claim = async () =>
    (
      await sql.query(`
    WITH next AS (
      SELECT proof FROM lab_jobs
      WHERE NOT done AND (lease_until IS NULL OR lease_until <= clock_timestamp())
      ORDER BY proof LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE lab_jobs j SET token=gen_random_uuid(), lease_until=clock_timestamp()+interval '1 minute'
    FROM next WHERE j.proof=next.proof RETURNING j.proof,j.token
  `)
    ).rows[0];
  const finish = async (job) => {
    const connection = await sql.connect();
    try {
      await connection.query("BEGIN");
      await connection.query("SELECT id FROM proofs WHERE id=$1 FOR UPDATE", [job.proof]);
      const result = await connection.query(
        `
        WITH finished AS (
          UPDATE lab_jobs SET done=true
          WHERE proof=$1 AND token=$2 AND lease_until>clock_timestamp() AND NOT done RETURNING proof
        )
        INSERT INTO lab_results(proof,finding)
        SELECT p.id,'simulated support' FROM finished JOIN proofs p ON p.id=finished.proof
        WHERE p.review_deadline>extract(epoch FROM clock_timestamp())*1000
          AND p.clarification IS NULL AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.proof=p.id)
      `,
        [job.proof, job.token],
      );
      await connection.query("COMMIT");
      return result.rowCount;
    } catch (error) {
      await connection.query("ROLLBACK");
      throw error;
    } finally {
      connection.release();
    }
  };

  const claims = (await Promise.all([claim(), claim(), claim(), claim()])).filter(Boolean);
  assert.equal(claims.length, 3);
  assert.equal(new Set(claims.map((row) => row.proof)).size, 3);
  const [stopped, peerFirst, timeout] = claims;
  await sql.query("UPDATE lab_jobs SET lease_until=clock_timestamp() WHERE proof=$1", [stopped.proof]);
  const replacement = await claim();
  assert.equal(replacement.proof, stopped.proof);
  assert.notEqual(replacement.token, stopped.token);
  assert.equal(await finish(stopped), 0);
  assert.equal(await finish(replacement), 1);
  assert.equal(await finish(replacement), 0);

  assert.equal(await storeProofReview(sql, peerFirst.proof, 2, "approved", "", Date.now()), true);
  assert.equal(await finish(peerFirst), 0);
  await sql.query("UPDATE proofs SET review_deadline=0 WHERE id=$1", [timeout.proof]);
  assert.equal(await finish(timeout), 0);
  assert.deepEqual(await count(), { saved: 3, jobs: 3, results: 1 });
  assert.equal(await claim(), undefined);
  const workspace = await readPactWorkspace(sql, 1, new Date());
  const status = (job) => workspace.proofs.find((proof) => proof.id === String(job.proof)).status;
  assert.equal(status(replacement), "pending");
  assert.equal(status(peerFirst), "approved");
  assert.equal(status(timeout), "pending");
  assert.deepEqual(
    (await sql.query("SELECT id,submitted_at,scheduled_day FROM proofs ORDER BY id")).rows,
    original,
  );
});
