// What `hc` and `herdr-app` send, from inside an agent's environment, for hosts without them:
//   node rpc.mjs core '<params of terminal.run>'   one JSON-RPC terminal.run on $HC_SOCKET; prints the response
//   node rpc.mjs app '<{"do", "args"}>'            one line on $HERDR_APP_HOME/herdr-app.sock; prints the reply
//   node rpc.mjs halfclose '<params>'             the same terminal.run with no trailing newline, then the write side
//                                                  closed (`echo … | hc connect`); prints the response
//   node rpc.mjs framed                            hello {framed: true} on $HC_SOCKET, then 256 binary bytes;
//                                                  prints "echoed" if they come back unchanged
import { createConnection } from "node:net";
import { join } from "node:path";

const [what, json] = process.argv.slice(2);
const path = what === "app" ? join(process.env.HERDR_APP_HOME, "herdr-app.sock") : process.env.HC_SOCKET;
const s = createConnection(path);
let buf = Buffer.alloc(0);
const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
s.on("connect", () => {
  if (what === "framed") s.write(JSON.stringify({ jsonrpc: "2.0", id: 0, method: "hello", params: { framed: true } }) + "\n");
  else if (what === "app") s.write(json + "\n");
  else if (what === "halfclose") s.end(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "terminal.run", params: JSON.parse(json) }));
  else s.write(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "terminal.run", params: JSON.parse(json) }) + "\n");
});
let sent = false;
s.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  const i = buf.indexOf(0x0a);
  if (i < 0) return;
  if (what !== "framed") {
    process.stdout.write(buf.subarray(0, i).toString("utf8") + "\n");
    return s.end();
  }
  // The hello's reply, then the bytes: what comes after the reply's line is the echo.
  if (!sent) {
    sent = true;
    s.write(bytes);
  }
  const echo = buf.subarray(i + 1);
  if (echo.length < bytes.length) return;
  process.stdout.write(echo.subarray(0, bytes.length).equals(bytes) ? "echoed\n" : `garbled ${echo.toString("hex")}\n`);
  s.end();
});
s.on("error", (e) => (process.stdout.write(`error ${e.message}\n`), process.exit(1)));
