// Post-build step: fill the CSP meta tag of every exported page with the
// sha256 of that page's inline scripts, and write an out/_headers file with
// the union of those hashes plus static security headers for hosts that read
// Netlify-style _headers files (Netlify, Cloudflare Pages).
// Run by `npm run build` after `next build`.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const TOKEN = "__INLINE_SCRIPT_HASHES__";

export const SECURITY_HEADERS = [
  ["X-Content-Type-Options", "nosniff"],
  ["X-Frame-Options", "DENY"],
  ["Referrer-Policy", "strict-origin-when-cross-origin"],
  ["Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()"],
  ["Strict-Transport-Security", "max-age=63072000; includeSubDomains"],
];

/** CSP hash sources for every inline (no src) <script> in an HTML document. */
export function inlineScriptHashes(html) {
  const hashes = new Set();
  const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    if (/\ssrc\s*=/i.test(m[1] ?? "")) continue;
    if (m[2] === "") continue;
    hashes.add(`'sha256-${createHash("sha256").update(m[2], "utf8").digest("base64")}'`);
  }
  return [...hashes];
}

/** The page with the token replaced by its script hashes. */
export function applyHashes(html) {
  return html.split(TOKEN).join(inlineScriptHashes(html).join(" "));
}

/** The CSP meta tag's policy template, or null when the page has no meta CSP. */
export function cspTemplate(html) {
  const metas = html.matchAll(/<meta[^>]*content="([^"]*)"[^>]*>/gi);
  for (const m of metas) {
    if (m[1] && m[1].includes(TOKEN)) return m[1];
  }
  const m = /<meta[^>]*http-equiv="Content-Security-Policy"[^>]*content="([^"]*)"/i.exec(html);
  return m ? (m[1] ?? null) : null;
}

/** A response-header policy from the meta template and a union of script hashes. */
export function headerCsp(template, hashes) {
  const policy = template.split(TOKEN).join(hashes.join(" "));
  return `${policy}; frame-ancestors 'none'`;
}

/** Contents of the exported `_headers` file. */
export function buildHeadersFile(policy) {
  const lines = ["/*", `  Content-Security-Policy: ${policy}`];
  for (const [name, value] of SECURITY_HEADERS) {
    lines.push(`  ${name}: ${value}`);
  }
  return `${lines.join("\n")}\n`;
}

function* htmlFiles(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* htmlFiles(p);
    else if (name.endsWith(".html")) yield p;
  }
}

function main() {
  const out = resolve(process.argv[2] ?? "out");
  const files = [...htmlFiles(out)];
  const hashes = new Set();
  let template = null;
  let pages = 0;
  for (const file of files) {
    const html = readFileSync(file, "utf8");
    const pageTemplate = cspTemplate(html);
    if (!pageTemplate || !html.includes(TOKEN)) continue;
    template ??= pageTemplate;
    for (const hash of inlineScriptHashes(html)) hashes.add(hash);
    writeFileSync(file, applyHashes(html));
    pages += 1;
  }
  if (pages === 0 || template === null) {
    throw new Error(`apply-csp: no page in ${out} carries the CSP meta tag`);
  }
  const policy = headerCsp(template, [...hashes]);
  writeFileSync(join(out, "_headers"), buildHeadersFile(policy));
  console.log(`apply-csp: wrote script hashes into ${pages} pages and wrote ${out}/_headers`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
