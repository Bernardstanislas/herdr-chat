# fake-core

A stand-in for herdr-core's socket and the Herdr app's, for the chat's proxies (`host/proxy/`). Node, no
dependencies.

```sh
node tests/fake-core/core.mjs --core <path> --app <path> --log <file>
```

It prints `ready` once both listen, and appends every request it gets to `--log`, one JSON line each, with
`via: "core"` or `via: "app"`.

- **Core**: `terminal.run` answers `{address, state: "live", argv, labels, output: ""}`; `terminal.list` lists the
  chat hosts the fake app started, filtered by `params.labels`; `hello` with `framed: true` switches the
  connection to bytes, which it echoes back (and logs as `{"bytes": <base64>}`).
- **App**: `space.new` answers `{space: "sp1", tab: "tb-shell", terminal}`; `tab.new` and `pane.split`
  answer `{space, tab}`, plus a `terminal` when they open no mod. A `tab.new` or `pane.split` with chat props
  (`props.chat`) also adds a live terminal labelled `herdr-chat.chat=<chat>`, as the chat mod's host would.
  `tab.close` answers `{ok: true}`; anything else is echoed.


`rpc.mjs` is the client side, for a fake agent's `exec` step (tests/fake-pi): one `terminal.run` on `$HC_SOCKET`
(`node rpc.mjs core '<params>'`), one app command on `$HERDR_APP_HOME/herdr-app.sock` (`node rpc.mjs app
'<{"do","args"}>'`), or a framed stream (`node rpc.mjs framed`: prints `echoed` when 256 bytes after the hello come
back unchanged). It prints the response line.
