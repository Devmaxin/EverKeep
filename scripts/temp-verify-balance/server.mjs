import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT || 4173);

const ALLOWED_NODE_MODULES_PREFIXES = [
  "/node_modules/@zama-fhe/sdk/dist/esm/",
  "/node_modules/@fhevm/sdk/_esm/",
  "/node_modules/@fhevm/sdk/node_modules/@noble/",
  "/node_modules/ethers/dist/",
  "/node_modules/wasm-feature-detect/dist/esm/",
];

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".map": "application/json; charset=utf-8",
};

function sendError(res, status, message) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(message);
}

const server = http.createServer((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return sendError(res, 405, "Method Not Allowed — read-only verification server");
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url || "/", `http://${HOST}:${PORT}`).pathname);
  } catch {
    return sendError(res, 400, "Bad Request");
  }

  if (pathname.includes("\0") || pathname.includes("..")) {
    return sendError(res, 403, "Forbidden");
  }

  let filePath;
  if (pathname === "/" || pathname === "/index.html") {
    filePath = path.join(__dirname, "index.html");
  } else if (ALLOWED_NODE_MODULES_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    filePath = path.resolve(REPO_ROOT, "." + pathname);
    if (!filePath.startsWith(path.join(REPO_ROOT, "node_modules") + path.sep)) {
      return sendError(res, 403, "Forbidden");
    }
  } else {
    return sendError(res, 404, "Not Found");
  }

  fs.stat(filePath, (statErr, stats) => {
    if (statErr || !stats.isFile()) {
      return sendError(res, 404, "Not Found");
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    if (req.method === "HEAD") {
      return res.end();
    }
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(PORT, HOST, () => {
  console.log("Everkeep Stage 0.75 Phase B — Temporary Read-Only Balance Verifier");
  console.log(`Listening at: http://${HOST}:${PORT}`);
  console.log("Mode: READ-ONLY (no private keys, no transactions, Chain ID 97 only)");
  console.log("Press Ctrl+C to stop.");
});
