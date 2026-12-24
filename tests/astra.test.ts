import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";

test("Astra Chat Completions sends low effort in both modes and leaves other models alone", async t => {
  const requests: any[] = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    requests.push({ path: req.url, ...body });
    if (body.stream) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end('data: {"choices":[{"delta":{"content":"你好"}}]}\n\ndata: [DONE]\n\n');
    } else {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"choices":[{"message":{"role":"assistant","content":"你好"}}]}');
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });
  const addr = server.address();
  assert(addr && typeof addr === "object");
  process.env.NO_PROXY = "127.0.0.1";
  process.env.OPENAI_BASE_URL = "http://127.0.0.1:" + addr.port + "/v1";
  process.env.OPENAI_API_KEY = "local-test";
  process.env.OPENAI_MODEL = "gpt-6.3-astra";
  delete process.env.AZURE_OPENAI_API_KEY;
  delete process.env.AZURE_OPENAI_DEPLOYMENT;
  delete process.env.OPENAI_REASONING_EFFORT;
  const { openai } = await import("../src/services/openai");
  assert.equal((await openai.chat({ user: "你好" }))?.content, "你好");
  assert.equal(await openai.chatStream({ user: "你好" }), "你好");
  process.env.OPENAI_REASONING_EFFORT = "medium";
  await openai.chat({ user: "你好" });
  await openai.chat({ user: "你好", model: "gpt-4o-mini" });
  assert.equal(requests[0].path, "/v1/chat/completions");
  assert.equal(requests[0].model, "gpt-6.3-astra");
  assert.deepEqual(requests.map(r => r.reasoning_effort), ["low", "low", "medium", undefined]);
});
