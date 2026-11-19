import { writeFile } from "node:fs/promises";
import path from "node:path";

export const stableFixture = Object.freeze([
  { id: "unknown-first", publishedAt: null, recommended: true },
  { id: "equal-jst-first", publishedAt: "2025-05-11T09:00:00+09:00" },
  {
    id: "same-day-newer",
    publishedAt: "2025-05-11T12:00:00Z",
    recommended: true,
  },
  {
    id: "equal-utc-second",
    publishedAt: "2025-05-11T00:00:00Z",
    recommended: true,
  },
  { id: "older", publishedAt: "2024-11-09T09:33:49Z" },
  { id: "unknown-second", publishedAt: null },
  { id: "between-equals", publishedAt: "2025-05-11T00:00:00.001Z" },
  { id: "equal-utc-third", publishedAt: "2025-05-11T00:00:00Z" },
]);

export async function writeWorkOrderFixture(fixture) {
  await writeFile(
    path.join(fixture, "src/pages/qa-work-order.astro"),
    `---
import WorkGrid from "../components/WorkGrid.astro";
import { works, type Work } from "../data/works";
import SiteLayout from "../layouts/SiteLayout.astro";
const cards = ${JSON.stringify(stableFixture)}.map<Work>((row, index) => ({
  ...works[0],
  ...row,
  name: row.id,
  publicationSource: row.publishedAt ? {
    url: "https://example.invalid/publication",
    precision: row.publishedAt.includes(".") ? "millisecond" : "second",
    basis: "pages-success",
  } : null,
  recommended: row.recommended ?? false,
  tags: index % 2 === 0 ? ["記事", "画像"] : ["画像"],
}));
---
<SiteLayout noindex>
  <h1>作品の並び順の検証</h1>
  <WorkGrid works={cards} />
</SiteLayout>
`,
    { flag: "wx" },
  );
}
