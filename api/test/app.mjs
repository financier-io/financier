import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { createApp, prepareHtmlTemplate } from "../app.js";

const FIXTURE_INDEX_HTML = `<!doctype html>
<html>
  <head>
    <!-- <script src="/commented.js"></script> -->
    <link rel="icon" href="/icons/favicon.ico" />
    <link data-rel="stylesheet" rel="manifest" href="/manifest.webmanifest">
    <link rel="modulepreload" crossorigin href="/assets/runtime.js">
    <link rel="stylesheet" crossorigin href="/assets/index.css">
    <style>body { margin: 0; }</style>
    <script type="module" crossorigin data-nonce="keep" src="/assets/index.js"></script>
    <script id="vite-plugin-pwa:register-sw" src="/registerSW.js"></script>
    <style>@font-face{font-family:Lato;src:url(/assets/lato.woff2)}</style>
  </head>
  <body><div ui-view></div></body>
</html>`;

async function startServer(dirs) {
  const app = createApp(dirs);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const { port } = server.address();
  return {
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      ),
  };
}

function rawGet(port, rawPath) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: rawPath, method: "GET" },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: new Headers(res.headers),
            body,
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

describe("prepareHtmlTemplate", () => {
  it("adds nonce placeholder to scripts, styles, stylesheet links, and modulepreload links only", () => {
    const template = prepareHtmlTemplate(FIXTURE_INDEX_HTML);

    assert.match(template, /<!-- <script src="\/commented\.js"><\/script> -->/);
    assert.match(template, /<style nonce="__FINANCIER_CSP_NONCE__">body \{/);
    assert.match(template, /<style nonce="__FINANCIER_CSP_NONCE__">@font-face/);
    assert.match(
      template,
      /<script type="module" crossorigin data-nonce="keep" src="\/assets\/index\.js" nonce="__FINANCIER_CSP_NONCE__"><\/script>/,
    );
    assert.match(
      template,
      /<script id="vite-plugin-pwa:register-sw" src="\/registerSW\.js" nonce="__FINANCIER_CSP_NONCE__"><\/script>/,
    );
    assert.match(
      template,
      /<link rel="stylesheet" crossorigin href="\/assets\/index\.css" nonce="__FINANCIER_CSP_NONCE__">/,
    );
    assert.match(
      template,
      /<link rel="modulepreload" crossorigin href="\/assets\/runtime\.js" nonce="__FINANCIER_CSP_NONCE__">/,
    );
    assert.match(template, /<link rel="icon" href="\/icons\/favicon\.ico" \/>/);
    assert.match(
      template,
      /<link data-rel="stylesheet" rel="manifest" href="\/manifest\.webmanifest">/,
    );
  });
});

describe("financier-api HTTP server", () => {
  let tmpDir;
  let server;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "financier-api-test-"));
    const distDir = path.join(tmpDir, "dist");
    const docsDir = path.join(tmpDir, "docs");
    fs.mkdirSync(path.join(distDir, "assets"), { recursive: true });
    fs.mkdirSync(docsDir, { recursive: true });

    fs.writeFileSync(path.join(distDir, "index.html"), FIXTURE_INDEX_HTML);
    fs.writeFileSync(
      path.join(distDir, "assets", "index.js"),
      "console.log('ok');",
    );
    fs.writeFileSync(path.join(docsDir, "index.html"), "<h1>Docs</h1>");

    server = await startServer({ distDir, docsDir });
  });

  after(async () => {
    if (server) await server.close();
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function assertValidCspHtmlResponse(res, body) {
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-powered-by"), null);
    assert.match(res.headers.get("cache-control") || "", /no-store/);

    const csp = res.headers.get("content-security-policy");
    assert.ok(csp, "expected Content-Security-Policy header");
    assert.match(csp, /worker-src 'self'/);
    assert.match(csp, /script-src 'strict-dynamic' 'nonce-([^']+)'/);
    assert.doesNotMatch(csp, /style-src[^;]*https?:/);
    assert.doesNotMatch(csp, /report-uri/);

    const nonceMatch = csp.match(/script-src 'strict-dynamic' 'nonce-([^']+)'/);
    assert.ok(nonceMatch);
    const nonce = nonceMatch[1];
    const escapedNonce = nonce.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    assert.match(csp, new RegExp(`style-src 'nonce-${escapedNonce}' 'self'`));
    assert.ok(!body.includes("__FINANCIER_CSP_NONCE__"));

    const expectedNoncedTags = 6;
    const nonceMatches = body.matchAll(
      new RegExp(`\\snonce="${escapedNonce}"`, "g"),
    );
    assert.equal([...nonceMatches].length, expectedNoncedTags);

    return nonce;
  }

  it("serves / with CSP, worker-src, no-cache, and matching per-request nonces", async () => {
    const res1 = await fetch(`${server.baseUrl}/`);
    const body1 = await res1.text();
    const nonce1 = assertValidCspHtmlResponse(res1, body1);

    const res2 = await fetch(`${server.baseUrl}/`);
    const body2 = await res2.text();
    const nonce2 = assertValidCspHtmlResponse(res2, body2);

    assert.notEqual(nonce1, nonce2);
  });

  it("does not allow /index.html or encoded/normalized variants to bypass CSP or no-cache", async () => {
    for (const reqPath of [
      "/index.html",
      "/index.html?__WB_REVISION__=abc123",
      "/INDEX.HTML",
      "/%69ndex.html",
      "//index.html",
      "/./index.html",
      "/assets/../index.html",
      "/%2e/index.html",
    ]) {
      const res = await rawGet(server.port, reqPath);
      assertValidCspHtmlResponse(res, res.body);
    }
  });

  it("returns 400 for malformed percent-encoding", async () => {
    const res = await rawGet(server.port, "/%E0%A4%A");
    assert.equal(res.status, 400);
  });

  it("serves SPA client routes with CSP and nonces", async () => {
    const res = await fetch(`${server.baseUrl}/signup`);
    const body = await res.text();
    assertValidCspHtmlResponse(res, body);
  });

  it("serves static assets and /docs without breaking them", async () => {
    const assetRes = await fetch(`${server.baseUrl}/assets/index.js`);
    assert.equal(assetRes.status, 200);
    assert.equal(assetRes.headers.get("x-powered-by"), null);
    assert.equal(await assetRes.text(), "console.log('ok');");

    const docsRes = await fetch(`${server.baseUrl}/docs/`);
    assert.equal(docsRes.status, 200);
    assert.equal(await docsRes.text(), "<h1>Docs</h1>");
  });

  it("returns 404 for non-GET requests to unknown routes", async () => {
    const res = await fetch(`${server.baseUrl}/report-violation`, {
      method: "POST",
      body: "{}",
    });
    assert.equal(res.status, 404);
  });
});

const builtDistDir = path.join(import.meta.dirname, "../../dist");
if (fs.existsSync(path.join(builtDistDir, "index.html"))) {
  describe("built dist/index.html smoke test", () => {
    let server;

    before(async () => {
      server = await startServer({
        distDir: builtDistDir,
        docsDir: path.join(import.meta.dirname, "../../docs"),
      });
    });

    after(async () => {
      if (server) await server.close();
    });

    it("injects matching nonces into every script, style, stylesheet, and modulepreload link in built dist/index.html", async () => {
      const res = await fetch(`${server.baseUrl}/index.html`);
      const body = await res.text();
      assert.equal(res.status, 200);

      const csp = res.headers.get("content-security-policy");
      assert.ok(csp);
      const nonce = csp.match(
        /script-src 'strict-dynamic' 'nonce-([^']+)'/,
      )?.[1];
      assert.ok(nonce);

      const scripts = [...body.matchAll(/<script\b[^>]*>/gi)];
      const styles = [...body.matchAll(/<style\b[^>]*>/gi)];
      const stylesheets = [
        ...body.matchAll(/<link\b[^>]*\srel=["']?stylesheet["']?[^>]*>/gi),
      ];
      const modulepreloads = [
        ...body.matchAll(/<link\b[^>]*\srel=["']?modulepreload["']?[^>]*>/gi),
      ];

      assert.ok(
        scripts.length >= 2,
        "expected app bundle and registerSW script tags",
      );
      assert.ok(
        styles.length >= 2,
        "expected inline loader and webfont style tags",
      );
      assert.ok(
        stylesheets.length >= 1,
        "expected bundled CSS stylesheet link",
      );

      for (const [tag] of [
        ...scripts,
        ...styles,
        ...stylesheets,
        ...modulepreloads,
      ]) {
        assert.ok(
          tag.includes(` nonce="${nonce}"`),
          `expected nonce on tag: ${tag}`,
        );
      }
    });
  });
}
