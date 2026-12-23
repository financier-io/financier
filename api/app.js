import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import express from "express";
import { contentSecurityPolicy } from "helmet";
import noCache from "nocache";

const NONCE_PLACEHOLDER = "__FINANCIER_CSP_NONCE__";
const NONCED_LINK_RELS = new Set(["stylesheet", "modulepreload"]);

export function prepareHtmlTemplate(html) {
  if (html.includes(NONCE_PLACEHOLDER)) {
    throw new Error("HTML template unexpectedly contains nonce placeholder");
  }

  const addNonceAttr = (tag) => {
    if (/\snonce\s*=/i.test(tag)) {
      return tag.replace(
        /(\s)nonce\s*=\s*(?:"[^"]*"|'[^']*'|[^\s/>]+)/i,
        `$1nonce="${NONCE_PLACEHOLDER}"`,
      );
    }

    return tag.replace(
      /\s*\/?>$/,
      (end) => ` nonce="${NONCE_PLACEHOLDER}"${end}`,
    );
  };

  // Match HTML comments verbatim so tags inside comments are untouched,
  // and match opening script/style/link tags handling quoted attributes safely.
  const tokenRe =
    /<!--[\s\S]*?-->|<(script|style|link)(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/gi;

  return html.replace(tokenRe, (match, tagName) => {
    if (!tagName) {
      return match;
    }

    const lower = tagName.toLowerCase();
    if (lower === "script" || lower === "style") {
      return addNonceAttr(match);
    }

    const relMatch = match.match(
      /\srel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s/>]+))/i,
    );
    if (!relMatch) {
      return match;
    }

    const relTokens = (relMatch[1] ?? relMatch[2] ?? relMatch[3] ?? "")
      .toLowerCase()
      .split(/\s+/);
    if (relTokens.some((token) => NONCED_LINK_RELS.has(token))) {
      return addNonceAttr(match);
    }

    return match;
  });
}

export function createApp({
  distDir = path.join(import.meta.dirname, "../dist"),
  docsDir = path.join(import.meta.dirname, "../docs"),
} = {}) {
  const app = express();

  app.disable("x-powered-by");

  app.use("/docs", express.static(docsDir));

  const indexHtmlPath = path.resolve(distDir, "index.html");
  const statics = express.static(distDir, { index: false });

  // Always serve index.html through the no-cache + CSP nonce handler below,
  // including percent-encoded or dot-segment variants (e.g. /%69ndex.html, /./index.html).
  app.use((req, res, next) => {
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(req.path);
    } catch {
      return res.status(400).end();
    }

    const normalizedPath = path.posix.normalize(decodedPath);
    if (
      normalizedPath === "/" ||
      normalizedPath.toLowerCase() === "/index.html"
    ) {
      return next();
    }

    const resolvedPath = path.resolve(distDir, "." + normalizedPath);
    if (resolvedPath.toLowerCase() === indexHtmlPath.toLowerCase()) {
      return next();
    }

    return statics(req, res, next);
  });

  // Even though index.html is static, we don't want to cache it
  // since the service worker does regardless of the header cache settings
  // (otherwise upgrades sometimes require an extra refresh)
  app.use(noCache());

  app.use((req, res, next) => {
    res.locals.nonce = crypto.randomBytes(16).toString("base64");
    next();
  });

  app.use(
    contentSecurityPolicy({
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'strict-dynamic'",
          (req, res) => `'nonce-${res.locals.nonce}'`,
        ],
        workerSrc: ["'self'"],
        styleSrc: [(req, res) => `'nonce-${res.locals.nonce}'`, "'self'"],
        fontSrc: ["'self'", "data:"],
        imgSrc: ["'self'", "https://www.gravatar.com"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        frameSrc: ["https://js.stripe.com"],
      },
      reportOnly: false,
    }),
  );

  const html = fs.readFileSync(indexHtmlPath, "utf-8");
  const htmlTemplate = prepareHtmlTemplate(html);

  app.get("/{*splat}", (req, res) => {
    res
      .type("html")
      .send(htmlTemplate.replaceAll(NONCE_PLACEHOLDER, res.locals.nonce));
  });

  return app;
}
