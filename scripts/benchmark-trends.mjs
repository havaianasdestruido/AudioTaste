// CPU-only pagination benchmark; no network, JSON parsing, rendering or storage.
// Run: node --expose-gc scripts/benchmark-trends.mjs
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

const source = readFileSync(new URL("../script.js", import.meta.url), "utf8");
const start = source.indexOf("async function fetchScrobblesInRangeRaw(");
const end = source.indexOf("\nasync function fetchAlbumsByIds(", start);
if (start < 0 || end <= start) throw new Error("Cannot locate pagination function");
const current = source.slice(start, end);
const previous = current
  .replace("const all = [];", "let all = [];")
  .replace("for (const row of part) all.push(row);", "all = all.concat(part);");
if (previous === current || !previous.includes("all = all.concat(part);")) {
  throw new Error("Cannot reconstruct previous implementation");
}

for (const [n, repetitions] of [[2424, 300], [100000, 15], [500000, 3]]) {
  const pages = [];
  for (let i = 0; i < n; i += 1000) {
    pages.push(Array.from({ length: Math.min(1000, n - i) }, (_, j) => ({ album_id: (i + j) % 84 })));
  }
  if (n % 1000 === 0) pages.push([]);
  let page = 0;
  const fetch = async () => ({ ok: true, json: async () => pages[page++] });
  const API = { base: "", headers: {} };
  const make = (code) => new Function("fetch", "API", "return (" + code + ")")(fetch, API);
  const implementations = [make(previous), make(current)];
  async function batch(fn, count) {
    const start = performance.now();
    for (let i = 0; i < count; i++) {
      page = 0;
      const rows = await fn("2020-01-01", "2020-12-31");
      if (rows.length !== n) throw new Error("Incorrect row count");
    }
    return (performance.now() - start) / count;
  }
  for (const fn of implementations) await batch(fn, Math.min(repetitions, 10));
  const samples = [[], []];
  for (let round = 0; round < 7; round++) {
    for (const i of round % 2 ? [1, 0] : [0, 1]) {
      if (global.gc) global.gc();
      samples[i].push(await batch(implementations[i], repetitions));
    }
  }
  const median = (values) => values.sort((a, b) => a - b)[3];
  console.log(`n=${n} pages=${pages.length} repetitions=${repetitions} median ms/call: concat=${median(samples[0]).toFixed(3)} push=${median(samples[1]).toFixed(3)}`);
}
