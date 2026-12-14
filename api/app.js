import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import express from "express";
import { contentSecurityPolicy } from "helmet";
import noCache from "nocache";

const NONCE_PLACEHOLDER = "__FINANCIER_CSP_NONCE__";

export function prepareHtmlTemplate(html) {
  if (html.includes(NONCE_PLACEHOLDER)) {
    throw new Error("HTML template unexpectedly contains nonce placeholder");
  }

  const addNonceAttr = (tag) => {
    if (/\bnonce\s*=/i.test(tag)) {
      return tag.replace(
        /\bnonce\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i,
        `nonce="${NONCE_PLACEHOLDER}"`,
      );
    }

    return tag.replace(
      /\s*\/?>$/,
      (end) => ` nonce="${NONCE_PLACEHOLDER}"${end}`,
    );
  };

  return html
    .replace(/<(?:script|style)(?=[\s>])[^>]*>/gi, addNonceAttr)
    .replace(/<link(?=[\s>])[^>]*>/gi, (tag) =>
      /\brel\s*=\s*(?:"stylesheet"|'stylesheet'|stylesheet(?=[\s/>]))/i.test(
        tag,
      )
        ? addNonceAttr(tag)
        : tag,
    );
}

export function createApp({
  distDir = path.join(import.meta.dirname, "../dist"),
  docsDir = path.join(import.meta.dirname, "../docs"),
} = {}) {
  const app = express();

  app.disable("x-powered-by");

  app.use("/docs", express.static(docsDir));

  const statics = express.static(distDir, { index: false });

  // Always serve index.html through the no-cache + CSP nonce handler below
  app.use((req, res, next) => {
    const normalizedPath = req.path.toLowerCase();
    if (normalizedPath === "/" || normalizedPath === "/index.html") {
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
        frameSrc: ["https://js.stripe.com"],
      },
      reportOnly: false,
    }),
  );

  const html = fs.readFileSync(path.join(distDir, "index.html"), "utf-8");
  const htmlTemplate = prepareHtmlTemplate(html);

  app.get("/{*splat}", (req, res) => {
    res
      .type("html")
      .send(htmlTemplate.replaceAll(NONCE_PLACEHOLDER, res.locals.nonce));
  });

  return app;
}
