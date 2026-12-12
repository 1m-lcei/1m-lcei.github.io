import assert from "node:assert/strict";
import {
  lstat,
  readdir,
  readFile,
  realpath,
  rm,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const apply = args.length === 1 && args[0] === "--apply";
assert(!args.length || apply, "Usage: bun run clean:qa [--apply]");
const root = await realpath(fileURLToPath(new URL("../", import.meta.url)));
const qa = path.join(root, ".cache", "qa");
const cutoff = Date.now() - 24 * 60 * 60 * 1000;
const fixtureName = /^(content|metadata)-[a-zA-Z0-9]{6}$/;

// Old QA copies included the project scripts and sometimes a Windows junction
// back to the real node_modules. Never walk or recursively remove a junction.
async function inspect(directory) {
  const original = await lstat(directory);
  if (
    !original.isDirectory() ||
    original.mtimeMs >= cutoff ||
    (await realpath(directory)) !== directory
  )
    return;

  const modules = path.join(directory, "node_modules");
  let linkedModules = false;
  let bytes = 0;
  const pending = [directory];
  while (pending.length) {
    const parent = pending.pop();
    for (const name of await readdir(parent)) {
      const file = path.join(parent, name);
      const entry = await lstat(file);
      if (entry.mtimeMs >= cutoff || name === ".git") return;
      if (entry.isSymbolicLink()) {
        if (
          file !== modules ||
          (await realpath(file)) !== path.join(root, "node_modules")
        )
          return;
        linkedModules = true;
      } else if (entry.isDirectory()) {
        if (file === modules || (await realpath(file)) !== file) return;
        pending.push(file);
      } else if (entry.isFile()) {
        bytes += entry.size;
      } else return;
    }
  }
  const manifest = await readFile(path.join(directory, "package.json"), "utf8");
  if (JSON.parse(manifest).name !== "kei-pinboard") return;
  for (const name of [
    "astro.config.mjs",
    "scripts/browser-check.mjs",
    "bun.lock",
  ]) {
    if (!(await lstat(path.join(directory, name))).isFile()) return;
  }
  return { original, bytes, linkedModules };
}

async function clean() {
  if (!(await lstat(qa, { throwIfNoEntry: false }))) return;
  assert.equal(await realpath(qa), qa, "Refusing a redirected QA directory");
  let count = 0;
  let total = 0;
  for (const name of (await readdir(qa)).sort()) {
    if (!fixtureName.test(name)) continue;
    const directory = path.join(qa, name);
    const copy = await inspect(directory).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!copy) continue;
    if (apply) {
      const current = await lstat(directory);
      assert(
        current.isDirectory() &&
          current.dev === copy.original.dev &&
          current.ino === copy.original.ino &&
          current.mtimeMs === copy.original.mtimeMs &&
          (await realpath(directory)) === directory &&
          path.dirname(directory) === qa,
        `QA directory changed: ${directory}`,
      );
      if (copy.linkedModules)
        await unlink(path.join(directory, "node_modules"));
      await rm(directory, { recursive: true });
    }
    console.log(
      `${apply ? "削除済み" : "候補"}  ${path.relative(root, directory)}`,
    );
    count++;
    total += copy.bytes;
  }
  console.log(`${count}件、${(total / 1024 ** 3).toFixed(2)} GiB`);
  if (!apply) console.log("確認のみ。削除する場合は bun run clean:qa --apply");
}

await clean();
