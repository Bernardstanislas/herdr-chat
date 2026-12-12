// A link clicked in markdown the chat draws (an answer, a dialog, a question): what it points at.
// Links come from agent output, so only two kinds open: a web page (http/https, the app's own
// opener) and a local file (the editor, as a tool card's path: main.js openFile). Every other
// scheme, and a network path (Windows would sign in to that server), is refused.

// → { kind: "web", url } | { kind: "file", path, line } | { kind: "refused", url }
export function linkTarget(url) {
  const raw = String(url ?? "").trim();
  const refused = { kind: "refused", url: raw };
  if (/^https?:\/\/[^/]/i.test(raw)) return { kind: "web", url: raw };
  let path;
  if (/^file:/i.test(raw)) {
    // file:///p and file://localhost/p are local; file://server/p is a network path.
    const m = /^file:(?:\/\/(?:localhost)?)?(\/.*)$/i.exec(raw);
    if (!m) return refused;
    path = decode(m[1]);
    if (/^\/[A-Za-z]:[\\/]/.test(path)) path = path.slice(1); // /C:/… → C:/…
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[A-Za-z]:[\\/]/.test(raw)) {
    return refused; // another scheme (mailto:, javascript:, vscode:…); C:\ is a drive, not a scheme
  } else {
    path = raw; // a path, absolute or relative to the chat's folder
  }
  if (!path || path.startsWith("#") || /^[\\/]{2}/.test(path)) return refused;
  // A line: #L12, #L12-L20 (GitHub style), or :12, :12:3 (compiler style).
  let line = null;
  const at = /(?:#L(\d+)(?:-L?\d+)?|:(\d+)(?::\d+)?)$/i.exec(path);
  if (at) {
    line = Number(at[1] ?? at[2]);
    path = path.slice(0, at.index);
  }
  return path ? { kind: "file", path, line } : refused;
}

function decode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
