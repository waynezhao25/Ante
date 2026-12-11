import assert from "node:assert/strict";
import { test } from "node:test";
import { assessProof } from "./proof-vision";

const proof = { bytes: Buffer.from("photo fixture"), contentType: "image/jpeg" as const, activity: "Practice coding" };
const config = { apiKey: "fixture", model: "gpt-6.2-sol" };

test("sends only the habit and evidence, then parses the structured verdict", async () => {
  const result = await assessProof(proof, config, async (_url, options) => {
    const request = JSON.parse(String(options?.body));
    assert.equal(request.store, false);
    assert.equal(request.text.format.strict, true);
    assert.equal(request.input[0].content[0].text, "Pact activity: Practice coding");
    assert.match(request.input[0].content[1].image_url, /^data:image\/jpeg;base64,/);
    return Response.json({
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: '{"decision":"passed","reason":"The photo shows a worked solution."}' }] }],
    });
  });
  assert.deepEqual(result, { assessment: "passed", note: "The photo shows a worked solution." });
});

test("a flagged proof keeps its reason and a service failure stays unavailable", async () => {
  const flagged = await assessProof(proof, config, async () => Response.json({
    status: "completed",
    output: [{ type: "message", content: [{ type: "output_text", text: '{"decision":"flagged","reason":"Show the finished solution."}' }] }],
  }));
  assert.deepEqual(flagged, { assessment: "flagged", note: "Show the finished solution." });
  assert.deepEqual(await assessProof(proof, config, async () => new Response(null, { status: 503 })), { assessment: "unavailable" });
  assert.deepEqual(await assessProof(proof, config, async () => Response.json({
    status: "incomplete",
    output: [{ type: "message", content: [{ type: "output_text", text: '{"decision":"passed","reason":"Incomplete"}' }] }],
  })), { assessment: "unavailable" });
});
