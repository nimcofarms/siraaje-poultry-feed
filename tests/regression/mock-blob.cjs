// Local mock of the Vercel Blob HTTP API (put / delete) for tests: uploads never reach a real store.
// Usage: node tests/regression/mock-blob.cjs   (listens on 127.0.0.1:4599; accepts tokens "vercel_blob_rw_localtest_*")
const http = require("http");
const store = new Map();
const log = [];
http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks);
    const auth = (req.headers.authorization || "").startsWith("Bearer vercel_blob_rw_localtest_");
    log.push({ method: req.method, path: u.pathname, pathname: u.searchParams.get("pathname"), bytes: body.length, auth });
    console.log(JSON.stringify(log[log.length - 1]));
    if (u.pathname === "/__log") { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ log, keys: [...store.keys()] })); }
    if (!auth) { res.statusCode = 403; return res.end(JSON.stringify({ error: { code: "forbidden", message: "bad token" } })); }
    if (req.method === "PUT" && u.pathname === "/") {
      const p = u.searchParams.get("pathname");
      store.set(p, body);
      const url = `https://localtest.private.blob.vercel-storage.com/${p}`;
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ url, downloadUrl: url + "?download=1", pathname: p, contentType: req.headers["x-content-type"] || "application/octet-stream", contentDisposition: "inline", etag: '"mock"' }));
    }
    if (req.method === "POST" && u.pathname === "/delete") {
      for (const x of JSON.parse(body.toString() || "{}").urls || []) store.delete(String(x).split(".com/")[1]);
      res.setHeader("content-type", "application/json");
      return res.end("{}");
    }
    res.statusCode = 404; res.end("{}");
  });
}).listen(4599, "127.0.0.1", () => console.log("mock blob on 4599"));
