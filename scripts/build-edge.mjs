import { execSync } from "node:child_process";
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ortPkgPath = resolve(root, "node_modules/onnxruntime-web/package.json");
const ortPkg = JSON.parse(readFileSync(ortPkgPath, "utf8"));
const ortVersion = ortPkg.version;
const externalWasmUrl =
  process.env.VITE_ORT_WASM_URL ||
  `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ortVersion}/dist/ort-wasm-simd-threaded.asyncify.wasm`;

console.log(`[build:edge] onnxruntime-web@${ortVersion}`);
console.log(`[build:edge] VITE_ORT_WASM_URL=${externalWasmUrl}`);

execSync("npx vite build", {
  cwd: root,
  stdio: "inherit",
  env: {
    ...process.env,
    VITE_ORT_WASM_URL: externalWasmUrl,
  },
});

// Ensure same-origin .js copy of the tiny 53 KB ORT loader exists (CDNs serve .js as text/javascript,
// whereas .mjs may be served as application/octet-stream which breaks dynamic ES module import()).
const ortMjsSrc = resolve(root, "node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs");
const ortJsDst = resolve(root, "dist/ort/ort-wasm-simd-threaded.asyncify.js");
if (existsSync(ortMjsSrc)) {
  copyFileSync(ortMjsSrc, ortJsDst);
}
const staleDistMjs = resolve(root, "dist/ort/ort-wasm-simd-threaded.asyncify.mjs");
if (existsSync(staleDistMjs)) {
  rmSync(staleDistMjs);
}

// Remove only the 27.4 MiB .wasm binary from dist/ort/ while keeping the 53 KB .js same-origin.
const heavyWasm = resolve(root, "dist/ort/ort-wasm-simd-threaded.asyncify.wasm");
if (existsSync(heavyWasm)) {
  rmSync(heavyWasm);
  console.log("[build:edge] Removed dist/ort/ort-wasm-simd-threaded.asyncify.wasm (served via CDN)");
}

// Copy edgeone.json into dist/ so direct folder deploys (`edgeone makers deploy dist`) apply COOP/COEP headers.
const edgeCfg = resolve(root, "edgeone.json");
if (existsSync(edgeCfg)) {
  copyFileSync(edgeCfg, resolve(root, "dist/edgeone.json"));
}

// Verify every single output file fits under the 25 MB EdgeOne / Cloudflare Pages single-file limit.
const MAX_EDGE_BYTES = 25 * 1000 * 1000;
let totalBytes = 0;
let fileCount = 0;
let largest = { path: "", bytes: 0 };
const oversized = [];

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else {
      const sz = statSync(full).size;
      fileCount++;
      totalBytes += sz;
      const rel = relative(resolve(root, "dist"), full);
      if (sz > largest.bytes) largest = { path: rel, bytes: sz };
      if (sz > MAX_EDGE_BYTES) oversized.push({ path: rel, bytes: sz });
    }
  }
}

walk(resolve(root, "dist"));

console.log(
  `[build:edge] Verified dist/: ${fileCount} files, ${(totalBytes / 1e6).toFixed(2)} MB total, largest: ${largest.path} (${(largest.bytes / 1e6).toFixed(2)} MB)`,
);

if (oversized.length > 0) {
  console.error("[build:edge] ERROR: files exceed 25 MB edge limit:", oversized);
  process.exit(1);
}
