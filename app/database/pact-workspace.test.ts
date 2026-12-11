import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test, type TestContext } from "node:test";
import { Pool } from "pg";
import { resolveGoogleAccount } from "./google-accounts";
import { readPactWorkspace } from "./pact-workspace";
import { readProofMedia, storeCapturedProof } from "./proof-media";
import { db } from "./postgres";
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
  const sql = new Pool({ connectionString: scoped.href });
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

  assert.deepEqual(workspace.pacts, [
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
  assert.deepEqual(spring.pacts[1].checkIns, [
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
  assert.deepEqual(await Promise.all([
    storeCapturedProof(sql, 1, 10, capture, 1000),
    storeCapturedProof(sql, 1, 10, capture, 2000),
  ]), [true, true]);
  assert.equal(await storeCapturedProof(sql, 1, 12, capture, 3000), false);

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
  assert.deepEqual(await readProofMedia(sql, id, 2), { bytes: capture.bytes, content_type: "video/webm" });
  assert.equal(await readProofMedia(sql, id, 12), undefined);
  assert.equal((await readPactWorkspace(sql, 2, new Date(2000))).proofs[0].video, `/proofs/media?id=${id}`);

  const photo = { ...capture, contentType: "image/png" } as const;
  assert.equal(await storeCapturedProof(sql, 3, 10, photo, 4000), true);
  assert.equal(await storeCapturedProof(sql, 1, 2, photo, 5000), true);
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
  assert.deepEqual(await readPostMedia(sql, 1, 10), { bytes, content_type: "image/png" });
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
  assert.deepEqual(await readPostMedia(sql, 1, null), { bytes, content_type: "image/png" });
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
