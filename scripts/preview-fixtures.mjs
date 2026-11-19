import assert from "node:assert/strict";
import {
  lstat,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPreviewFixture,
  removePreviewFixture,
  watchForInterrupt,
} from "./preview-content.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
assert(process.versions.bun, "Run with Bun: bun run demo");
const base = "/";
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".png": "image/png",
  ".avif": "image/avif",
  ".js": "text/javascript",
};
async function writeActiveDemo(fixture, url) {
  const filename = path.join(path.dirname(fixture), "active.json");
  const temporary = path.join(fixture, "active.json");
  const previousFile = await lstat(filename, { throwIfNoEntry: false });
  assert(!previousFile || previousFile.isFile(), "Invalid demo marker");
  const previous = previousFile && (await readFile(filename));
  const marker = JSON.stringify({ pid: process.pid, url, fixture }, null, 2);
  async function replace(contents) {
    await writeFile(temporary, contents, { flag: "wx" });
    await rename(temporary, filename);
  }
  await replace(marker);
  return async () => {
    const current = await readFile(filename, "utf8").catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (current !== marker) return;
    if (previous) await replace(previous);
    else await unlink(filename);
  };
}

async function serve(fixture, signal) {
  const directory = path.join(fixture, "dist");
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(
        new URL(request.url, "http://localhost").pathname,
      );
      assert(pathname.startsWith(base));
      let filename = path.resolve(
        directory,
        pathname.slice(base.length) || "index.html",
      );
      const relative = path.relative(directory, filename);
      assert(!relative.startsWith("..") && !path.isAbsolute(relative));
      if ((await stat(filename)).isDirectory())
        filename = path.join(filename, "index.html");
      const contents = await readFile(filename);
      response.writeHead(200, {
        "Content-Type":
          types[path.extname(filename)] || "application/octet-stream",
      });
      response.end(contents);
    } catch {
      response.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
      response.end(await readFile(path.join(directory, "404.html")));
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(4322, "127.0.0.1", resolve);
  });
  let restoreActiveDemo;
  try {
    const url = `http://127.0.0.1:4322${base}`;
    restoreActiveDemo = await writeActiveDemo(fixture, url);
    console.log(`Preview only (sample posts): ${url}`);
    if (!signal.aborted) {
      await new Promise((resolve) => {
        signal.addEventListener("abort", resolve, { once: true });
      });
    }
  } finally {
    try {
      await restoreActiveDemo?.();
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }
}

const shutdown = watchForInterrupt();
let fixture;
try {
  fixture = await createPreviewFixture(
    root,
    path.join(root, ".cache", "demo", "site-"),
  );
  if (!shutdown.signal.aborted) {
    await serve(fixture, shutdown.signal);
  }
} finally {
  try {
    if (fixture) await removePreviewFixture(fixture);
  } finally {
    shutdown.release();
  }
}
