import assert from "node:assert/strict";
import { test } from "node:test";
import { pactIdeas } from "../landing/ideas";
import { accountContext, destination } from "./navigation";

test("an idea survives account creation, sign-in and a serialized Google callback", () => {
  for (const { slug } of pactIdeas) {
    for (const mode of ["signup", "signin"]) {
      const form = new FormData();
      form.set("flow", "create");
      form.set("idea", slug);
      form.set("mode", mode);
      const path = `/?flow=create&idea=${slug}`;
      assert.equal(destination(form), path);
      const callback = new URLSearchParams(accountContext(form).toString());
      assert.equal(destination(callback), path);
      assert.equal(destination(callback, "Try again"), `${path}&mode=${mode}&error=Try+again`);
    }
  }
});

test("only known activities in the create flow can be suggested", () => {
  const invite = "a".repeat(32);
  assert.equal(destination(new URLSearchParams("flow=create&idea=unknown")), "/?flow=create");
  assert.equal(destination(new URLSearchParams("idea=run")), "/");
  assert.equal(destination(new URLSearchParams("flow=join&idea=guitar")), "/?flow=join");
  assert.equal(
    destination(new URLSearchParams({ flow: "join", invite, idea: "code" })),
    `/?flow=join&invite=${invite}`,
  );
});
