import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { readPactWorkspace } from "./pact-workspace";
import { migrate } from "./schema";

function pilot(t: TestContext) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  migrate(sql);
  sql.exec(`
    INSERT INTO users VALUES
      (2, 'two@example.test', ''), (4, 'four@example.test', ''),
      (5, 'five@example.test', ''), (10, 'ten@example.test', ''),
      (11, 'eleven@example.test', ''), (12, 'twelve@example.test', '');
    INSERT INTO pacts VALUES
      (1, 'Shared', 30, 'Every day', '', 'sx', 'si', 0),
      (2, 'Private', 30, 'Every day', '', 'px', 'pi', 0),
      (3, 'Solo', 30, 'Every day', '', 'mx', 'mi', 0);
    INSERT INTO members VALUES (2,1), (10,1), (11,1), (4,2), (5,2), (10,3);
  `);
  return sql;
}

function addProof(sql: DatabaseSync, id: number, pact: number, author: number, submittedAt: string) {
  sql.prepare(`
    INSERT INTO proofs (id, pact, author, title, explanation, submitted_at)
    VALUES (?, ?, ?, 'Worked problem', 'Explanation', ?)
  `).run(id, pact, author, Date.parse(submittedAt));
}

test("returns scoped pacts with every member ordered by viewer then numeric ID", (t) => {
  const sql = pilot(t);
  addProof(sql, 1, 2, 4, "2026-01-17T08:00:00.000Z");
  const now = new Date("2026-01-17T10:00:00.000Z");
  const workspace = readPactWorkspace(sql, 10, now);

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
  assert.deepEqual(readPactWorkspace(sql, 12, now), {
    pacts: [], proofs: [], checkInDay: "2026-01-17",
  });
});

test("counts each status on the Pacific submission day across midnight and DST", (t) => {
  const sql = pilot(t);
  addProof(sql, 1, 1, 10, "2026-03-08T07:59:59.999Z");
  addProof(sql, 2, 1, 10, "2026-03-08T08:00:00.000Z");
  addProof(sql, 3, 1, 10, "2026-03-09T06:59:59.999Z");
  addProof(sql, 4, 1, 2, "2026-03-08T19:00:00.000Z");
  addProof(sql, 5, 1, 2, "2026-03-09T07:00:00.000Z");
  addProof(sql, 6, 1, 10, "2026-11-01T08:30:00.000Z");
  addProof(sql, 7, 1, 10, "2026-11-01T09:30:00.000Z");
  addProof(sql, 8, 3, 10, "2026-03-08T20:00:00.000Z");

  sql.prepare("INSERT INTO reviews VALUES (2, 2, 'approved', '', ?)").run(Date.parse("2026-03-09T08:00:00.000Z"));
  sql.prepare("INSERT INTO reviews VALUES (4, 10, 'rejected', 'Add a step', ?)").run(Date.parse("2026-03-10T08:00:00.000Z"));

  const spring = readPactWorkspace(sql, 10, new Date("2026-03-09T06:59:59.999Z"));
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

  const nextDay = readPactWorkspace(sql, 10, new Date("2026-03-09T07:00:00.000Z"));
  assert.equal(nextDay.checkInDay, "2026-03-09");
  assert.deepEqual(nextDay.pacts[1].checkIns.map(({ pending, approved, rejected }) => [pending, approved, rejected]), [
    [0, 0, 0], [1, 0, 0], [0, 0, 0],
  ]);

  const fall = readPactWorkspace(sql, 10, new Date("2026-11-02T07:59:59.999Z"));
  assert.equal(fall.checkInDay, "2026-11-01");
  assert.equal(fall.pacts[1].checkIns[0].pending, 2);
});
