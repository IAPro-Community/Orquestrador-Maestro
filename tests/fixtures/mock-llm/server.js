"use strict";
// Local OpenAI-compatible mock that records every request so host inference can be counted.
// Usage: node server.js <log.jsonl>  → prints {"port":N} on stdout once listening.
const http = require("node:http");
const fs = require("node:fs");

const log = process.argv[2];
const MODEL = "mock-1";

function record(entry) {
  if (log) fs.appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
}

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", chunk => { body += chunk; if (body.length > 8e6) req.destroy(); });
  req.on("end", () => {
    const url = req.url.split("?")[0];
    if (req.method === "GET" && url.endsWith("/models")) {
      record({ kind: "models", url });
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ object: "list", data: [{ id: MODEL, object: "model", owned_by: "mock" }] }));
    }
    if (req.method === "POST" && url.endsWith("/chat/completions")) {
      let parsed = {};
      try { parsed = JSON.parse(body); } catch {}
      // Body kept so tests can assert what context reached the host model.
      record({ kind: "inference", url, model: parsed.model, stream: parsed.stream === true, body });
      const text = "mock reply";
      if (parsed.stream) {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        const chunk = (delta, finish = null) => res.write("data: " + JSON.stringify({
          id: "mock", object: "chat.completion.chunk", created: 0, model: MODEL,
          choices: [{ index: 0, delta, finish_reason: finish }]
        }) + "\n\n");
        chunk({ role: "assistant", content: text });
        chunk({}, "stop");
        res.write("data: " + JSON.stringify({ id: "mock", object: "chat.completion.chunk", created: 0, model: MODEL,
          choices: [], usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 } }) + "\n\n");
        return res.end("data: [DONE]\n\n");
      }
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ id: "mock", object: "chat.completion", created: 0, model: MODEL,
        choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
        usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 } }));
    }
    record({ kind: "other", method: req.method, url });
    res.writeHead(404); res.end();
  });
});

server.listen(0, "127.0.0.1", () => {
  process.stdout.write(JSON.stringify({ port: server.address().port }) + "\n");
});
process.on("SIGTERM", () => server.close(() => process.exit(0)));
