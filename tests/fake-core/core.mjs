// fake-core: a stand-in for herdr-core's socket (JSON-RPC, one JSON line per request) and the Herdr app's
// (`{"do", "args"}` lines). It logs every request as a JSON line ({via: "core"|"app", ...}) and answers like them.
//   node tests/fake-core/core.mjs --core <path> --app <path> --log <file>
import { createServer } from "node:net";
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const arg = (f) => process.argv[process.argv.indexOf(f) + 1];
const log = arg("--log");
let n = 0;
let runs = 0;
const finished = new Set();

// A chat host's run (`… serve --chat <id> … --state-dir <dir> …`): the host registers at once, as a real one does
// when it listens. One whose folder doesn't exist ends at once, as a real spawn there fails.
function startHost(address, params) {
  const argv = Array.isArray(params.argv) ? params.argv : [];
  const i = argv.indexOf("serve");
  if (i < 0) return;
  if (!existsSync(params.cwd)) return void finished.add(address);
  const flag = (f) => argv[argv.indexOf(f, i) + 1];
  mkdirSync(join(flag("--state-dir"), "chats"), { recursive: true });
  writeFileSync(join(flag("--state-dir"), "chats", `${flag("--chat")}.json`), JSON.stringify({ v: 1, chat: flag("--chat"), pid: process.pid, port: 1, token: "x" }));
}

function core(req) {
  switch (req.method) {
    case "hello":
      return { framed: true, features: ["framed"] };
    case "terminal.run": {
      const address = `t${++runs}`;
      startHost(address, req.params);
      return { address, state: "live", argv: req.params.argv, labels: req.params.labels, output: "" };
    }
    case "terminal.get":
      return { address: req.params.terminal, state: finished.has(req.params.terminal) ? "finished" : "live" };
    case "terminal.kill":
      finished.add(req.params.terminal);
      return { address: req.params.terminal, state: "finished" };
    default:
      return {};
  }
}

function appDo(req) {
  const a = req.args ?? {};
  const props = a.props ?? null;
  if (a.space === "sp-gone") return { error: "no such space: sp-gone" };
  switch (req.do) {
    case "space.new":
      // A space named "doomed" is one whose next tab.new fails.
      return { space: a.name === "doomed" ? "sp-gone" : "sp1", tab: "tb-shell", terminal: `shell${++n}` };
    case "tab.new":
    case "pane.split":
      return { space: a.space ?? "sp0", tab: `tb${++n}`, ...(props ? {} : { terminal: `shell${++n}` }) };
    case "tab.close":
      return { ok: true };
    default:
      return { echo: req };
  }
}

function serve(socket, app) {
  rmSync(socket, { force: true });
  // Half-open, as herdr-core: a client that closes its side after a last line with no newline still gets the reply.
  return new Promise((resolve) => createServer({ allowHalfOpen: true }, (c) => {
    let buf = Buffer.alloc(0);
    let framed = false;
    const bytes = (b) => {
      appendFileSync(log, JSON.stringify({ via: "core", bytes: b.toString("base64") }) + "\n");
      c.write(b);
    };
    c.on("data", (d) => {
      if (framed) return bytes(d);
      buf = Buffer.concat([buf, d]);
      for (let i; !framed && (i = buf.indexOf(0x0a)) >= 0; ) {
        const req = JSON.parse(buf.subarray(0, i).toString("utf8"));
        buf = buf.subarray(i + 1);
        appendFileSync(log, JSON.stringify({ via: app ? "app" : "core", ...req }) + "\n");
        if (app) c.write(JSON.stringify(appDo(req)) + "\n");
        else {
          c.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: core(req) }) + "\n");
          if (req.method === "hello" && req.params?.framed) framed = true;
        }
      }
      if (framed && buf.length) bytes(buf);
    });
    c.on("end", () => {
      if (!framed && buf.length) c.emit("data", Buffer.from("\n"));
      c.end();
    });
    c.on("error", () => {});
  }).listen(socket, resolve));
}

await Promise.all([serve(arg("--core"), false), serve(arg("--app"), true)]);
process.stdout.write("ready\n");
