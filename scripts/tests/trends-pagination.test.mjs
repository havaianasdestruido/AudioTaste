import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../../script.js", import.meta.url), "utf8");
const start = source.indexOf("async function fetchScrobblesInRangeRaw(");
const end = source.indexOf("\nasync function fetchAlbumsByIds(", start);
assert.ok(start >= 0 && end > start);
const current = source.slice(start, end);
// The previous implementation is the reference for both output and requests.
const previous = current
  .replace("const all = [];", "let all = [];")
  .replace("for (const row of part) all.push(row);", "all = all.concat(part);");
assert.notEqual(previous, current);
assert.match(previous, /all = all\.concat\(part\)/);

async function run(implementation, responses) {
  const requests = [];
  const fetch = async (url, options) => {
    requests.push({ url, headers: { ...options.headers } });
    const response = responses[requests.length - 1];
    assert.ok(response, "unexpected extra request");
    return {
      ok: response.status === undefined || response.status < 400,
      status: response.status ?? 200,
      statusText: response.statusText ?? "OK",
      async json() {
        if (response.badJson) throw new Error("invalid JSON");
        return JSON.parse(JSON.stringify(response.body));
      }
    };
  };
  const load = runInNewContext("(" + implementation + ")", {
    fetch,
    API: { base: "https://example.invalid/rest/v1", headers: { apikey: "test" } },
    encodeURIComponent
  });
  try {
    const rows = await load("2020-01-01", "2020-12-31");
    return { rows: JSON.parse(JSON.stringify(rows)), requests };
  } catch (error) {
    return { error: { name: error.name, message: error.message }, requests };
  }
}

for (const count of [0, 1, 999, 1000, 1001, 2000, 2424, 2425, 5001]) {
  test(`matches previous pagination for ${count} rows`, async () => {
    const rows = Array.from({ length: count }, (_, i) => ({ album_id: i % 7 }));
    const responses = [];
    for (let i = 0; i < count; i += 1000) responses.push({ body: rows.slice(i, i + 1000) });
    if (count % 1000 === 0) responses.push({ body: [] });
    const expected = await run(previous, responses);
    const actual = await run(current, responses);
    assert.deepEqual(actual, expected);
    assert.deepEqual(actual.rows, rows);
    assert.equal(actual.requests.length, Math.floor(count / 1000) + 1);
    actual.requests.forEach((request, i) => {
      assert.equal(request.headers.Range, `${i * 1000}-${i * 1000 + 999}`);
      assert.match(request.url, /scrobbled_at=gte\.2020-01-01T00%3A00%3A00/);
      assert.match(request.url, /scrobbled_at=lte\.2020-12-31T23%3A59%3A59/);
    });
  });
}

for (const [name, responses, message] of [
  ["non-array response", [{ body: { album_id: 1 } }], "Unexpected response from server."],
  ["server error message", [{ status: 400, body: { message: "bad range" } }], "bad range"],
  ["server error details", [{ status: 400, body: { details: "bad details" } }], "bad details"],
  ["non-JSON server error", [{ status: 500, statusText: "Failure", badJson: true }], "500 Failure"],
  ["later page error", [{ body: Array.from({ length: 1000 }, () => ({ album_id: 1 })) }, { status: 503, statusText: "Unavailable", badJson: true }], "503 Unavailable"]
]) {
  test(`matches previous error handling: ${name}`, async () => {
    const expected = await run(previous, responses);
    const actual = await run(current, responses);
    assert.deepEqual(actual, expected);
    assert.equal(actual.error.message, message);
  });
}
