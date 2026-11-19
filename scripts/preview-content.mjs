import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { writeWorkOrderFixture } from "./work-order-fixture.mjs";

export const fixtures = {
  "qa-newer.md": `---
title: "プレビュー：記事表示のサンプル"
description: "これは検証用コピーだけに存在する記事です。"
date: 2026-10-03
tags: ["制作ノート", "道具のメモ", "道具のメモ"]
draft: false
---

この本文は表示を確認するためのサンプルです。作者の体験や意見を表す記事ではありません。

## 見出しと文章

**強調**や、[前の記事](../qa-older/)へのリンクを確認します。

- 一つ目の項目
- 二つ目の項目

> 引用の表示を確認する文章です。

## コードと表

\`\`\`text
${"long-code-line-".repeat(30)}
\`\`\`

| 名前 | 内容 |
| --- | --- |
| 表示確認 | 長い文章でも読みやすく表示されることを確認します。 |
`,
  "qa-older.md": `---
title: "プレビュー：タイトルの < と & の表示確認"
description: "記号を含む概要 < & >"
date: 2026-10-01
tags: ["ひとこと"]
draft: false
---

## 前の記事

検証用の本文です。
`,
  "qa-hidden.md": `---
title: "EXPLICIT_DRAFT_SENTINEL"
description: "Draft must not be published."
date: 2026-10-04
draft: true
---

HIDDEN_BODY_SENTINEL
`,
  "qa-default-draft.md": `---
title: "DEFAULT_DRAFT_SENTINEL"
description: "Omitting draft must keep the article private."
date: 2026-10-04
---

DEFAULT_HIDDEN_BODY_SENTINEL
`,
  "qa-tools.md": `---
title: "プレビュー：道具のメモ"
description: "タグと紙札の見た目を確認するための仮記事です。"
date: 2026-09-30
tags: ["道具のメモ"]
draft: false
---

この文章はローカルプレビュー専用です。作者の体験や意見を表す投稿ではありません。
`,
  "qa-archive.md": `---
title: "プレビュー：前の制作ノート"
description: "最新3件より前の記事もタグで見つかることを確認します。"
date: 2026-09-20
tags: ["制作ノート"]
draft: false
---

この文章はローカルプレビュー専用です。公開サイトには含まれません。
`,
};

const ownedFixtures = new Map();

export function watchForInterrupt() {
  const signals = ["SIGINT", "SIGTERM"];
  if (process.platform === "win32") signals.push("SIGBREAK");
  const controller = new AbortController();
  const stop = () => controller.abort(new Error("Interrupted"));
  for (const signal of signals) process.on(signal, stop);
  return {
    signal: controller.signal,
    release() {
      for (const signal of signals) process.off(signal, stop);
    },
  };
}

function assertWithin(directory, target) {
  const relative = path.relative(directory, target);
  assert(
    relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative),
    `Path must stay inside ${directory}: ${target}`,
  );
}

export async function createQaOutput(root) {
  const directory = path.join(root, ".cache", "qa");
  await mkdir(directory, { recursive: true });
  const digest = createHash("sha256")
    .update(await realpath(root))
    .digest();
  const port = 20000 + (digest.readUInt16BE() % 10000);
  // The OS releases the output lock even if the verification is interrupted.
  const lock = createServer((socket) => socket.destroy());
  try {
    await new Promise((resolve, reject) => {
      lock.once("error", reject);
      lock.listen(port, "127.0.0.1", resolve);
    });
  } catch (error) {
    if (error.code !== "EADDRINUSE") throw error;
    return { directory: await mkdtemp(path.join(directory, "run-")) };
  }
  lock.unref();
  return {
    directory,
    release: () => new Promise((resolve) => lock.close(resolve)),
  };
}

export async function removePreviewFixture(fixture) {
  const original = ownedFixtures.get(fixture);
  assert(original, "Only remove fixtures created by this process");
  const current = await lstat(fixture, { throwIfNoEntry: false });
  if (current) {
    assert(
      current.isDirectory() &&
        current.dev === original.dev &&
        current.ino === original.ino &&
        (await realpath(fixture)) === fixture,
      `Fixture was replaced: ${fixture}`,
    );
    await rm(fixture, { recursive: true, maxRetries: 3 });
  }
  ownedFixtures.delete(fixture);
}

export async function createFixtureDirectory(root, prefix) {
  const cache = path.join(await realpath(root), ".cache");
  const requestedParent = path.dirname(prefix);
  assertWithin(path.join(root, ".cache"), requestedParent);
  await mkdir(requestedParent, { recursive: true });
  const parent = await realpath(requestedParent);
  assertWithin(cache, parent);
  const fixture = await mkdtemp(path.join(parent, path.basename(prefix)));
  ownedFixtures.set(fixture, await lstat(fixture));
  return fixture;
}

export async function createPreviewFixture(
  root,
  prefix,
  { preview = true, posts = fixtures, workOrder = false } = {},
) {
  assert(process.versions.bun, "Run previews with Bun");
  const fixture = await createFixtureDirectory(root, prefix);
  try {
    const sourcePosts = path.join(root, "src", "content", "posts");
    for (const entry of [
      "astro.config.mjs",
      "package.json",
      "tsconfig.json",
      "public",
      "src",
    ]) {
      await cp(path.join(root, entry), path.join(fixture, entry), {
        recursive: true,
        filter: (source) => source !== sourcePosts,
      });
    }
    // Resolve packages from the project while keeping Astro and Vite caches local.
    await mkdir(path.join(fixture, "node_modules"));
    const fixturePosts = path.join(fixture, "src", "content", "posts");
    await mkdir(fixturePosts, { recursive: true });
    for (const [filename, content] of Object.entries(posts)) {
      const destination = path.resolve(fixturePosts, filename);
      assertWithin(fixturePosts, destination);
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, content, { flag: "wx" });
    }
    if (workOrder) await writeWorkOrderFixture(fixture);
    await buildPreviewFixture(root, fixture, preview);
    return fixture;
  } catch (error) {
    await removePreviewFixture(fixture);
    throw error;
  }
}

async function buildPreviewFixture(root, fixture, preview) {
  if (preview) {
    const layoutPath = path.join(fixture, "src", "layouts", "SiteLayout.astro");
    const layout = await readFile(layoutPath, "utf8");
    assert(layout.includes("<body>") && layout.includes("<head>"));
    assert(layout.includes("noindex = false"));
    await writeFile(
      layoutPath,
      layout
        .replace("noindex = false", "noindex = true")
        .replace(
          '<div class="site-shell">',
          '<div class="site-shell"><aside class="preview-notice">プレビュー専用：仮の記事とタグです。公開サイトには含まれません。</aside>',
        ),
    );
  }
  const astroPackage = JSON.parse(
    await readFile(
      path.join(root, "node_modules", "astro", "package.json"),
      "utf8",
    ),
  );
  const build = spawnSync(
    process.execPath,
    [
      path.join(root, "node_modules", "astro", astroPackage.bin.astro),
      "build",
      "--root",
      fixture,
    ],
    {
      cwd: fixture,
      env: { ...process.env, ASTRO_TELEMETRY_DISABLED: "1" },
      encoding: "utf8",
    },
  );
  assert.equal(
    build.status,
    0,
    `Preview build failed:\n${build.stdout}\n${build.stderr}`,
  );
}
