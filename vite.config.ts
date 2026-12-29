import { resolve } from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * Enable Cross-Origin Isolation so Chrome/Firefox unlock SharedArrayBuffer
 * for multi-threaded ONNX WASM fallback, while keeping credentialless mode
 * so Google Fonts and optional external CDN model URLs still load cleanly.
 */
function crossOriginIsolationHeaders(): Plugin {
  const applyHeaders = (
    res: { setHeader: (name: string, value: string) => void },
  ) => {
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Embedder-Policy", "credentialless");
  };
  return {
    name: "dropstitch-coi-headers",
    configureServer(server) {
      server.middlewares.use((_req, res, next) => {
        applyHeaders(res);
        next();
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((_req, res, next) => {
        applyHeaders(res);
        next();
      });
    },
  };
}

export default defineConfig({
  server: {
    host: "127.0.0.1",
    port: 8790,
    strictPort: false,
  },
  preview: {
    host: "127.0.0.1",
    port: 8790,
    strictPort: false,
  },
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "src"),
      // Use extern-WASM build so Vite does not duplicate the 28 MB .wasm file into dist/assets/
      // alongside public/ort/.
      "onnxruntime-web/webgpu": resolve(
        import.meta.dirname,
        "node_modules/onnxruntime-web/dist/ort.webgpu.min.mjs",
      ),
    },
  },
  worker: {
    format: "es",
  },
  optimizeDeps: {
    exclude: ["onnxruntime-web"],
  },
  assetsInclude: ["**/*.wasm"],
  plugins: [crossOriginIsolationHeaders(), tailwindcss(), viteReact()],
});
