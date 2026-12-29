import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = resolve(root, "node_modules/onnxruntime-web/dist");
const dstDir = resolve(root, "public/ort");

if (existsSync(srcDir)) {
  mkdirSync(dstDir, { recursive: true });
  const wasmSrc = resolve(srcDir, "ort-wasm-simd-threaded.asyncify.wasm");
  const mjsSrc = resolve(srcDir, "ort-wasm-simd-threaded.asyncify.mjs");
  if (existsSync(wasmSrc)) {
    copyFileSync(wasmSrc, resolve(dstDir, "ort-wasm-simd-threaded.asyncify.wasm"));
  }
  if (existsSync(mjsSrc)) {
    // Save with .js extension so static CDNs (e.g. EdgeOne Pages, S3) always serve
    // text/javascript instead of application/octet-stream for dynamic ES import().
    copyFileSync(mjsSrc, resolve(dstDir, "ort-wasm-simd-threaded.asyncify.js"));
    copyFileSync(mjsSrc, resolve(dstDir, "ort-wasm-simd-threaded.asyncify.mjs"));
  }
}
