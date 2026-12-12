import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { brandName, siteDescription, siteName } from "../src/lib/site.ts";

export async function checkSiteMetadata({
  localContext,
  root,
  base,
  fixture,
  metadataFixture,
  checks,
}) {
  const metadataContext = await localContext({ javaScriptEnabled: false });
  const metadataPage = await metadataContext.newPage();
  await metadataPage.route("**/*", (route) => route.abort());
  async function checkMetadata(file, expected) {
    await metadataPage.setContent(await readFile(file, "utf8"), {
      waitUntil: "domcontentloaded",
    });
    const state = await metadataPage.evaluate(() => {
      const metas = Array.from(document.querySelectorAll("head meta"));
      const keys = metas.map(
        (node) =>
          node.getAttribute("name") ||
          node.getAttribute("property") ||
          "charset",
      );
      return {
        lang: document.documentElement.lang,
        title: document.querySelector("head title")?.textContent || "",
        titles: document.querySelectorAll("head title").length,
        keys,
        meta: Object.fromEntries(
          metas.map((node, index) => [
            keys[index],
            node.getAttribute("content") || node.getAttribute("charset"),
          ]),
        ),
        canonical: Array.from(
          document.querySelectorAll('link[rel="canonical"]'),
          (node) => node.getAttribute("href"),
        ),
        images: document.querySelectorAll(
          'meta[property^="og:image"], meta[name^="twitter:image"]',
        ).length,
      };
    });
    assert.equal(state.lang, "ja");
    assert.equal(state.meta.charset.toLowerCase(), "utf-8");
    assert.equal(state.meta.viewport, "width=device-width, initial-scale=1");
    assert.equal(state.titles, 1);
    assert.equal(
      new Set(state.keys).size,
      state.keys.length,
      "Metadata keys must not be duplicated",
    );
    assert(state.title.trim());
    assert(state.meta.description?.trim());
    if (expected.title !== undefined) assert.equal(state.title, expected.title);
    if (expected.description !== undefined)
      assert.equal(state.meta.description, expected.description);
    assert.equal(state.meta["og:title"], state.title);
    assert.equal(state.meta["og:description"], state.meta.description);
    assert.equal(state.meta["og:type"], expected.type || "website");
    assert.equal(state.meta["og:site_name"], siteName);
    assert.equal(state.meta["og:locale"], "ja_JP");
    assert.equal(
      state.meta["twitter:card"],
      expected.url ? "summary_large_image" : "summary",
    );
    assert.equal(state.meta["twitter:site"], brandName);
    assert.equal(state.meta["twitter:title"], state.title);
    assert.equal(state.meta["twitter:description"], state.meta.description);
    assert.equal(state.images, expected.url ? 7 : 0);
    if (expected.url) {
      const image = "https://1m-lcei.github.io/og/works-board.png";
      assert.equal(state.meta["og:image"], image);
      assert.equal(state.meta["og:image:type"], "image/png");
      assert.equal(state.meta["og:image:width"], "1200");
      assert.equal(state.meta["og:image:height"], "630");
      assert.equal(state.meta["twitter:image"], image);
      assert.equal(state.meta["twitter:image:alt"], state.meta["og:image:alt"]);
      assert(state.meta["og:image:alt"]?.trim());
    }
    assert.deepEqual(state.canonical, expected.url ? [expected.url] : []);
    assert.equal(state.meta["og:url"], expected.url);
    assert.equal(state.meta.robots, expected.noindex ? "noindex" : undefined);
    const publishedTime = state.meta["article:published_time"];
    if (expected.publishedDate !== undefined) {
      assert(publishedTime, "Article publication timestamp is required");
      const date = new Date(publishedTime);
      assert.equal(date.toISOString(), publishedTime);
      assert.equal(
        new Intl.DateTimeFormat("en-CA", {
          dateStyle: "short",
          timeZone: "Asia/Tokyo",
        }).format(date),
        expected.publishedDate,
      );
    } else {
      assert.equal(publishedTime, expected.publishedTime);
    }
    return state;
  }
  const homepageMeta = {
    title: siteName,
    description: siteDescription,
    url: "https://1m-lcei.github.io/",
  };
  await checkMetadata(path.join(root, "dist", "index.html"), homepageMeta);
  const articleListPath = `${base}articles/`;
  const articleDirectory = path.join(root, "dist", "articles");
  const articleListMeta = await checkMetadata(
    path.join(articleDirectory, "index.html"),
    { url: new URL(articleListPath, homepageMeta.url).href },
  );
  assert.notEqual(articleListMeta.title, homepageMeta.title);
  checks.push(
    "Built homepage and article-list metadata is unique, uses the Pages canonical and absolute social image metadata",
  );
  const productionArticles = await metadataPage
    .locator("[data-article-tags]")
    .evaluateAll((cards) =>
      cards.map((card) => ({
        href: card.querySelector(".article-link").getAttribute("href"),
        title: card.querySelector(".article-link").textContent,
        description: card.querySelector(".article-summary > p").textContent,
        date: card.querySelector("time").getAttribute("datetime"),
        tags: JSON.parse(card.dataset.articleTags),
        displayedTags: Array.from(
          card.querySelectorAll(".article-tags li"),
          (tag) => tag.textContent,
        ),
      })),
    );
  const productionArticlePaths = productionArticles.map(({ href }) => href);
  const productionDetails = new Map();
  for await (const file of new Bun.Glob("**/index.html").scan({
    cwd: articleDirectory,
    onlyFiles: true,
  })) {
    const segments = file.split(/[\\/]/).slice(0, -1);
    if (segments.length === 0) continue;
    const slug = encodeURI(segments.join("/"));
    productionDetails.set(`${articleListPath}${slug}/`, {
      id: segments.join("/"),
      file: path.join(articleDirectory, file),
    });
  }
  assert.deepEqual(
    [...productionArticlePaths].sort(),
    [...productionDetails.keys()].sort(),
    "Production article list and generated detail routes must match",
  );
  const productionArticleOrder = [];
  for (const {
    href,
    title,
    description,
    date,
    tags,
    displayedTags,
  } of productionArticles) {
    const detail = productionDetails.get(href);
    const metadata = await checkMetadata(detail.file, {
      title: `${title} | ${siteName}`,
      description,
      url: new URL(href, homepageMeta.url).href,
      type: "article",
      publishedDate: date,
    });
    assert.deepEqual(displayedTags, tags);
    const header = await metadataPage
      .locator(".article-page > .article-header")
      .evaluate((node) => ({
        title: node.querySelector("h1").textContent,
        description: node.querySelector(".article-introduction").textContent,
        date: node.querySelector("time").getAttribute("datetime"),
        tags: Array.from(
          node.querySelectorAll(".article-tags li"),
          (tag) => tag.textContent,
        ),
      }));
    assert.deepEqual(header, { title, description, date, tags }, href);
    assert.equal(
      await metadataPage.locator(".article-page > .prose").count(),
      1,
    );
    assert.equal(await metadataPage.locator(".preview-notice").count(), 0);
    assert.deepEqual(
      await metadataPage
        .locator("main > .article-navigation a, .article-page > .article-end a")
        .evaluateAll((links) => links.map((link) => link.getAttribute("href"))),
      [articleListPath, articleListPath],
    );
    productionArticleOrder.push({
      href,
      id: detail.id,
      publishedAt: Date.parse(metadata.meta["article:published_time"]),
    });
  }
  assert.deepEqual(
    productionArticlePaths,
    productionArticleOrder
      .sort((a, b) => b.publishedAt - a.publishedAt || a.id.localeCompare(b.id))
      .map(({ href }) => href),
  );
  const sampleArticlePaths = [
    "qa-newer",
    "qa-older",
    "qa-tools",
    "qa-archive",
  ].map((id) => `${articleListPath}${id}/`);
  checks.push(
    "Production article list matches the generated routes, content metadata and publication order",
  );
  const notFoundMeta = await checkMetadata(
    path.join(root, "dist", "404.html"),
    {
      noindex: true,
    },
  );
  assert.notEqual(notFoundMeta.title, homepageMeta.title);
  assert.notEqual(notFoundMeta.title, articleListMeta.title);
  await checkMetadata(path.join(fixture, "dist", "index.html"), {
    ...homepageMeta,
    url: undefined,
    noindex: true,
  });
  checks.push("404 and preview HTML is noindex and omits canonical and og:url");
  for (const [id, date] of [
    ["qa-newer", "2026-10-03"],
    ["qa-older", "2026-10-01"],
  ]) {
    const file = path.join(
      metadataFixture,
      "dist",
      "articles",
      id,
      "index.html",
    );
    await metadataPage.setContent(await readFile(file, "utf8"), {
      waitUntil: "domcontentloaded",
    });
    const title =
      (await metadataPage.locator(".article-header h1").textContent()) +
      ` | ${siteName}`;
    const description = await metadataPage
      .locator(".article-introduction")
      .textContent();
    const articleMeta = {
      title,
      description,
      type: "article",
      publishedTime: `${date}T00:00:00.000Z`,
    };
    await checkMetadata(file, {
      ...articleMeta,
      url: `https://1m-lcei.github.io/articles/${id}/`,
    });
    await checkMetadata(
      path.join(fixture, "dist", "articles", id, "index.html"),
      {
        ...articleMeta,
        noindex: true,
      },
    );
  }
  await metadataContext.close();
  checks.push(
    "Isolated published and preview article HTML preserves escaped titles/descriptions and correct article metadata",
  );

  return { productionArticles, productionArticlePaths, sampleArticlePaths };
}
