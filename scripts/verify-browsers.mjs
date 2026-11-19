import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkPostInputs } from "./check-post-inputs.mjs";
import {
  createPreviewFixture,
  createQaOutput,
  removePreviewFixture,
  watchForInterrupt,
} from "./preview-content.mjs";

assert(process.versions.bun, "Run browser checks with Bun");
const root = fileURLToPath(new URL("../", import.meta.url));
const requested = process.argv.slice(2);
const channels = requested.length
  ? requested
  : process.env.TEST_BROWSER_CHANNELS?.split(",") ||
    (process.env.TEST_BROWSER_CHANNEL
      ? [process.env.TEST_BROWSER_CHANNEL]
      : [process.platform === "win32" ? "msedge" : "chromium", "firefox"]);
assert(channels.length && new Set(channels).size === channels.length);
assert(
  channels.every((channel) =>
    ["msedge", "chromium", "firefox"].includes(channel),
  ),
);
const output = await createQaOutput(root);
const qa = output.directory;
const fixtures = [];
const interrupt = watchForInterrupt();
async function buildFixture(name, options) {
  interrupt.signal.throwIfAborted();
  const fixture = await createPreviewFixture(
    root,
    path.join(qa, name),
    options,
  );
  fixtures.push(fixture);
  return fixture;
}
try {
  await checkPostInputs(root, qa);
  // Reuse the isolated builds across browsers in this run.
  const content = await buildFixture("content-", { workOrder: true });
  const metadata = await buildFixture("metadata-", { preview: false });
  const empty = await buildFixture("empty-", { preview: false, posts: {} });
  const results = [];
  for (const channel of channels) {
    interrupt.signal.throwIfAborted();
    console.log(`Checking ${channel}...`);
    const child = spawn(
      process.execPath,
      [path.join(root, "scripts", "browser-check.mjs")],
      {
        cwd: root,
        env: {
          ...process.env,
          TEST_BROWSER_CHANNEL: channel,
          TEST_QA_OUTPUT: qa,
          TEST_CONTENT_FIXTURE: content,
          TEST_METADATA_FIXTURE: metadata,
          TEST_EMPTY_FIXTURE: empty,
        },
        stdio: "inherit",
      },
    );
    const run = await new Promise((resolve) => {
      child.once("error", (error) => resolve({ error }));
      child.once("close", (status) => resolve({ status }));
    });
    interrupt.signal.throwIfAborted();
    const result =
      run.status === 0
        ? JSON.parse(
            await readFile(path.join(qa, channel, "results.json"), "utf8"),
          )
        : { channel, error: run.error?.message || `Exit ${run.status}` };
    results.push(result);
  }
  await writeFile(
    path.join(qa, "results.json"),
    `${JSON.stringify({ browsers: results }, null, 2)}\n`,
  );
  assert(
    results.every((result) => !result.error),
    `A browser verification failed; see ${path.relative(root, qa)}`,
  );
  console.log(`All browser checks passed: ${channels.join(", ")}`);
} finally {
  try {
    await Promise.all([
      ...fixtures.map(removePreviewFixture),
      output.release?.(),
    ]);
  } finally {
    interrupt.release();
  }
}
