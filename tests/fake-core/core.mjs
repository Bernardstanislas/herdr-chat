// fake-core: a stand-in for herdr-core's socket (JSON-RPC, one JSON line per request) and the Herdr app's
// (`{"do", "args"}` lines). It logs every request as a JSON line ({via: "core"|"app", ...}) and answers like them.
//   node tests/fake-core/core.mjs --core <path> --app <path> --log <file>
import { createServer } from "node:net";
import { appendFileSync, rmSync } from "node:fs";

const arg = (f) => process.argv[process.argv.indexOf(f) + 1];
const log = arg("--log");
let n = 0;
const terminals = [];

function core(req) {
  switch (req.method) {
    case "hello":
      return { framed: true, features: ["framed"] };
    case "terminal.run":
      return { address: `t${++n}`, state: "live", argv: req.params.argv, labels: req.params.labels, output: "" };
    case "terminal.list":
      return { terminals: terminals.filter((t) => Object.entries(req.params?.labels ?? {}).every(([k, v]) => t.labels[k] === v)) };
    default:
      return {};
  }
}

function appDo(req) {
  const a = req.args ?? {};
  // A chat tab: its host starts and labels its terminal (what the chat mod does), seen by terminal.list.
  const props = a.props ?? null;
  if (props?.chat) terminals.push({ address: `t${++n}`, state: "live", labels: { "herdr-chat.chat": props.chat } });
  switch (req.do) {
    case "space.new":
      return { space: "sp1", tab: "tb-shell", terminal: `t${++n}` };
    case "tab.new":
    case "pane.split":
      return { space: a.space ?? "sp0", tab: `tb${++n}`, ...(props ? {} : { terminal: `t${++n}` }) };
    case "tab.close":
      return { ok: true };
    default:
      return { echo: req };
  }
}

function serve(socket, app) {
  rmSync(socket, { force: true });
  return new Promise((resolve) => createServer((c) => {
    let buf = Buffer.alloc(0);
    let framed = false;
    const bytes = (b) => {
      appendFileSync(log, JSON.stringify({ via: "core", bytes: b.toString("base64") }) + "\n");
      c.write(b); // the framed stream: echoed back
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
    c.on("error", () => {});
  }).listen(socket, resolve));
}

await Promise.all([serve(arg("--core"), false), serve(arg("--app"), true)]);
process.stdout.write("ready\n");
