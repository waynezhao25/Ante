import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test, type TestContext } from "node:test";
import { Pool } from "pg";
import { resolveGoogleAccount } from "./google-accounts";
import { readPactWorkspace } from "./pact-workspace";
import { loadPendingProofAnalysis, readProofMedia, resolveProofAnalysis, storeCapturedProof } from "./proof-media";
import { findProofUpload, finishProofUpload, reserveProofUpload } from "./proof-uploads";
import { claimExpiredProofUploads, countExpiredProofUploads } from "./proof-upload-cleanup.mjs";
import { storeProofClarification, storeProofReview } from "./proof-reviews";
import { createDatabasePool, db } from "./postgres";
import { readMemberProfile, readOwnProfile, readProfilePhoto, updateProfileDetails, upsertProfile } from "./profiles";
import { addProfilePost, readOwnPosts, readPostMedia, readPublicPosts, updatePostVisibility } from "./profile-posts";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const skip = !testDatabaseUrl && "Set TEST_DATABASE_URL to run PostgreSQL integration tests.";

async function pilot(t: TestContext) {
  assert.ok(testDatabaseUrl);
  const schema = `ante_workspace_${randomUUID().replaceAll("-", "")}`;
  const admin = new Pool({ connectionString: testDatabaseUrl });
  const scoped = new URL(testDatabaseUrl);
  scoped.searchParams.set("options", `-c search_path=${schema}`);
  const sql = createDatabasePool(scoped.href);
  t.after(async () => {
    await sql.end();
    try {
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally {
      await admin.end();
    }
  });
  await admin.query(`CREATE SCHEMA ${schema}`);
  await sql.query(await readFile("app/database/migrations/001-initial.sql", "utf8"));
  await sql.query(`
    INSERT INTO users VALUES
      (2, 'two@example.test', ''), (4, 'four@example.test', ''),
      (5, 'five@example.test', ''), (10, 'ten@example.test', ''),
      (11, 'eleven@example.test', ''), (12, 'twelve@example.test', '');
    INSERT INTO pacts VALUES
      (1, 'Shared', 30, 'Every day', '', 'sx', 'si', 0),
      (2, 'Private', 30, 'Every day', '', 'px', 'pi', 0),
      (3, 'Solo', 30, 'Every day', '', 'mx', 'mi', 0);
    INSERT INTO members VALUES (2,1), (10,1), (11,1), (4,2), (5,2), (10,3);
    SELECT setval(pg_get_serial_sequence('users','id'), (SELECT max(id) FROM users));
  `);
  await sql.query(await readFile("app/database/migrations/002-proof-media.sql", "utf8"));
  await sql.query(await readFile("app/database/migrations/003-profiles.sql", "utf8"));
  await sql.query(await readFile("app/database/migrations/004-profile-posts.sql", "utf8"));
  await sql.query(await readFile("app/database/migrations/005-pact-rules.sql", "utf8"));
  await sql.query(await readFile("app/database/migrations/006-proof-objects.sql", "utf8"));
  await sql.query(await readFile("app/database/migrations/007-proof-upload-cleanup.sql", "utf8"));
  await sql.query(await readFile("app/database/migrations/008-proof-review-jobs.sql", "utf8"));
  return { sql, connectionString: scoped.href };
}

function addProof(sql: Pool, id: number, pact: number, author: number, submittedAt: string) {
  return sql.query(`
    INSERT INTO proofs (id, pact, author, title, explanation, submitted_at)
    VALUES ($1, $2, $3, 'Worked problem', 'Explanation', $4)
  `, [id, pact, author, Date.parse(submittedAt)]);
}

test("returns scoped pacts with every member ordered by viewer then numeric ID", { skip }, async (t) => {
  const { sql } = await pilot(t);
  await addProof(sql, 1, 2, 4, "2026-01-17T08:00:00.000Z");
  const now = new Date("2026-01-17T10:00:00.000Z");
  const workspace = await readPactWorkspace(sql, 10, now);

  assert.deepEqual(workspace.pacts.map(({ id, name, frequency, checkIns }) => ({
    id, name, frequency, checkIns: checkIns.map(({ memberId, label, mine, pending, approved, rejected }) =>
      ({ memberId, label, mine, pending, approved, rejected })),
  })), [
    { id: "3", name: "Solo", frequency: "Every day", checkIns: [
      { memberId: "10", label: "You", mine: true, pending: 0, approved: 0, rejected: 0 },
    ] },
    { id: "1", name: "Shared", frequency: "Every day", checkIns: [
      { memberId: "10", label: "You", mine: true, pending: 0, approved: 0, rejected: 0 },
      { memberId: "2", label: "Member 2", mine: false, pending: 0, approved: 0, rejected: 0 },
      { memberId: "11", label: "Member 11", mine: false, pending: 0, approved: 0, rejected: 0 },
    ] },
  ]);
  assert.deepEqual(workspace.proofs, []);
  assert.deepEqual(await readPactWorkspace(sql, 12, now), {
    pacts: [], proofs: [], checkInDay: "2026-01-17",
  });
});

test("counts each status on the Pacific submission day across midnight and DST", { skip }, async (t) => {
  const { sql } = await pilot(t);
  await Promise.all([
    addProof(sql, 1, 1, 10, "2026-03-08T07:59:59.999Z"),
    addProof(sql, 2, 1, 10, "2026-03-08T08:00:00.000Z"),
    addProof(sql, 3, 1, 10, "2026-03-09T06:59:59.999Z"),
    addProof(sql, 4, 1, 2, "2026-03-08T19:00:00.000Z"),
    addProof(sql, 5, 1, 2, "2026-03-09T07:00:00.000Z"),
    addProof(sql, 6, 1, 10, "2026-11-01T08:30:00.000Z"),
    addProof(sql, 7, 1, 10, "2026-11-01T09:30:00.000Z"),
    addProof(sql, 8, 3, 10, "2026-03-08T20:00:00.000Z"),
  ]);

  await sql.query("INSERT INTO reviews VALUES (2, 2, 'approved', '', $1), (4, 10, 'rejected', 'Add a step', $2)", [
    Date.parse("2026-03-09T08:00:00.000Z"), Date.parse("2026-03-10T08:00:00.000Z"),
  ]);

  const spring = await readPactWorkspace(sql, 10, new Date("2026-03-09T06:59:59.999Z"));
  assert.equal(spring.checkInDay, "2026-03-08");
  assert.deepEqual(spring.pacts[1].checkIns.map(({ memberId, label, mine, pending, approved, rejected }) =>
    ({ memberId, label, mine, pending, approved, rejected })), [
    { memberId: "10", label: "You", mine: true, pending: 1, approved: 1, rejected: 0 },
    { memberId: "2", label: "Member 2", mine: false, pending: 0, approved: 0, rejected: 1 },
    { memberId: "11", label: "Member 11", mine: false, pending: 0, approved: 0, rejected: 0 },
  ]);
  assert.equal(spring.pacts[0].checkIns[0].pending, 1);
  assert.equal(Object.getPrototypeOf(spring.proofs[0]), Object.prototype);
  assert.deepEqual(spring.proofs.map(({ id, status }) => [id, status]), [
    ["7", "pending"], ["6", "pending"], ["5", "pending"], ["3", "pending"],
    ["8", "pending"], ["4", "rejected"], ["2", "approved"], ["1", "pending"],
  ]);

  const nextDay = await readPactWorkspace(sql, 10, new Date("2026-03-09T07:00:00.000Z"));
  assert.equal(nextDay.checkInDay, "2026-03-09");
  assert.deepEqual(nextDay.pacts[1].checkIns.map(({ pending, approved, rejected }) => [pending, approved, rejected]), [
    [0, 0, 0], [1, 0, 0], [0, 0, 0],
  ]);

  const fall = await readPactWorkspace(sql, 10, new Date("2026-11-02T07:59:59.999Z"));
  assert.equal(fall.checkInDay, "2026-11-01");
  assert.equal(fall.pacts[1].checkIns[0].pending, 2);
});

test("concurrent Google callbacks converge without linking a password account implicitly", { skip }, async (t) => {
  const { sql, connectionString } = await pilot(t);
  const previousUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = connectionString;
  t.after(async () => {
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
    await db().end();
  });

  const identity = { subject: "same-subject", email: "new@example.test" };
  const results = await Promise.all([
    resolveGoogleAccount(identity, null),
    resolveGoogleAccount({ ...identity, email: "changed@example.test" }, null),
  ]);
  assert.ok("userId" in results[0]);
  assert.deepEqual(results[0], results[1]);
  const users = await sql.query("SELECT id FROM users WHERE email IN ('new@example.test','changed@example.test')");
  assert.deepEqual(users.rows, [{ id: results[0].userId }]);

  const emailRace = await Promise.all([
    resolveGoogleAccount({ subject: "email-one", email: "shared@example.test" }, null),
    resolveGoogleAccount({ subject: "email-two", email: "shared@example.test" }, null),
  ]);
  assert.equal(emailRace.filter((result) => "userId" in result).length, 1);
  assert.deepEqual(emailRace.find((result) => "error" in result), {
    error: "Sign in with your password first, then choose Link Google account.",
  });

  const passwordEmail = { subject: "password-account", email: "two@example.test" };
  assert.deepEqual(await resolveGoogleAccount(passwordEmail, null), {
    error: "Sign in with your password first, then choose Link Google account.",
  });
  const links = await Promise.all([
    resolveGoogleAccount(passwordEmail, 2),
    resolveGoogleAccount({ ...passwordEmail, subject: "other-subject" }, 2),
  ]);
  assert.deepEqual(links.find((result) => "userId" in result), { userId: 2 });
  assert.deepEqual(links.find((result) => "error" in result), {
    error: "Your Ante account already has a Google account linked.",
  });
});


test("stores concurrent retries once and keeps all proof media scoped to pact members", { skip }, async (t) => {
  const { sql } = await pilot(t);
  const submissionId = randomUUID();
  const capture = { submissionId, title: "", explanation: "", bytes: Buffer.from("capture"), contentType: "video/webm" } as const;
  const retries = await Promise.all([
    storeCapturedProof(sql, 1, 10, capture, 1000),
    storeCapturedProof(sql, 1, 10, capture, 2000),
  ]);
  assert.ok(retries.every(({ member }) => member));
  assert.equal(retries.filter(({ proofId }) => proofId !== null).length, 1);
  assert.deepEqual(await storeCapturedProof(sql, 1, 12, capture, 3000), { member: false, proofId: null });

  const { rows } = await sql.query(`
    SELECT id, title, image_key, video_key, media_content_type FROM proofs
  `);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, "Shared");
  assert.equal(rows[0].image_key, null);
  assert.ok(rows[0].video_key);
  assert.equal(rows[0].media_content_type, "video/webm");
  assert.equal((await sql.query("SELECT * FROM proof_media")).rowCount, 1);
  const id = rows[0].id;
  assert.deepEqual(await readProofMedia(sql, id, 2), { bytes: capture.bytes, object_key: null, content_type: "video/webm" });
  assert.equal(await readProofMedia(sql, id, 12), undefined);
  assert.equal((await readPactWorkspace(sql, 2, new Date(2000))).proofs[0].video, `/proofs/media?id=${id}`);

  const photo = { ...capture, contentType: "image/png" } as const;
  assert.ok((await storeCapturedProof(sql, 3, 10, photo, 4000)).proofId);
  assert.ok((await storeCapturedProof(sql, 1, 2, photo, 5000)).proofId);
  const workspace = await readPactWorkspace(sql, 10, new Date(5000));
  assert.equal(workspace.proofs.length, 3);
  assert.equal(workspace.proofs.filter((proof) => proof.image).length, 2);
  assert.equal(workspace.proofs.filter((proof) => proof.video).length, 1);

  await assert.rejects(storeCapturedProof(sql, 1, 10, {
    ...capture, submissionId: randomUUID(), bytes: Buffer.alloc(0),
  }, 6000), { code: "23514" });
  assert.equal((await sql.query("SELECT * FROM proofs")).rowCount, 3);
  assert.equal((await sql.query("SELECT * FROM proof_media")).rowCount, 3);
});

test("profile handles are unique and photo and bio visibility follow pact membership", { skip }, async (t) => {
  const { sql } = await pilot(t);
  assert.equal(await readOwnProfile(sql, 10), null);
  const image = Buffer.from("ffd8ff", "hex");
  const created = await upsertProfile(sql, 10, "daily_coder", "One problem a day.", { bytes: image, type: "image/jpeg" });
  assert.ok(created?.photo);
  assert.deepEqual(await readOwnProfile(sql, 10), created);
  assert.deepEqual(await readMemberProfile(sql, "daily_coder", 2), created);
  assert.equal(await readMemberProfile(sql, "daily_coder", 4), null);
  assert.equal(await readProfilePhoto(sql, 10, 4), undefined);
  assert.deepEqual(await readProfilePhoto(sql, 10, 2), { photo: image, photo_type: "image/jpeg" });
  assert.equal(await upsertProfile(sql, 2, "daily_coder", "Other bio", "keep"), null);
  assert.equal(await readOwnProfile(sql, 2), null);

  const { pacts } = await readPactWorkspace(sql, 2, new Date());
  assert.equal(pacts[0].checkIns[1].label, "@daily_coder");
  assert.deepEqual(pacts[0].checkIns[1].profile, { username: "daily_coder", photo: created.photo });

  const renamed = await upsertProfile(sql, 10, "daily_coding", "", "keep");
  assert.equal(renamed?.photo, created.photo);
  assert.equal(await readMemberProfile(sql, "daily_coder", 2), null);
  assert.equal((await readMemberProfile(sql, "daily_coding", 2))?.bio, "");
  const removed = await upsertProfile(sql, 10, "daily_coding", "", "remove");
  assert.equal(removed?.photo, undefined);
  assert.equal(await readProfilePhoto(sql, 10, 2), undefined);
});

test("profile posts separate public media from pact proof access and only authors can publish", { skip }, async (t) => {
  const { sql } = await pilot(t);
  const bytes = Buffer.from("89504e470d0a1a0a", "hex");
  await upsertProfile(sql, 10, "private_poster", "Daily work", { bytes, type: "image/png" });
  await sql.query(`
    INSERT INTO proofs (id,pact,author,title,explanation,image,image_type,submitted_at)
    VALUES (1,1,10,'Published clip','A note',$1,'image/png',10),
           (2,1,10,'Private draft','Private note',$1,'image/png',11)
  `, [bytes]);

  assert.equal(await addProfilePost(sql, 1, 2, 1000), false);
  assert.equal(await updatePostVisibility(sql, 1, 10, "public"), false);
  await Promise.all([
    addProfilePost(sql, 1, 10, 1000),
    addProfilePost(sql, 1, 10, 1000),
    addProfilePost(sql, 2, 10, 2000),
  ]);
  assert.deepEqual((await readOwnPosts(sql, 10)).map((post) => post.visibility), ["private", "private"]);
  assert.deepEqual(await readPublicPosts(sql, "private_poster"), []);
  assert.equal(await readPostMedia(sql, 1, 2), undefined);
  assert.deepEqual(await readPostMedia(sql, 1, 10), { bytes, object_key: null, content_type: "image/png" });
  assert.equal(await readMemberProfile(sql, "private_poster", null), null);
  assert.equal(await updatePostVisibility(sql, 1, 2, "public"), false);

  assert.equal(await updatePostVisibility(sql, 1, 10, "public"), true);
  await addProfilePost(sql, 1, 10, 3000);
  assert.deepEqual((await readPublicPosts(sql, "private_poster")).map(({ id, postedAt }) => [id, postedAt]), [
    ["1", "1970-01-01T00:00:01.000Z"],
  ]);
  assert.equal((await readOwnPosts(sql, 10))[0].pactName, "Shared");
  assert.equal((await readPublicPosts(sql, "private_poster", 2))[0].pactName, "Shared");
  assert.equal((await readPublicPosts(sql, "private_poster", 10))[0].pactName, "Shared");
  assert.equal((await readPublicPosts(sql, "private_poster", 4))[0].pactName, undefined);
  assert.equal((await readPublicPosts(sql, "private_poster"))[0].pactName, undefined);
  assert.ok(await readMemberProfile(sql, "private_poster", null));
  assert.ok(await readProfilePhoto(sql, 10, null));
  assert.deepEqual(await readPostMedia(sql, 1, null), { bytes, object_key: null, content_type: "image/png" });
  assert.equal(await readPostMedia(sql, 2, null), undefined);
  assert.equal((await readPactWorkspace(sql, 2, new Date())).proofs[0].posted, undefined);
  assert.equal((await readPactWorkspace(sql, 10, new Date())).proofs[0].posted, true);

  assert.equal(await updatePostVisibility(sql, 1, 10, "private"), true);
  assert.equal(await readPostMedia(sql, 1, null), undefined);
  assert.equal(await readMemberProfile(sql, "private_poster", null), null);
  assert.equal(await readProfilePhoto(sql, 10, null), undefined);
  assert.ok(await readMemberProfile(sql, "private_poster", 2));

  await Promise.all([
    upsertProfile(sql, 10, "renamed_poster", "", "keep", true),
    updateProfileDetails(sql, 10, "New bio", "keep"),
    updateProfileDetails(sql, 10, null, "remove"),
  ]);
  assert.deepEqual(await readOwnProfile(sql, 10), { username:"renamed_poster", bio:"New bio", photo: undefined });
});


test("preserves the original pact day across the DST cutoff, retries, peer review and clarification", { skip }, async (t) => {
  const { sql } = await pilot(t);
  await sql.query("UPDATE pacts SET first_day='2026-03-07', tracking_from='2026-03-07' WHERE id=1");
  await sql.query("UPDATE members SET joined_at=$1 WHERE pact=1 AND user_id=11", [Date.parse("2026-03-08T07:59:59Z")]);
  const capture = { submissionId: randomUUID(), title: "", explanation: "", bytes: Buffer.from("capture"), contentType: "image/png" } as const;
  const cutoff = Date.parse("2026-03-08T08:00:00Z");
  const deadline = Date.parse("2026-03-09T08:00:00Z");
  const first = await storeCapturedProof(sql, 1, 10, capture, cutoff - 1, "pending");
  assert.ok(first.proofId);
  assert.equal((await loadPendingProofAnalysis(sql, first.proofId, cutoff))?.activity, "Shared");
  assert.equal((await storeCapturedProof(sql, 1, 10, capture, cutoff)).proofId, null);
  const second = await storeCapturedProof(sql, 1, 10, { ...capture, submissionId: randomUUID() }, cutoff, "pending");
  assert.ok(second.proofId);
  const practice = await storeCapturedProof(sql, 1, 11, { ...capture, submissionId: randomUUID() }, cutoff - 1);
  assert.ok(practice.proofId);
  const { rows } = await sql.query(
    "SELECT id, pact_day::text, scheduled_day::text, cutoff_at, review_deadline FROM proofs ORDER BY id",
  );
  assert.equal(rows.find((row) => row.id === first.proofId).scheduled_day, "2026-03-07");
  assert.equal(rows.find((row) => row.id === first.proofId).review_deadline, String(deadline));
  assert.equal(rows.find((row) => row.id === second.proofId).scheduled_day, "2026-03-08");
  assert.equal(rows.find((row) => row.id === practice.proofId).scheduled_day, null);

  assert.equal(await storeProofReview(sql, first.proofId, 12, "approved", "", cutoff), false);
  assert.equal(await storeProofReview(sql, first.proofId, 2, "rejected", "Show the final step", cutoff), true);
  assert.equal(await resolveProofAnalysis(sql, first.proofId, "passed", cutoff + 1), false);
  assert.equal(await storeProofClarification(sql, first.proofId, 10, "One minute too early", cutoff - 1), false);
  const clarifications = await Promise.all([
    storeProofClarification(sql, first.proofId, 10, "The last step is in the lower corner.", cutoff + 1),
    storeProofClarification(sql, first.proofId, 10, "Duplicate clarification", cutoff + 2),
  ]);
  assert.equal(clarifications.filter(Boolean).length, 1);
  assert.equal(await storeProofReview(sql, first.proofId, 2, "approved", "Got it", deadline - 1), true);
  assert.equal(await storeProofReview(sql, first.proofId, 11, "approved", "", deadline), false);
  assert.equal(await resolveProofAnalysis(sql, second.proofId, "flagged", cutoff + 10, "Check the lower corner."), true);
  const workspace = await readPactWorkspace(sql, 10, new Date(deadline - 1));
  const reviewed = workspace.proofs.find((proof) => proof.id === String(first.proofId));
  const flagged = workspace.proofs.find((proof) => proof.id === String(second.proofId));
  assert.equal(reviewed?.status, "approved");
  assert.equal(reviewed?.approvalSource, "peer");
  assert.match(reviewed?.review ?? "", /Show the final step.*Got it/);
  assert.equal(flagged?.assessmentNote, "Check the lower corner.");
  const { checkIns } = workspace.pacts.find((pact) => pact.id === "1")!;
  assert.equal(checkIns[0].streak, 1);
  assert.deepEqual(checkIns[0].lastResult, { day: "2026-03-08", status: "pending" });

  const auto = await storeCapturedProof(sql, 1, 10, { ...capture, submissionId: randomUUID() }, cutoff + 1, "pending");
  assert.ok(auto.proofId);
  const secondDeadline = Date.parse("2026-03-10T07:00:00Z");
  assert.equal(await resolveProofAnalysis(sql, auto.proofId, "passed", secondDeadline), false);
  assert.equal(await resolveProofAnalysis(sql, auto.proofId, "passed", secondDeadline - 1, "Clear proof."), true);
  assert.equal(await storeProofReview(sql, auto.proofId, 2, "rejected", "Too late", secondDeadline - 1), false);
  const completed = await readPactWorkspace(sql, 10, new Date(secondDeadline - 1));
  assert.equal(completed.proofs.find((proof) => proof.id === String(auto.proofId))?.approvalSource, "ai");
  assert.equal(completed.pacts.find((pact) => pact.id === "1")?.checkIns[0].streak, 2);
});

test("concurrent saves of a scheduled synthetic proof create one shadow job and no runs", { skip }, async (t) => {
  const { sql } = await pilot(t);
  await sql.query(`
    UPDATE pacts SET time_zone='UTC', first_day='2026-01-01',
      tracking_from='2026-01-01' WHERE id=1
  `);
  const capture = {
    submissionId: randomUUID(), title: "Test", explanation: "",
    contentType: "image/jpeg" as const, bytes: Buffer.from("ffd8ff", "hex"),
  };
  const day = Date.parse("2026-01-02T12:00:00Z");
  const save = () => storeCapturedProof(sql, 1, 10, capture, day, "unavailable", "synthetic-v1");
  await Promise.all([save(), save()]);

  const { rows } = await sql.query(`
    SELECT p.assessment, j.pipeline_version, j.state, j.mode, j.attempt_count, j.published_at
    FROM proofs p JOIN proof_review_jobs j ON j.proof_id=p.id
  `);
  assert.deepEqual(rows, [{
    assessment: "unavailable", pipeline_version: "synthetic-v1", state: "ready", mode: "shadow",
    attempt_count: 0, published_at: null,
  }]);
  assert.equal((await sql.query("SELECT * FROM proofs")).rowCount, 1);
  assert.equal((await sql.query("SELECT * FROM proof_media")).rowCount, 1);
  assert.equal((await sql.query("SELECT * FROM proof_analysis_runs")).rowCount, 0);

  // Normal saves, off-schedule captures and the existing AI path stay out of the trial.
  const fresh = () => ({ ...capture, submissionId: randomUUID() });
  await storeCapturedProof(sql, 1, 10, fresh(), day);
  await storeCapturedProof(sql, 1, 10, fresh(), Date.parse("2026-03-01T12:00:00Z"), "unavailable", "synthetic-v1");
  await storeCapturedProof(sql, 1, 10, fresh(), day, "pending", "synthetic-v1");
  assert.equal((await sql.query("SELECT * FROM proofs")).rowCount, 4);
  assert.equal((await sql.query("SELECT * FROM proof_review_jobs")).rowCount, 1);
});

test("review jobs allow one active run, three attempts and one successful result", { skip }, async (t) => {
  const { sql } = await pilot(t);
  await addProof(sql, 1, 1, 10, "2026-01-02T12:00:00Z");
  const createJob = () => sql.query(`
    INSERT INTO proof_review_jobs (proof_id, pipeline_version) VALUES (1, 'synthetic-v1') RETURNING id
  `);
  const { rows: [job] } = await createJob();
  await assert.rejects(createJob(), { code: "23505" });

  const start = (attempt: number) => sql.query(`
    INSERT INTO proof_analysis_runs (job_id, attempt_no, provider, model) VALUES ($1, $2, 'local', 'fixture')
  `, [job.id, attempt]);
  const timeout = (attempt: number) => sql.query(`
    UPDATE proof_analysis_runs SET outcome='error', error_code='timeout', finished_at=clock_timestamp()
    WHERE job_id=$1 AND attempt_no=$2
  `, [job.id, attempt]);
  await start(1);
  await assert.rejects(start(2), { constraint: "proof_runs_one_active" });
  await timeout(1);
  await assert.rejects(start(1), { code: "23505" });
  await start(2);
  await timeout(2);
  await start(3);
  const succeed = (attempt: number) => sql.query(`
    UPDATE proof_analysis_runs SET outcome='succeeded', finished_at=clock_timestamp(), error_code=NULL,
      finding='supported', reason_code='rule_visible', sample_ms='{0}', evidence_indices='{0}'
    WHERE job_id=$1 AND attempt_no=$2
  `, [job.id, attempt]);
  await succeed(3);
  await assert.rejects(succeed(2), { constraint: "proof_runs_one_success" });
  await assert.rejects(start(4), { code: "23514" });
  assert.equal((await sql.query("SELECT * FROM proof_analysis_runs")).rowCount, 3);

  await sql.query("DELETE FROM proofs WHERE id=1");
  assert.equal((await sql.query("SELECT * FROM proof_review_jobs")).rowCount, 0);
  assert.equal((await sql.query("SELECT * FROM proof_analysis_runs")).rowCount, 0);
});

async function scheduleHostedPact(sql: Pool) {
  await sql.query(`
    UPDATE pacts SET time_zone='UTC',
      first_day=(clock_timestamp() AT TIME ZONE 'UTC')::date - 1,
      tracking_from=(clock_timestamp() AT TIME ZONE 'UTC')::date - 1 WHERE id=1
  `);
}

test("a hosted reservation waits for finalization and a failed job write rolls back the save", { skip }, async (t) => {
  const { sql } = await pilot(t);
  await scheduleHostedPact(sql);
  const submission = { pactId: 1, authorId: 10, submissionId: randomUUID() };
  const fields = { submissionId: submission.submissionId, title: "Test", explanation: "" };
  const pending = await reserveProofUpload(sql, submission, "image/jpeg", 128);
  assert.ok(pending.status === "pending");
  const finish = () => finishProofUpload(sql, submission, fields, pending.upload, "synthetic-v1");
  assert.equal((await sql.query("SELECT * FROM proof_review_jobs")).rowCount, 0);

  // The pilot() helper gives this test its own disposable schema.
  await sql.query("ALTER TABLE proof_review_jobs ADD CONSTRAINT force_error CHECK (false)");
  await assert.rejects(finish(), { code: "23514" });
  assert.equal((await sql.query("SELECT * FROM proofs")).rowCount, 0);
  assert.equal((await sql.query("SELECT * FROM proof_media")).rowCount, 0);
  assert.equal((await sql.query("SELECT * FROM proof_uploads")).rowCount, 1);

  await sql.query("ALTER TABLE proof_review_jobs DROP CONSTRAINT force_error");
  const results = await Promise.all([finish(), finish()]);
  assert.deepEqual(results.map((state) => state.status), ["saved", "saved"]);
  const { rows } = await sql.query(`
    SELECT p.submission_id, m.object_key, j.pipeline_version, j.mode, j.state
    FROM proofs p JOIN proof_media m ON m.id=p.image_key
    JOIN proof_review_jobs j ON j.proof_id=p.id
  `);
  assert.deepEqual(rows, [{
    submission_id: submission.submissionId, object_key: pending.upload.object_key,
    pipeline_version: "synthetic-v1", mode: "shadow", state: "ready",
  }]);
  assert.equal((await sql.query("SELECT * FROM proof_analysis_runs")).rowCount, 0);
  assert.equal((await sql.query("SELECT * FROM proof_uploads")).rowCount, 0);
});

test("finalizes one hosted proof across retries and preserves playback visibility", { skip }, async (t) => {
  const { sql } = await pilot(t);
  await scheduleHostedPact(sql);
  const submission = { pactId: 1, authorId: 10, submissionId: randomUUID() };
  const outsider = { ...submission, authorId: 4 };
  assert.equal((await reserveProofUpload(sql, outsider, "video/webm", 64)).status, "denied");

  const upperCaseId = { ...submission, submissionId: submission.submissionId.toUpperCase() };
  const attempts = [submission, upperCaseId, submission, upperCaseId];
  const reservations = await Promise.all(attempts.map((request) => reserveProofUpload(sql, request, "video/webm", 64)));
  const first = reservations[0];
  assert.equal(first.status, "pending");
  if (first.status !== "pending") assert.fail("Expected an upload reservation.");
  assert.ok(reservations.every((state) => state.status === "pending" && state.upload.object_key === first.upload.object_key));
  assert.equal((await reserveProofUpload(sql, submission, "video/webm", 65)).status, "different");
  assert.equal((await sql.query("SELECT * FROM proofs")).rowCount, 0);
  const fields = { submissionId: submission.submissionId, title: "A short clip", explanation: "" };
  assert.equal((await finishProofUpload(sql, submission, fields, { ...first.upload, expected_size: 1 })).status, "different");

  const finished = await Promise.all(Array.from({ length: 4 }, () => finishProofUpload(sql, submission, fields, first.upload)));
  assert.deepEqual(finished.map((state) => state.status), ["saved", "saved", "saved", "saved"]);
  // Retrying a regular save with the trial enabled must never enroll a historical proof.
  assert.equal((await finishProofUpload(sql, submission, fields, first.upload, "synthetic-v1")).status, "saved");
  assert.equal((await sql.query("SELECT * FROM proof_review_jobs")).rowCount, 0);
  const { rows: [proof] } = await sql.query<{ id: number }>("SELECT id FROM proofs");
  assert.equal((await sql.query("SELECT * FROM proofs")).rowCount, 1);
  assert.equal((await sql.query("SELECT * FROM proof_media")).rowCount, 1);
  assert.equal((await sql.query("SELECT * FROM proof_uploads")).rowCount, 0);
  assert.equal((await reserveProofUpload(sql, submission, "video/webm", 64)).status, "saved");
  assert.equal((await findProofUpload(sql, outsider)).status, "denied");
  const media = { bytes: null, object_key: first.upload.object_key, content_type: "video/webm" };
  assert.deepEqual(await readProofMedia(sql, proof.id, 2), media);
  assert.equal(await readProofMedia(sql, proof.id, 4), undefined);

  await upsertProfile(sql, 10, "screen_test", "", "keep");
  await addProfilePost(sql, proof.id, 10, Date.now());
  assert.equal(await readPostMedia(sql, proof.id, 2), undefined);
  assert.deepEqual(await readPostMedia(sql, proof.id, 10), media);
  await updatePostVisibility(sql, proof.id, 10, "public");
  assert.deepEqual(await readPostMedia(sql, proof.id, null), media);
  await updatePostVisibility(sql, proof.id, 10, "private");
  assert.equal(await readPostMedia(sql, proof.id, null), undefined);

  const abandoned = { ...submission, submissionId: randomUUID() };
  const pending = await reserveProofUpload(sql, abandoned, "image/png", 64);
  if (pending.status !== "pending") assert.fail("Expected a pending upload.");
  await sql.query("UPDATE proof_uploads SET expires_at=clock_timestamp() - interval '1 second'");
  const abandonedFields = { ...fields, submissionId: abandoned.submissionId };
  assert.equal((await finishProofUpload(sql, abandoned, abandonedFields, pending.upload)).status, "expired");
  assert.equal((await reserveProofUpload(sql, abandoned, "image/png", 64)).status, "expired");
});

test("proof cleanup skips locked and referenced objects and reclaims expired keys for late PUTs", { skip }, async (t) => {
  const { sql } = await pilot(t);
  const submission = { pactId: 1, authorId: 10, submissionId: randomUUID() };
  const pending = await reserveProofUpload(sql, submission, "image/png", 64);
  if (pending.status !== "pending") assert.fail("Expected a pending upload.");
  const key = pending.upload.object_key;
  await sql.query("UPDATE proof_uploads SET expires_at=clock_timestamp() - interval '1 minute'");
  assert.equal(await countExpiredProofUploads(sql), 0);
  await sql.query("UPDATE proof_uploads SET expires_at=clock_timestamp() - interval '16 minutes'");

  const lock = await sql.connect();
  try {
    await lock.query("BEGIN");
    await lock.query("SELECT object_key FROM proof_uploads WHERE object_key=$1 FOR UPDATE", [key]);
    assert.equal(await countExpiredProofUploads(sql), 1);
    assert.deepEqual(await claimExpiredProofUploads(sql), []);
  } finally {
    try {
      await lock.query("ROLLBACK");
    } finally {
      lock.release();
    }
  }

  const fields = { submissionId: submission.submissionId, title: "Expired upload", explanation: "" };
  const [finalized, firstWorker, secondWorker] = await Promise.all([
    finishProofUpload(sql, submission, fields, pending.upload),
    claimExpiredProofUploads(sql),
    claimExpiredProofUploads(sql),
  ]);
  const retry = await claimExpiredProofUploads(sql);
  assert.equal(finalized.status, "expired");
  assert.deepEqual([...firstWorker, ...secondWorker, ...retry], [{ object_key: key }]);
  assert.equal(await countExpiredProofUploads(sql), 0);
  assert.equal((await sql.query("SELECT * FROM proofs")).rowCount, 0);

  await sql.query("UPDATE proof_uploads SET expires_at=clock_timestamp() + interval '1 minute'");
  assert.equal((await finishProofUpload(sql, submission, fields, pending.upload)).status, "expired");
  await sql.query(`
    UPDATE proof_uploads
    SET expires_at=clock_timestamp() - interval '16 minutes', cleanup_after=clock_timestamp() - interval '1 second'
  `);
  assert.deepEqual(await claimExpiredProofUploads(sql), [{ object_key: key }]);
  await sql.query("UPDATE proof_uploads SET cleanup_after=clock_timestamp() - interval '1 second'");
  await storeCapturedProof(sql, submission.pactId, submission.authorId,
    { ...fields, objectKey: key, contentType: "image/png" }, Date.now());
  assert.equal(await countExpiredProofUploads(sql), 0);
  assert.deepEqual(await claimExpiredProofUploads(sql), []);

  const second = await reserveProofUpload(sql, { ...submission, submissionId: randomUUID() }, "image/png", 64);
  if (second.status !== "pending") assert.fail("Expected a pending upload.");
  await sql.query("UPDATE proof_uploads SET expires_at=clock_timestamp() - interval '15 minutes' WHERE object_key=$1", [second.upload.object_key]);
  assert.equal(await countExpiredProofUploads(sql, 1), 1);
  assert.deepEqual(await claimExpiredProofUploads(sql, 1), [{ object_key: second.upload.object_key }]);
});

test("proof cleanup can claim a newer expired reservation ahead of an older recurring recheck", { skip }, async (t) => {
  const { sql } = await pilot(t);
  const submission = { pactId: 1, authorId: 10, submissionId: randomUUID() };
  const older = await reserveProofUpload(sql, submission, "image/png", 64);
  const newer = await reserveProofUpload(sql, { ...submission, submissionId: randomUUID() }, "image/png", 64);
  if (older.status !== "pending" || newer.status !== "pending") assert.fail("Expected two pending uploads.");
  await sql.query(`
    UPDATE proof_uploads
    SET expires_at=clock_timestamp() - interval '2 hours', cleanup_after=clock_timestamp() - interval '1 second'
    WHERE object_key=$1
  `, [older.upload.object_key]);
  await sql.query(`
    UPDATE proof_uploads SET expires_at=clock_timestamp() - interval '16 minutes' WHERE object_key=$1
  `, [newer.upload.object_key]);
  assert.equal(await countExpiredProofUploads(sql), 2);
  assert.deepEqual(await claimExpiredProofUploads(sql, 1), [{ object_key: newer.upload.object_key }]);
  assert.deepEqual(await claimExpiredProofUploads(sql, 1), [{ object_key: older.upload.object_key }]);
});

for (const size of [10, 50]) {
  test(`handles ${size} simultaneous check-ins and replays across Pacific midnight`, { skip }, async (t) => {
    const { sql } = await pilot(t);
    const cutoff = Date.parse("2026-03-08T08:00:00Z");
    await sql.query("UPDATE pacts SET first_day='2026-03-07', tracking_from='2026-03-07' WHERE id=1");
    await sql.query(`
      INSERT INTO users (id, email, hash)
      SELECT i, i || '@example.test', '' FROM generate_series(101, $1::int) i
    `, [100 + size]);
    await sql.query("INSERT INTO members (user_id, pact) SELECT id, 1 FROM users WHERE id > 100");

    const entries = Array.from({ length: size }, (_, i) => ({
      author: 101 + i,
      accepted: cutoff + i - size / 2,
      capture: { submissionId: randomUUID(), title: "Study", explanation: "",
        objectKey: `proofs/${randomUUID()}`, contentType: "image/png" as const },
    }));
    const start = performance.now();
    const saved = await Promise.all(entries.map(({ author, capture, accepted }) =>
      storeCapturedProof(sql, 1, author, capture, accepted, "unavailable", "synthetic-v1")));
    t.diagnostic(`${size} writes in ${Math.round(performance.now() - start)} ms, ${sql.totalCount} clients`);
    assert.ok(saved.every(entry => entry.proofId !== null));

    const retries = await Promise.all(entries.map(({ author, capture }) =>
      storeCapturedProof(sql, 1, author, capture, cutoff + 1000, "unavailable", "synthetic-v1")));
    assert.ok(retries.every(entry => entry.member && entry.proofId === null));
    const { rows } = await sql.query(`
      SELECT author, scheduled_day::text AS day, object_key FROM proofs
      JOIN proof_media ON proof_media.id = image_key ORDER BY author
    `);
    assert.deepEqual(rows, entries.map(({ author, accepted, capture }) => ({
      author, day: accepted < cutoff ? "2026-03-07" : "2026-03-08", object_key: capture.objectKey,
    })));
    assert.equal((await sql.query("SELECT count(*)::int AS n FROM proof_media")).rows[0].n, size);
    const { rows: jobs } = await sql.query("SELECT proof_id FROM proof_review_jobs ORDER BY proof_id");
    assert.deepEqual(jobs.map((job) => job.proof_id), saved.map((entry) => entry.proofId!).sort((a, b) => a - b));
    const decisions = await Promise.all(saved.map(({ proofId }) =>
      storeProofReview(sql, proofId!, 2, "approved", "", cutoff + 2000)));
    assert.ok(decisions.every(Boolean));
    const { pacts } = await readPactWorkspace(sql, 2, new Date(cutoff + 3000));
    const authors = pacts.find(pact => pact.id === "1")!.checkIns.filter(member => Number(member.memberId) > 100);
    assert.equal(authors.length, size);
    assert.ok(authors.every(member => member.streak === 1));
    assert.equal(sql.waitingCount, 0);
    assert.ok(sql.totalCount <= 4, "The pilot should use at most four clients per pool.");
  });
}
