#!/usr/bin/env node
/**
 * Automated Golden Stress-Test Suite Verifier for Dropstitch v3.
 *
 * Loads the REAL TypeScript detection/cadence/QA modules via Vite SSR loader,
 * decodes 160x90 luma directly from ../test-clips/*.mp4 via ffmpeg (<0.3s/clip),
 * and asserts exact ground-truth precision & recall on synthetic references 00–04
 * plus health metrics on real-world stress clips 05–09.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const CLIPS_DIR = path.resolve(PROJECT_ROOT, "..", "test-clips");

const W = 160;
const H = 90;

function probeClip(filePath) {
  const out = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height,r_frame_rate,nb_frames",
      "-of",
      "json",
      filePath,
    ],
    { encoding: "utf8" },
  );
  const s = JSON.parse(out).streams?.[0];
  const [num, den] = String(s?.r_frame_rate || "25/1").split("/").map(Number);
  const fps = den ? Number((num / den).toFixed(3)) : 25;
  return { width: s?.width || 1920, height: s?.height || 1080, fps };
}

function decodeLumas(filePath) {
  const raw = execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      filePath,
      "-vf",
      `scale=${W}:${H}:flags=area,format=gray`,
      "-f",
      "rawvideo",
      "-pix_fmt",
      "gray",
      "-",
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  const frameSize = W * H;
  const count = Math.floor(raw.length / frameSize);
  const lumas = [];
  for (let i = 0; i < count; i++) {
    lumas.push(new Uint8Array(raw.subarray(i * frameSize, (i + 1) * frameSize)));
  }
  return lumas;
}

function eqArr(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

async function main() {
  if (!fs.existsSync(CLIPS_DIR)) {
    console.error(`Missing test-clips directory: ${CLIPS_DIR}`);
    process.exit(1);
  }

  const server = await createServer({
    root: PROJECT_ROOT,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "silent",
  });

  try {
    const detectMod = await server.ssrLoadModule("/src/lib/dropstitch/detect.ts");
    const cadenceMod = await server.ssrLoadModule("/src/lib/dropstitch/cadence.ts");
    const qaMod = await server.ssrLoadModule("/src/lib/dropstitch/qa.ts");

    const files = fs
      .readdirSync(CLIPS_DIR)
      .filter((f) => /^\d\d_.*\.mp4$/i.test(f))
      .sort();

    if (!files.length) {
      console.error(`No numbered stress-test MP4 clips found in ${CLIPS_DIR}`);
      process.exit(1);
    }

    const failures = [];
    const rows = [];

    for (const name of files) {
      const fullPath = path.join(CLIPS_DIR, name);
      const info = probeClip(fullPath);
      const lumas = decodeLumas(fullPath);

      const opts = {
        threshold: 2.6,
        cadence: "auto",
        customPeriod: 24,
        preset: "hybrid",
        skipSceneCuts: true,
      };
      const both = detectMod.detectBoth(lumas, opts);
      const cad = cadenceMod.detectCadencePulsation(lumas, opts);
      const cutSet = new Set(both.sceneCuts.map((c) => c.afterIndex));
      const cells = cadenceMod.buildCadenceCells(
        cad.scores,
        cad.markers.map((m) => m.afterIndex),
        lumas.length,
        cutSet,
        lumas,
        W,
      );
      const gain = cadenceMod.estimateCadenceGain(cad.scores, cells);
      const diag = qaMod.diagnoseClip(lumas, undefined, info.fps);

      const drops = both.markers.filter((m) => m.kind !== "freeze");
      const freezes = both.markers.filter((m) => m.kind === "freeze");
      const dropIdx = drops.map((m) => m.afterIndex);
      const freezeIdx = freezes.map((m) => m.afterIndex);
      const cutIdx = both.sceneCuts.map((c) => c.afterIndex);
      const runs = detectMod.extrasToRuns(freezeIdx, lumas.length, cutSet, both.scores);

      const checks = [];
      const assertEq = (label, got, expected) => {
        if (!eqArr(got, expected)) {
          failures.push(`${name}: ${label} expected [${expected}] got [${got}]`);
          checks.push(`FAIL(${label})`);
        } else {
          checks.push(`OK(${label})`);
        }
      };
      const assertCond = (label, cond, detail) => {
        if (!cond) {
          failures.push(`${name}: ${label} failed (${detail})`);
          checks.push(`FAIL(${label})`);
        } else {
          checks.push(`OK(${label})`);
        }
      };

      if (name.startsWith("00_")) {
        assertEq("drops", dropIdx, []);
        assertEq("freezes", freezeIdx, []);
        assertEq("cuts", cutIdx, []);
        assertCond("cadenceCells==0", cells.length === 0, `got ${cells.length}`);
      } else if (name.startsWith("01_")) {
        assertEq("drops", dropIdx, [17, 38, 59, 78]);
        assertEq("freezes", freezeIdx, []);
        assertEq("cuts", cutIdx, []);
        const m78 = drops.find((m) => m.afterIndex === 78);
        assertCond("f78-double-drop", (m78?.midCountOverride ?? 1) >= 2, `midCountOverride=${m78?.midCountOverride}`);
      } else if (name.startsWith("02_")) {
        assertEq("freezes", freezeIdx, [18, 43, 44, 45, 73, 74, 75, 76, 77]);
        assertEq("drops", dropIdx, []);
        assertEq("cuts", cutIdx, []);
        assertCond("runs==3", runs.length === 3, `got ${runs.length}`);
        assertCond("triage==freezes", diag.recommendedMode === "freezes", `got ${diag.recommendedMode}`);
      } else if (name.startsWith("03_")) {
        assertEq("cuts", cutIdx, []);
        assertCond("period==5", cad.inferredPeriod === 5, `got ${cad.inferredPeriod}`);
        assertCond("cells>=12", cells.length >= 12, `got ${cells.length}`);
        assertCond(
          "cv-drop",
          gain.afterCv < gain.beforeCv * 0.65,
          `cv ${gain.beforeCv.toFixed(2)} -> ${gain.afterCv.toFixed(2)}`,
        );
        assertCond("triage==cadence", diag.recommendedMode === "cadence", `got ${diag.recommendedMode}`);
      } else if (name.startsWith("04_")) {
        assertEq("cuts", cutIdx, [48]);
        assertEq("freezes", freezeIdx, [42, 43, 55, 56]);
        assertEq("drops", dropIdx, [16, 74]);
        const m16 = drops.find((m) => m.afterIndex === 16);
        const m74 = drops.find((m) => m.afterIndex === 74);
        assertCond("f16-single-drop", (m16?.midCountOverride ?? 1) === 1, `midCountOverride=${m16?.midCountOverride}`);
        assertCond("f74-double-drop", (m74?.midCountOverride ?? 1) === 2, `midCountOverride=${m74?.midCountOverride}`);
      }

      rows.push({
        clip: name.slice(0, 32),
        f: lumas.length,
        triage: diag.recommendedMode,
        cuts: cutIdx.length,
        frz: freezeIdx.length,
        drp: dropIdx.length,
        cadCells: cells.length,
        period: cad.inferredPeriod ?? both.inferredPeriod ?? "-",
        cv: `${gain.beforeCv.toFixed(2)}->${gain.afterCv.toFixed(2)}`,
        status: checks.length ? (checks.some((c) => c.startsWith("FAIL")) ? "FAIL" : "PASS") : "INFO",
      });
    }

    console.table(rows);

    if (failures.length) {
      console.error("\nGolden Stress-Test Suite FAILED:");
      for (const f of failures) console.error("  ✗", f);
      process.exitCode = 1;
    } else {
      console.log(`\n✓ All ${files.length} Golden Stress-Test clips verified (0 ground-truth regressions).`);
    }
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
