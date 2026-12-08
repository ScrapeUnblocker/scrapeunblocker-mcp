// screenshot end to end: the built server (dist/index.js) runs over stdio, as an
// MCP client starts it, against a local stand-in for the ScrapeUnblocker API.

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(3000, 9)]);
const STEP_FAILED = {
  error: "step_failed", step_index: 0, action: "click", reason: "Timeout 2000ms exceeded.",
  selector: "#nope", html: "<html>" + "x".repeat(5000) + "</html>",
};

let requests = [];
let api;
let client;

function image(res, status, type, bytes, width, height, extra = {}) {
  res.writeHead(status, {
    "content-type": type,
    "x-screenshot-width": String(width),
    "x-screenshot-height": String(height),
    ...extra,
  });
  res.end(bytes);
}

function answer(req, res) {
  const url = new URL(req.url, "http://localhost");
  const query = Object.fromEntries(url.searchParams);
  requests.push({ path: url.pathname, query, agent: req.headers["user-agent"], key: req.headers["x-scrapeunblocker-key"] });
  const png = query.screenshot_format === "png";
  if (query.url === "https://shop.example/fail") {
    res.writeHead(422, { "content-type": "application/json" });
    res.end(JSON.stringify(STEP_FAILED));
  } else if (query.url === "https://shop.example/refused") {
    res.writeHead(422, { "content-type": "application/json" });
    res.end(JSON.stringify({ detail: "screenshot_format must be png or jpeg, not 'webp'." }));
  } else if (query.url === "https://shop.example/broken") {
    res.writeHead(502, { "content-type": "text/plain" });
    res.end("The screenshot could not be taken.");
  } else if (query.url === "https://shop.example/gone") {
    image(res, 404, "image/jpeg", JPEG, 1280, 720, { "x-origin-status": "404" });
  } else if (query.url === "https://shop.example/long") {
    image(res, 200, png ? "image/png" : "image/jpeg", png ? PNG : JPEG, 1263, 16000, {
      "x-screenshot-clipped": "true",
    });
  } else if (query.screenshot_full_page === "true") {
    image(res, 200, png ? "image/png" : "image/jpeg", png ? PNG : JPEG, 1263, 2569);
  } else {
    image(res, 200, png ? "image/png" : "image/jpeg", png ? PNG : JPEG, 1280, 720);
  }
}

async function call(args) {
  const result = await client.callTool({ name: "screenshot", arguments: args });
  const texts = result.content.filter((c) => c.type === "text").map((c) => c.text);
  const images = result.content.filter((c) => c.type === "image");
  return { text: texts.join("\n"), images, isError: Boolean(result.isError) };
}

before(async () => {
  api = createServer(answer);
  await new Promise((resolve) => api.listen(0, "127.0.0.1", resolve));
  client = new Client({ name: "screenshot-test", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("../dist/index.js", import.meta.url))],
      env: {
        ...process.env,
        SCRAPEUNBLOCKER_KEY: "test-key",
        SCRAPEUNBLOCKER_BASE_URL: `http://127.0.0.1:${api.address().port}`,
      },
    }),
  );
});

after(async () => {
  await client?.close();
  await new Promise((resolve) => api.close(resolve));
});

beforeEach(() => {
  requests = [];
});

test("screenshot is listed with its inputs and is not read-only", async () => {
  const { tools } = await client.listTools();
  const tool = tools.find((t) => t.name === "screenshot");
  assert.ok(tool);
  assert.deepEqual(Object.keys(tool.inputSchema.properties).sort(), [
    "format", "full_page", "proxy_country", "steps", "url",
  ]);
  assert.deepEqual(tool.inputSchema.required, ["url"]);
  assert.deepEqual(tool.inputSchema.properties.format.enum, ["jpeg", "png"]);
  assert.equal(tool.annotations.readOnlyHint, false);
  assert.equal(tool.annotations.destructiveHint, true);
  assert.ok(!/bypass|captcha|cloudflare|datadome/i.test(tool.description));
});

test("screenshot takes the visible window as JPEG by default and returns the image", async () => {
  const result = await call({ url: "https://shop.example/item" });
  assert.equal(requests.length, 1);
  const sent = requests[0];
  assert.equal(sent.path, "/getPageSource");
  assert.equal(sent.key, "test-key");
  assert.equal(sent.agent, `scrapeunblocker-mcp/${VERSION} mcp-host/screenshot-test`);
  assert.equal(sent.query.screenshot, "true");
  assert.equal(sent.query.screenshot_full_page, "false");
  assert.equal(sent.query.screenshot_format, "jpeg");
  assert.equal(sent.query.steps, undefined);
  assert.equal(result.isError, false);
  assert.equal(result.images.length, 1);
  assert.equal(result.images[0].mimeType, "image/jpeg");
  assert.deepEqual(Buffer.from(result.images[0].data, "base64"), JPEG);
  assert.match(result.text, /^Screenshot of https:\/\/shop\.example\/item: 1280 x 720 px, JPEG, 2 KB, the visible window\.$/);
});

test("screenshot sends full_page, format, steps and proxy_country", async () => {
  const steps = [{ action: "click", selector: "#accept" }];
  const result = await call({
    url: "https://shop.example/item",
    full_page: true,
    format: "png",
    steps,
    proxy_country: "DE",
  });
  const sent = requests[0].query;
  assert.equal(sent.screenshot_full_page, "true");
  assert.equal(sent.screenshot_format, "png");
  assert.equal(sent.proxy_country, "DE");
  assert.deepEqual(JSON.parse(sent.steps), steps);
  assert.equal(result.images[0].mimeType, "image/png");
  assert.deepEqual(Buffer.from(result.images[0].data, "base64"), PNG);
  assert.match(result.text, /1263 x 2569 px, PNG, 3 KB, the whole page\./);
  assert.ok(!/larger than some model clients/.test(result.text));
});

test("a cut, very long page still comes back, with a note on its size", async () => {
  const result = await call({ url: "https://shop.example/long", full_page: true, format: "png" });
  assert.equal(result.isError, false);
  assert.equal(result.images.length, 1);
  assert.match(result.text, /1263 x 16000 px, PNG, 3 KB, the whole page, cut at 16000 px \(the page is longer\)\./);
  assert.match(result.text, /larger than some model clients take in one image \(8000 px a side, 5\.0 MB encoded\)/);
  assert.match(result.text, /A screenshot without full_page or as JPEG is smaller\./);
});

test("the target's own 404 page comes back as an image, marked as such", async () => {
  const result = await call({ url: "https://shop.example/gone" });
  assert.equal(result.isError, false);
  assert.equal(result.images.length, 1);
  assert.match(result.text, /The target answered HTTP 404 \(Not Found\)/);
});

test("a failed step is reported without the page HTML", async () => {
  const result = await call({ url: "https://shop.example/fail", steps: [{ action: "click", selector: "#nope" }] });
  assert.equal(result.isError, true);
  assert.equal(result.images.length, 0);
  assert.equal(
    result.text,
    'Browser step failed at index 0 (click) on selector "#nope": Timeout 2000ms exceeded. No screenshot was taken.',
  );
});

test("a refused request and a failed screenshot are errors with the API's reason", async () => {
  const refused = await call({ url: "https://shop.example/refused" });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /refused the request \(HTTP 422\): screenshot_format must be png or jpeg/);
  const broken = await call({ url: "https://shop.example/broken" });
  assert.equal(broken.isError, true);
  assert.equal(broken.text, "ScrapeUnblocker returned HTTP 502: The screenshot could not be taken.");
});
