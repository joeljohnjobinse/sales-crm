import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import { before, describe, it } from "node:test";

const API = `http://127.0.0.1:${process.env.API_PORT}/api/v1`;
const secret = process.env.JWT_SECRET!;
const psql = (q: string) => execFileSync("psql", ["-qtAX", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" });

function token(sub: string, email: string) {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const body = `${enc({ alg: "HS256", typ: "JWT" })}.${enc({ sub, email, role: "authenticated", aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}
const ids = { admin: "a0000000-0000-4000-8000-000000000001", manager: "a0000000-0000-4000-8000-000000000002", repA: "a0000000-0000-4000-8000-000000000003", repB: "a0000000-0000-4000-8000-000000000004", outsider: "a0000000-0000-4000-8000-000000000005" } as const;
type Who = keyof typeof ids;
let org = "";

async function call(who: Who | null, method: string, path: string, body?: object, withOrg = true) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (who) headers.authorization = `Bearer ${token(ids[who], `${who}@x.test`)}`;
  if (withOrg && org) headers["x-organisation-id"] = org;
  const res = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

describe("lead workflow", () => {
  let companyId = "", contactId = "", teamId = "";

  before(async () => {
    for (const [who, id] of Object.entries(ids)) psql(`insert into auth.users (id,email,email_confirmed_at) values ('${id}','${who}@x.test',now())`);
    org = (await call("admin", "POST", "/organisations", { name: "Test Printing" }, false)).body.id;
    for (const who of ["manager", "repA", "repB"] as const) {
      const { body } = await call("admin", "POST", "/invitations", { email: `${who}@x.test`, role: who === "manager" ? "manager" : "sales_rep" });
      const acc = await call(who, "POST", "/invitations/accept", { token: body.token }, false);
      assert.equal(acc.status, 201, JSON.stringify({ invite: body, accept: acc.body }));
    }
    const team = await call("admin", "POST", "/teams", { name: "North", managerId: ids.manager });
    assert.equal(team.status, 201, JSON.stringify(team.body));
    teamId = team.body.id;
    assert.equal((await call("admin", "PATCH", `/members/${ids.repA}`, { teamId })).status, 200);
    assert.equal((await call("admin", "PATCH", `/members/${ids.manager}`, { teamId })).status, 200);
  });

  it("rejects missing tokens and bad input", async () => {
    assert.equal((await call(null, "GET", "/companies")).status, 401);
    assert.equal((await call("repA", "POST", "/companies", { name: "" })).status, 400);
    assert.equal((await call("repA", "POST", "/companies", { name: "X", owner_id: ids.admin })).status, 400);
  });

  it("starts a rep's entry as pending and hides it from others", async () => {
    const c = await call("repA", "POST", "/companies", { name: "ABC Advertising LLC" });
    assert.equal(c.status, 201);
    assert.equal(c.body.approval_status, "pending");
    companyId = c.body.id;
    assert.equal((await call("repB", "GET", "/companies")).body.length, 0);
    const k = await call("repA", "POST", "/contacts", { companyId, firstName: "John", email: "John@ABC.test", phone: "+971500000000" });
    assert.equal(k.status, 201);
    contactId = k.body.id;
  });

  it("warns about duplicate contacts", async () => {
    const dup = await call("repA", "POST", "/contacts", { firstName: "Johnny", email: "john@abc.test" });
    assert.equal(dup.status, 409);
    assert.equal((await call("repA", "POST", "/contacts?allowDuplicate=true", { firstName: "Johnny", email: "john@abc.test" })).status, 201);
  });

  it("stops reps approving their own entries", async () => {
    assert.equal((await call("repA", "POST", `/approvals/companies/${companyId}`, { decision: "approve" })).status, 400);
    assert.equal((await call("repB", "POST", `/approvals/companies/${companyId}`, { decision: "approve" })).status, 404);
  });

  it("lets the group manager approve, company first", async () => {
    const list = await call("manager", "GET", "/approvals");
    assert.equal(list.body.companies.length, 1);
    const early = await call("manager", "POST", `/approvals/contacts/${contactId}`, { decision: "approve" });
    assert.equal(early.status, 400);
    assert.match(JSON.stringify(early.body), /approve the company first/);
    assert.equal((await call("manager", "POST", `/approvals/companies/${companyId}`, { decision: "approve" })).status, 201);
    assert.equal((await call("manager", "POST", `/approvals/contacts/${contactId}`, { decision: "approve" })).status, 201);
  });

  it("shows approved entries to everyone but only the workspace", async () => {
    assert.equal((await call("repB", "GET", "/companies")).body.length, 1);
    assert.equal((await call("repB", "PATCH", `/companies/${companyId}`, { name: "Hacked" })).status, 404);
    assert.deepEqual((await call("outsider", "GET", "/companies")).body, []);
    assert.equal((await call("outsider", "POST", "/companies", { name: "Sneaky" })).status, 403);
  });

  it("sends a rep's edit back for approval", async () => {
    const edited = await call("repA", "PATCH", `/companies/${companyId}`, { name: "ABC Advertising" });
    assert.equal(edited.body.approval_status, "pending");
    assert.equal((await call("repB", "GET", "/companies")).body.length, 0);
  });

  it("handles leads, activities and follow-up tasks", async () => {
    await call("manager", "POST", `/approvals/companies/${companyId}`, { decision: "approve" });
    const opp = await call("repA", "POST", "/opportunities", { companyId, primaryContactId: contactId, name: "Digital press", estimatedValue: 85000 });
    assert.equal(opp.status, 201);
    assert.equal(opp.body.stage, "new");
    const moved = await call("repA", "PATCH", `/opportunities/${opp.body.id}`, { stage: "proposal" });
    assert.equal(moved.body.stage, "proposal");
    assert.equal(moved.body.currency, "AED");
    assert.equal((await call("repA", "POST", "/activities", { type: "call", description: "Intro call", opportunityId: opp.body.id })).status, 201);
    assert.equal((await call("repA", "POST", "/activities", { type: "note" })).status, 400);
    const task = await call("repA", "POST", "/tasks", { title: "Send quotation", opportunityId: opp.body.id, dueAt: "2026-12-20T09:00:00Z" });
    assert.equal(task.status, 201);
    assert.equal((await call("repA", "GET", "/tasks?status=open")).body.length, 1);
    const done = await call("repA", "PATCH", `/tasks/${task.body.id}`, { completed: true });
    assert.ok(done.body.completed_at);
    assert.equal((await call("repA", "GET", "/tasks?status=open")).body.length, 0);
  });

  it("limits team management to admins", async () => {
    assert.equal((await call("repA", "POST", "/invitations", { email: "z@x.test" })).status, 403);
    assert.equal((await call("repA", "PATCH", `/members/${ids.repB}`, { role: "admin" })).status, 404);
  });
});
