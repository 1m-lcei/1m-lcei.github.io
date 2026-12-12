import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  createPreviewFixture,
  removePreviewFixture,
} from "./preview-content.mjs";

export async function checkPostInputs(root, qa) {
  const post = (date, flag = "draft: false") => `---
title: QA
description: QA
date: ${date}
${flag}
---
`;
  async function rejects(posts, checkError) {
    await assert.rejects(async () => {
      const fixture = await createPreviewFixture(
        root,
        path.join(qa, "invalid-"),
        {
          preview: false,
          posts,
        },
      );
      await removePreviewFixture(fixture);
    }, checkError);
  }

  const valid = post("2024-02-29");
  await rejects({ "memo.md": valid, "memo/index.md": valid }, (error) => {
    assert.match(error.message, /Duplicate article ID "memo"/);
    assert.match(error.message, /[\\/]memo\.md/);
    assert.match(error.message, /[\\/]memo[\\/]index\.md/);
    return true;
  });
  await rejects(
    {
      "memo.md": valid,
      "second.md": valid.replace("draft: false", "draft: false\nslug: /Memo/"),
    },
    /Duplicate article ID "memo"/i,
  );
  await rejects(
    { "invalid.md": post("2024-02-29", 'draft: false\nslug: "c#-memo"') },
    /Invalid article ID/,
  );
  await rejects(
    { "empty.md": valid.replace("title: QA", 'title: "   "') },
    /InvalidContentEntryDataError/,
  );
  for (const date of ["", "null", '""', "2025-02-29"]) {
    await rejects({ "invalid.md": post(date) }, (error) => {
      assert.match(error.message, /InvalidContentEntryDataError/);
      assert.match(error.message, /\bdate\b/);
      assert.match(error.message, /invalid\.md/);
      return true;
    });
  }

  const image = (color) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="${color}"/></svg>`;
  const fixture = await createPreviewFixture(root, path.join(qa, "images-"), {
    preview: false,
    posts: {
      "notes/day.md": `${post("2026-10-01T00:30:00+09:00")}\n![Published sample](./visible.svg)`,
      "notes/visible.svg": image("#0066bb"),
      "draft.md": `${post("2026-10-01", "draft: true")}\n![Draft](./explicit-private.svg)`,
      "explicit-private.svg": image("#fc20ef"),
      "pending.md": `${post("2026-10-01", "")}\n![Draft](./implicit-private.svg)`,
      "implicit-private.svg": image("#98f8e0"),
    },
  });
  try {
    const dist = path.join(fixture, "dist");
    const detail = await readFile(
      path.join(dist, "articles/notes/day/index.html"),
      "utf8",
    );
    const list = await readFile(path.join(dist, "articles/index.html"), "utf8");
    for (const html of [detail, list]) {
      assert.match(
        html,
        /<time\b[^>]*datetime="2026-10-01"[^>]*>2026\/10\/01<\/time>/,
      );
    }
    assert.match(
      detail,
      /property="article:published_time" content="2026-09-30T15:30:00\.000Z"/,
    );
    const tag = detail.match(/<img\b[^>]*alt="Published sample"[^>]*>/)?.[0];
    const src = tag?.match(/\bsrc="([^"]+)"/)?.[1];
    assert(src?.startsWith("/_astro/"), "Published Markdown image URL");
    assert((await stat(path.join(dist, src))).isFile());
    for (const entry of await readdir(dist, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!entry.isFile()) continue;
      const bytes = await readFile(path.join(entry.parentPath, entry.name));
      assert(
        !/(?:explicit|implicit)-private/.test(entry.name) &&
          !bytes.includes("#fc20ef") &&
          !bytes.includes("#98f8e0"),
        `Draft-only image in build output: ${entry.name}`,
      );
    }
  } finally {
    await removePreviewFixture(fixture);
  }
}
