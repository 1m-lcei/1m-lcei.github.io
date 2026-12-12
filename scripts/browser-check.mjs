import assert from "node:assert/strict";
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { chromium, firefox } from "playwright";
import {
  sortRecommendedWorks,
  sortWorksByPublishedAt,
  workCategories,
  works,
} from "../src/data/works.ts";
import { brandName, siteDescription, siteName } from "../src/lib/site.ts";
import {
  checkLargeText,
  checkSocialIcons,
  checkTagFocus,
} from "./check-work-layout.mjs";
import {
  createFixtureDirectory,
  createPreviewFixture,
  createQaOutput,
  removePreviewFixture,
  watchForInterrupt,
} from "./preview-content.mjs";
import { stableFixture } from "./work-order-fixture.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
assert(process.versions.bun, "Run this verification with Bun: bun run test");
const runtime = {
  name: "Bun",
  version: process.versions.bun,
  executable: process.execPath,
};
const channel =
  process.env.TEST_BROWSER_CHANNEL ||
  (process.platform === "win32" ? "msedge" : "chromium");
assert(["msedge", "chromium", "firefox"].includes(channel));
const qaRoot = path.join(root, ".cache", "qa");
const base = "/";
const idsOf = (items) => items.map((work) => work.id);
const recommended = sortRecommendedWorks(works);
const expectedWorks = idsOf(recommended);
const newestWorks = idsOf(sortWorksByPublishedAt(works));
const oldestWorks = idsOf([
  ...works
    .filter((work) => work.publishedAt !== null)
    .sort(
      (left, right) =>
        Date.parse(left.publishedAt) - Date.parse(right.publishedAt),
    ),
  ...works.filter((work) => work.publishedAt === null),
]);
const expectedRecommended = idsOf(
  recommended.filter((work) => work.recommended),
);
const expectedOrders = {
  recommended: expectedWorks,
  newest: newestWorks,
  oldest: oldestWorks,
};
const tags = [...new Set(works.flatMap((work) => work.tags))];
const expectedTagMatches = Object.fromEntries(
  tags.map((tag) => [
    tag,
    idsOf(recommended.filter((work) => work.tags.includes(tag))),
  ]),
);
const sampleTag = tags.includes("記事") ? "記事" : tags[0];
const matchedInOrder = (tag, mode) =>
  expectedOrders[mode].filter((id) => expectedTagMatches[tag].includes(id));
const tagButton = (target, tag) =>
  target.getByRole("button", { name: tag, exact: true }).first();
const orderModes = ["recommended", "newest", "oldest"];
async function assertWorkOrder(target, mode) {
  const button = target.locator("[data-work-sort]");
  assert.equal(await button.getAttribute("data-work-sort-order"), mode);
  const labels = JSON.parse(await button.getAttribute("data-work-sort-labels"));
  assert.equal(
    await button.locator("[data-work-sort-label]").textContent(),
    labels[mode],
  );
}
async function setWorkOrder(target, mode, activation = "click") {
  assert(orderModes.includes(mode));
  const button = target.locator("[data-work-sort]");
  for (let step = 0; step < orderModes.length; step++) {
    const current = await button.getAttribute("data-work-sort-order");
    assert(orderModes.includes(current));
    if (current === mode) {
      await assertWorkOrder(target, mode);
      return;
    }
    const next =
      orderModes[(orderModes.indexOf(current) + 1) % orderModes.length];
    await button[activation]();
    await assertWorkOrder(target, next);
  }
  assert.fail(`Cannot cycle to order: ${mode}`);
}

const checks = [];
const initialLoads = [];
const manualReview = [];
for (const work of works) {
  assert(Object.hasOwn(work, "publishedAt"));
  assert(["http:", "https:"].includes(new URL(work.href).protocol));
  if (work.publishedAt === null) {
    assert.equal(work.publicationSource, null);
  } else {
    assert(new URL(work.publicationSource.url).protocol === "https:");
    assert.equal(
      work.publicationSource.precision,
      work.publishedAt.includes(".") ? "millisecond" : "second",
    );
    assert.match(
      work.publishedAt,
      /T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})$/,
    );
  }
  const { crop, width, height } = work.preview;
  assert(crop.x >= 0 && crop.y >= 0 && crop.width > 0 && crop.height > 0);
  assert(
    crop.x + crop.width <= width && crop.y + crop.height <= height,
    work.id,
  );
}
assert.equal(
  new Set(expectedWorks).size,
  works.length,
  "Work IDs must be unique",
);
const fixtureOrders = {
  newest: [
    "same-day-newer",
    "between-equals",
    "equal-jst-first",
    "equal-utc-second",
    "equal-utc-third",
    "older",
    "unknown-first",
    "unknown-second",
  ],
  oldest: [
    "older",
    "equal-jst-first",
    "equal-utc-second",
    "equal-utc-third",
    "between-equals",
    "same-day-newer",
    "unknown-first",
    "unknown-second",
  ],
  recommended: [
    "same-day-newer",
    "equal-utc-second",
    "unknown-first",
    "between-equals",
    "equal-jst-first",
    "equal-utc-third",
    "older",
    "unknown-second",
  ],
};
const stableBefore = structuredClone(stableFixture);
assert.deepEqual(
  idsOf(sortWorksByPublishedAt(stableFixture)),
  fixtureOrders.newest,
);
assert.deepEqual(
  idsOf(sortRecommendedWorks(stableFixture)),
  fixtureOrders.recommended,
);
assert.deepEqual(
  stableFixture,
  stableBefore,
  "Sorting must not mutate the input",
);
for (const publishedAt of [
  "invalid",
  "2026-02-30T08:00:00Z",
  "2024-02-29T00:00:00",
]) {
  assert.throws(() => sortWorksByPublishedAt([{ publishedAt }]), TypeError);
}
assert.doesNotThrow(() =>
  sortWorksByPublishedAt([{ publishedAt: "2024-02-29T00:00:00Z" }]),
);
checks.push(
  "Publication timestamps and sources are explicit; newer instants sort first, equal instants across time zones and unknown dates keep their input order",
);
await stat(path.join(root, "dist", "index.html"));

async function serve(directory) {
  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".png": "image/png",
    ".avif": "image/avif",
    ".js": "text/javascript",
  };
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(
        new URL(request.url, "http://localhost").pathname,
      );
      const relative = pathname.startsWith(base)
        ? pathname.slice(base.length)
        : "../invalid";
      let filename = path.resolve(directory, relative || "index.html");
      const safe = path.relative(directory, filename);
      if (safe.startsWith("..") || path.isAbsolute(safe))
        throw new Error("Outside site root");
      if ((await stat(filename)).isDirectory())
        filename = path.join(filename, "index.html");
      response.writeHead(200, {
        "Content-Type":
          types[path.extname(filename)] || "application/octet-stream",
      });
      response.end(await readFile(filename));
    } catch {
      response.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
      response.end(await readFile(path.join(directory, "404.html")));
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function qaCachePath(directory) {
  const resolved = await realpath(directory);
  const relative = path.relative(qaRoot, resolved);
  assert(
    relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative),
    "Browser check paths must stay in the QA cache",
  );
  return resolved;
}

const ownedFixtures = [];
const sites = [];
let output;
let browser;
const interrupt = watchForInterrupt();
const externalRequests = [];
const errors = [];
try {
  output = process.env.TEST_QA_OUTPUT
    ? { directory: await qaCachePath(process.env.TEST_QA_OUTPUT) }
    : await createQaOutput(root);
  const qa = path.join(output.directory, channel);
  await mkdir(qa, { recursive: true });

  async function testFixture(variable, prefix, options) {
    interrupt.signal.throwIfAborted();
    const existing = process.env[variable];
    if (existing) {
      const fixture = await qaCachePath(existing);
      await stat(path.join(fixture, "dist", "index.html"));
      return fixture;
    }
    const fixture = await createPreviewFixture(
      root,
      path.join(qa, prefix),
      options,
    );
    ownedFixtures.push(fixture);
    return fixture;
  }
  const fixture = await testFixture("TEST_CONTENT_FIXTURE", "content-", {
    workOrder: true,
  });
  const metadataFixture = await testFixture(
    "TEST_METADATA_FIXTURE",
    "metadata-",
    {
      preview: false,
    },
  );
  const emptyFixture = await testFixture("TEST_EMPTY_FIXTURE", "empty-", {
    preview: false,
    posts: {},
  });
  checks.push("Markdown articles build in isolated copies");

  for (const directory of [root, fixture, emptyFixture]) {
    sites.push(await serve(path.join(directory, "dist")));
  }
  const browserTemp = await createFixtureDirectory(
    root,
    path.join(qa, "browser-temp-"),
  );
  ownedFixtures.push(browserTemp);
  process.env.TEMP = browserTemp;
  process.env.TMP = browserTemp;
  process.env.TMPDIR = browserTemp;
  interrupt.signal.throwIfAborted();
  const browserType = channel === "firefox" ? firefox : chromium;
  browser = await browserType.launch({
    channel: channel === "msedge" ? channel : undefined,
    handleSIGINT: false,
    handleSIGTERM: false,
  });
  interrupt.signal.throwIfAborted();
  interrupt.signal.addEventListener(
    "abort",
    () => {
      void browser.close().catch(() => {});
    },
    { once: true },
  );
  function isLocal(url) {
    const { origin } = new URL(url);
    return sites.some((site) => origin === site.origin);
  }
  async function localContext(options) {
    const context = await browser.newContext({
      ...options,
      serviceWorkers: "block",
    });
    await context.route("**/*", (route) => {
      const url = route.request().url();
      if (isLocal(url)) return route.continue();
      externalRequests.push(url);
      return route.abort();
    });
    return context;
  }
  const context = await localContext({
    viewport: { width: 1440, height: 1000 },
    colorScheme: "light",
    locale: "ja-JP",
    reducedMotion: "reduce",
  });
  function getLocalResource(url) {
    assert(isLocal(url), `Unexpected resource origin: ${url}`);
    return context.request.get(url, { maxRedirects: 0 });
  }
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  const main = `${sites[0].origin}${base}`;
  async function assertLocalOnly(target) {
    // The second hostname still points to loopback if interception ever regresses.
    const probe = new URL("qa-network-probe", main);
    probe.hostname = "localhost";
    const before = externalRequests.length;
    await assert.rejects(target.goto(probe.href));
    assert.deepEqual(externalRequests.splice(before), [probe.href]);
  }
  const contentSite = `${sites[1].origin}${base}`;
  const emptySite = `${sites[2].origin}${base}`;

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

  async function noOverflow(label) {
    const sizes = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    assert(
      sizes.scroll <= sizes.client + 1,
      `${label}: horizontal page overflow ${JSON.stringify(sizes)}`,
    );
  }

  async function audit(label, target = page) {
    const result = await new AxeBuilder({ page: target })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    for (const { id, nodes } of result.incomplete) {
      manualReview.push({
        label,
        rule: id,
        count: nodes.length,
        example: nodes[0]?.target,
      });
    }
    assert.deepEqual(
      result.violations.map(({ id, nodes }) => ({
        id,
        targets: nodes.map((node) => node.target),
      })),
      [],
      `${label}: accessibility violations`,
    );
    checks.push(`${label}: axe passed`);
  }

  async function recordInitialLoad() {
    // Record browser-specific lazy loading without making network timing a gate.
    await page.waitForLoadState("networkidle");
    initialLoads.push(
      await page.evaluate(() => {
        const resources = performance.getEntriesByType("resource");
        const documentBytes =
          performance.getEntriesByType("navigation")[0]?.encodedBodySize ?? 0;
        return {
          width: innerWidth,
          height: innerHeight,
          bodyBytes: resources.reduce(
            (sum, entry) => sum + entry.encodedBodySize,
            documentBytes,
          ),
          previews: resources.filter((entry) => entry.name.endsWith(".avif"))
            .length,
        };
      }),
    );
  }

  async function loadPreviewImages(target = page) {
    for (const img of await target
      .locator('img[loading="lazy"]:visible')
      .all()) {
      await img.scrollIntoViewIfNeeded();
      await img.evaluate((node) => node.decode());
    }
    await target.evaluate(() => window.scrollTo(0, 0));
  }

  async function localLinksAndAssets() {
    await loadPreviewImages();
    const urls = await page
      .locator(
        "a[href], img[src], source[srcset], use[href], link[rel='stylesheet'], link[rel='icon']",
      )
      .evaluateAll((nodes) =>
        nodes.map(
          (node) =>
            node.getAttribute("href") ||
            node.getAttribute("src") ||
            node.getAttribute("srcset"),
        ),
      );
    const documentUrl = new URL(page.url());
    for (const value of new Set(urls)) {
      const url = new URL(value, documentUrl);
      if (!isLocal(url)) continue;
      assert(url.pathname.startsWith(base), `URL lost Pages base: ${url}`);
      assert(
        !url.pathname.startsWith("/kei-pinboard/"),
        `Legacy project path remains: ${url}`,
      );
      if (
        url.hash &&
        url.origin === documentUrl.origin &&
        url.pathname === documentUrl.pathname
      ) {
        assert(
          await page.evaluate(
            (id) => document.getElementById(id) !== null,
            decodeURIComponent(url.hash.slice(1)),
          ),
          `Missing anchor: ${url.hash}`,
        );
        continue;
      }
      const response = await getLocalResource(url.href);
      assert.equal(
        response.status(),
        200,
        `Missing local link or asset: ${url}`,
      );
      if (url.hash) {
        const mime = response.headers()["content-type"].split(";")[0];
        if (mime !== "text/html" && mime !== "image/svg+xml") continue;
        assert(
          await page.evaluate(
            ({ markup, mime, id }) =>
              new DOMParser()
                .parseFromString(markup, mime)
                .getElementById(id) !== null,
            {
              markup: await response.text(),
              mime,
              id: decodeURIComponent(url.hash.slice(1)),
            },
          ),
          `Missing anchor: ${url}`,
        );
      }
    }
    const images = await page
      .locator("img")
      .evaluateAll((nodes) =>
        nodes.every((node) => node.complete && node.naturalWidth > 0),
      );
    assert(images, "An image did not render");
    assert.equal(await page.locator("main h1").count(), 1);
    assert.equal(await page.locator("html").getAttribute("lang"), "ja");
  }

  await page.goto(main);
  await recordInitialLoad();
  assert.equal(await page.locator(".preview-notice").count(), 0);
  assert.equal(await page.locator("[data-article-filter]").count(), 0);
  const textureUrls = await page.evaluate(() => {
    const styles = [
      getComputedStyle(document.documentElement),
      getComputedStyle(document.querySelector(".paper"), "::before"),
    ];
    return styles.flatMap((style) =>
      Array.from(
        style.backgroundImage.matchAll(/url\(["']?([^"')]+)["']?\)/g),
        (match) => match[1],
      ),
    );
  });
  assert.equal(
    new Set(textureUrls).size,
    2,
    "Both material textures must be present",
  );
  for (const url of textureUrls) {
    const parsed = new URL(url, page.url());
    assert(
      parsed.pathname.startsWith(base),
      `Texture URL lost Pages base: ${url}`,
    );
    const response = await getLocalResource(url);
    assert.equal(response.status(), 200, `Missing texture: ${url}`);
    assert.match(response.headers()["content-type"], /image\/webp/);
    assert((await response.body()).length > 0);
  }
  checks.push(
    "Cork and paper textures load as local WebP assets under the Pages base",
  );
  assert.equal(await page.locator("a[data-work]").count(), works.length);
  assert.deepEqual(
    await page
      .locator("a[data-work]")
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.work)),
    expectedWorks,
  );
  for (const { id, publishedAt, href } of works) {
    const item = page.locator(`[data-work-card="${id}"]`).locator("..");
    assert.equal(
      await item.getAttribute("data-work-published-at"),
      publishedAt,
    );
    assert.equal(
      await page.locator(`[data-work="${id}"]`).getAttribute("href"),
      href,
    );
  }
  checks.push(
    "Built cards follow catalog destinations, publication instants and recommended order",
  );
  assert.equal(await page.locator("[data-article-list] a").count(), 0);
  assert.equal(await page.locator("[data-empty-articles]").count(), 0);
  assert.equal(
    await page
      .locator(".site-header nav, .hero, .notes-section, .section-count")
      .count(),
    0,
  );
  assert((await page.locator("main h1").textContent()).trim());
  assert.equal(await page.locator(".brand-wordmark").textContent(), brandName);
  assert.equal(
    await page.locator('meta[name="application-name"]').getAttribute("content"),
    siteName,
  );
  assert.equal(
    await page
      .locator(
        ".section-label, .toolbox-label, .subtitle, .badge, .card-top, .footer-strip",
      )
      .count(),
    0,
  );
  assert.equal(await page.locator("a button").count(), 0);
  const socialResponse = await getLocalResource(
    new URL("/og/works-board.png", main).href,
  );
  assert.equal(socialResponse.status(), 200);
  assert.equal(
    socialResponse.headers()["content-type"].split(";")[0],
    "image/png",
  );
  const socialBytes = Buffer.from(await socialResponse.body());
  assert.equal(socialBytes.readUInt32BE(16), 1200);
  assert.equal(socialBytes.readUInt32BE(20), 630);
  assert(socialBytes.length < 5 * 1024 * 1024);
  assert.equal(
    await page.locator(".work-note").count(),
    works.filter((work) => work.note).length,
  );
  for (const work of works) {
    const card = page.locator(`[data-work-card="${work.id}"]`);
    assert.equal(
      await card.locator(".work-description").textContent(),
      work.description,
    );
    const note = card.locator(".work-note");
    assert.equal(await note.count(), work.note ? 1 : 0);
    if (work.note) {
      assert.equal(await note.textContent(), work.note);
      assert.equal(await note.getAttribute("id"), `note-${work.id}`);
      assert(
        (
          await card.locator(".work-link").getAttribute("aria-describedby")
        ).includes(`note-${work.id}`),
      );
      const appearance = await note.evaluate((node) => {
        const description = node.previousElementSibling;
        const style = getComputedStyle(node);
        return {
          size: Number.parseFloat(style.fontSize),
          bodySize: Number.parseFloat(getComputedStyle(description).fontSize),
          weight: style.fontWeight,
          color: style.color,
          y: node.getBoundingClientRect().top,
          bodyBottom: description.getBoundingClientRect().bottom,
        };
      });
      assert(appearance.size < appearance.bodySize);
      assert.equal(appearance.weight, "400");
      assert.equal(appearance.color, "rgb(112, 102, 87)");
      assert(appearance.y >= appearance.bodyBottom - 2);
    }
    assert.equal(
      await card.getByRole("link", { name: work.name, exact: true }).count(),
      1,
    );
    assert.deepEqual(
      await card.locator("[data-work-tag]").allTextContents(),
      work.tags,
    );
    assert.deepEqual(
      await card
        .locator("[data-work-tag] .tag")
        .evaluateAll((badges) =>
          badges.map((badge) => getComputedStyle(badge).backgroundColor),
        ),
      work.tags.map((tag) =>
        workCategories.includes(tag)
          ? "rgb(241, 226, 195)"
          : "rgb(233, 240, 232)",
      ),
      `Category colors for ${work.id}`,
    );
    const date = card.locator(".work-publication time");
    const showsDate = work.tags.includes("記事") && work.publishedAt !== null;
    assert.equal(await date.count(), showsDate ? 1 : 0);
    if (showsDate) {
      assert.equal(await date.getAttribute("datetime"), work.publishedAt);
      assert.equal(
        await date.textContent(),
        new Intl.DateTimeFormat("ja-JP", {
          timeZone: "Asia/Tokyo",
          dateStyle: "long",
        }).format(new Date(work.publishedAt)),
      );
    }
    assert.equal(await card.locator(".card-bottom svg").count(), 1);
    assert(
      (await card.locator(".work-tags").boundingBox()).y >=
        (await card.locator(".work-heading").boundingBox()).y +
          (await card.locator(".work-heading").boundingBox()).height -
          1,
    );
  }
  checks.push(
    "Optional notes follow work data, sit below descriptions in one muted style, remain separate from tags and are included in link descriptions",
  );
  assert.equal(
    await page.locator("script").count(),
    1,
    "The homepage ships only the lightweight work tag filter",
  );
  assert.equal(
    await page.locator("script[data-work-filter-script]").count(),
    1,
  );
  assert.equal(
    await page.locator("[data-theme-switch], [data-theme-choice]").count(),
    0,
  );
  assert.equal(
    await page
      .locator(".tape")
      .evaluateAll((nodes) =>
        nodes.every(
          (node) => getComputedStyle(node).backgroundImage === "none",
        ),
      ),
    true,
    "Tape should have no highlight gradients",
  );
  await localLinksAndAssets();
  const brandSpriteResponse = await getLocalResource(
    new URL(`${base}article-icons.svg`, page.url()).href,
  );
  assert.equal(brandSpriteResponse.status(), 200);
  assert.match(
    brandSpriteResponse.headers()["content-type"],
    /image\/svg\+xml/,
  );
  const brandSprite = await brandSpriteResponse.text();
  const zennSource = await readFile(
    path.join(root, "assets/brand-sources/zenn.svg.txt"),
    "utf8",
  );
  const gistSource = await readFile(
    path.join(root, "assets/brand-sources/gist.svg.txt"),
    "utf8",
  );
  const normalizeMarkup = (value) =>
    value.replace(/\s+/g, " ").replace(/>\s+</g, "><").trim();
  assert(
    normalizeMarkup(brandSprite).includes(
      normalizeMarkup(zennSource.match(/<g fill="#3EA8FF">[\s\S]*?<\/g>/)[0]),
    ),
  );
  assert(
    normalizeMarkup(brandSprite).includes(
      normalizeMarkup(gistSource.match(/<path[\s\S]*?\/>/)[0]),
    ),
  );
  for (const work of works) {
    const icon = page.locator(`[data-work-card="${work.id}"] .work-icon`);
    const href = `${base}${work.icon.replace(/^\/+/, "")}`;
    if (!work.icon.includes("#")) {
      const img = icon.locator("img");
      assert.equal(await img.getAttribute("src"), href);
      assert.equal(await img.getAttribute("alt"), "");
      continue;
    }
    assert.equal(await icon.locator("svg").getAttribute("aria-hidden"), "true");
    const use = icon.locator("use");
    assert.equal(await use.getAttribute("href"), href);
    const bounds = await use.evaluate((node) => {
      const box = node.getBBox();
      return { width: box.width, height: box.height };
    });
    assert(
      bounds.width > 0 && bounds.height > 0,
      "Official service symbol must render",
    );
  }
  checks.push(
    "Article icons use local SVG symbols with the unchanged blue Zenn logo and black Octicons code paths",
  );
  const flowerResponse = await getLocalResource(
    new URL(`${base}hanamaru.svg`, main).href,
  );
  assert.equal(flowerResponse.status(), 200);
  assert.match(flowerResponse.headers()["content-type"], /image\/svg\+xml/);
  assert.equal(
    await flowerResponse.text(),
    await readFile(path.join(root, "public/hanamaru.svg"), "utf8"),
  );
  async function verifyRecommendations(label) {
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll(".work-recommendation use")).every(
        (node) => node.getBBox().width > 0,
      ),
    );
    assert.deepEqual(
      await page
        .locator("[data-work-recommended]")
        .evaluateAll((nodes) =>
          nodes.map(
            (node) => node.querySelector("[data-work-card]").dataset.workCard,
          ),
        ),
      expectedRecommended,
    );
    for (const id of expectedRecommended) {
      const card = page.locator(`[data-work-card="${id}"]`);
      const badge = card.locator(".work-recommendation");
      assert((await badge.textContent()).trim());
      assert(
        (await card.locator("a").getAttribute("aria-describedby")).includes(
          await badge.getAttribute("id"),
        ),
      );
      assert.equal(
        await badge.locator("svg").getAttribute("aria-hidden"),
        "true",
      );
      const markUse = badge.locator("svg use");
      assert.equal(await markUse.count(), 1);
      assert.equal(
        await markUse.getAttribute("href"),
        `${base}hanamaru.svg#hanamaru`,
      );
      const drawing = await markUse.evaluate((node) => {
        const box = node.getBBox();
        return { width: box.width, height: box.height };
      });
      assert(
        drawing.width > 0 && drawing.height > 0,
        "The external flower symbol renders",
      );
      const placement = await badge.evaluate((mark) => ({
        position: getComputedStyle(mark).position,
        anchorCard: mark.offsetParent === mark.closest("[data-work-card]"),
      }));
      assert.equal(placement.position, "absolute");
      assert(
        placement.anchorCard,
        `${label}: flower must be anchored to its paper card`,
      );
      const layers = await card.evaluate((node) => ({
        title: Number(getComputedStyle(node.querySelector("h2")).zIndex),
        flower: Number(
          getComputedStyle(node.querySelector(".work-recommendation")).zIndex,
        ),
      }));
      assert(
        layers.title > layers.flower,
        "Title text must paint above its flower",
      );
      const layout = await card.evaluate((node) => {
        const mark = node.querySelector(".work-recommendation");
        const title = node.querySelector("h2");
        const dimensions = () => ({
          titleHeight: title.offsetHeight,
          titleWidth: title.offsetWidth,
          availableTitleWidth: node.querySelector(".work-title").offsetWidth,
          titleRowHeight: node.querySelector(".work-title").offsetHeight,
          headingHeight: node.querySelector(".work-heading").offsetHeight,
          cardHeight: node.offsetHeight,
          tagsTop: node.querySelector(".work-tags").offsetTop,
        });
        const visible = dimensions();
        const previous = mark.getAttribute("style");
        mark.style.display = "none";
        const hidden = dimensions();
        if (previous === null) mark.removeAttribute("style");
        else mark.setAttribute("style", previous);
        return { visible, hidden };
      });
      assert.equal(
        layout.visible.titleWidth,
        layout.visible.availableTitleWidth,
        `${label}: flower must not reserve title width`,
      );
      assert.deepEqual(
        layout.visible,
        layout.hidden,
        `${label}: flower must not set title or card dimensions or change title wrapping`,
      );
      assert.equal(
        await badge.evaluate((node) => getComputedStyle(node).pointerEvents),
        "none",
      );
      const bounds = await badge.locator("svg").boundingBox();
      const outer = await card.boundingBox();
      assert(
        bounds.x >= outer.x + outer.width / 2,
        `${label}: badge must occupy the upper right`,
      );
      assert(bounds.y <= outer.y + outer.height / 4);
      for (const part of [
        card.locator("h2"),
        card.locator(".work-tags"),
        card.locator(".work-preview"),
        card.locator("..").locator(".work-pin"),
      ]) {
        const other = await part.boundingBox();
        assert(
          bounds.x + bounds.width <= other.x ||
            other.x + other.width <= bounds.x ||
            bounds.y + bounds.height <= other.y ||
            other.y + other.height <= bounds.y,
          `${label}: badge overlaps content`,
        );
      }
    }
    assert.equal(
      await page.locator(".work-recommendation").count(),
      expectedRecommended.length,
    );
  }
  await verifyRecommendations("Desktop");
  checks.push(
    "Recommended tools and articles use the shared flower SVG, sit at each paper's upper right without reserving title width or setting row height, paint below title text, preserve accessible descriptions and avoid tag/pin/preview overlap",
  );
  const frameMetrics = [];
  async function verifyImageFrames(label, target = page) {
    const metrics = await target
      .locator("[data-work-preview-frame]")
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const frame = getComputedStyle(node);
          const picture = node.querySelector("picture");
          const viewport = getComputedStyle(picture);
          const image = getComputedStyle(picture.querySelector("img"));
          return {
            id: node.dataset.workPreviewFrame,
            frameWidth: Number.parseFloat(frame.width),
            frameHeight: Number.parseFloat(frame.height),
            viewportWidth: Number.parseFloat(viewport.width),
            viewportHeight: Number.parseFloat(viewport.height),
            imageWidth: Number.parseFloat(image.width),
            imageHeight: Number.parseFloat(image.height),
            left: Number.parseFloat(image.left),
            top: Number.parseFloat(image.top),
          };
        }),
      );
    assert.equal(metrics.length, works.length);
    const heights = metrics.map((metric) => metric.frameHeight);
    assert(
      Math.max(...heights) - Math.min(...heights) < 0.1,
      `All image frames must have equal CSS heights at ${label}`,
    );
    for (const metric of metrics) {
      const preview = works.find((work) => work.id === metric.id).preview;
      const { crop } = preview;
      const ratio = crop.width / crop.height;
      const scale = metric.imageWidth / preview.width;
      assert(Math.abs(metric.frameWidth / metric.frameHeight - 2) < 0.001);
      assert(metric.viewportWidth <= metric.frameWidth + 0.1);
      assert(metric.viewportHeight <= metric.frameHeight + 0.1);
      assert(
        Math.abs(metric.viewportWidth / metric.viewportHeight - ratio) < 0.01,
      );
      assert(
        Math.abs(
          metric.imageWidth / metric.imageHeight -
            preview.width / preview.height,
        ) < 0.01,
      );
      const fittedWidth = Math.min(
        crop.width,
        metric.frameWidth,
        metric.frameHeight * ratio,
      );
      assert(
        Math.abs(metric.viewportWidth - fittedWidth) < 0.1,
        `${metric.id} at ${label}`,
      );
      assert(Math.abs(-metric.left / scale - crop.x) < 1);
      assert(Math.abs(-metric.top / scale - crop.y) < 1);
      assert(Math.abs(metric.viewportWidth / scale - crop.width) < 1);
      assert(Math.abs(metric.viewportHeight / scale - crop.height) < 1);
    }
    frameMetrics.push({ label, metrics });
  }
  for (const { preview } of works) {
    if (preview.png === "articles/screenshots/blue-archive-damage.png")
      assert.deepEqual(preview.crop, { x: 0, y: 360, width: 500, height: 340 });
  }
  await verifyImageFrames("desktop");
  checks.push(
    "All image frames have equal heights, preserve the configured crops and scaling, and retain the complete book title panel",
  );
  const imageMetrics = [];
  for (const work of works) {
    const picture = page.locator(`[data-work-preview="${work.id}"]`);
    const img = picture.locator("img");
    const state = await picture.evaluate((node) => ({
      firstChild: node.firstElementChild.tagName,
      type: node.firstElementChild.type,
      src: node.querySelector("img").currentSrc,
      width: node.querySelector("img").naturalWidth,
      height: node.querySelector("img").naturalHeight,
      displayedImageWidth: parseFloat(
        getComputedStyle(node.querySelector("img")).width,
      ),
    }));
    assert.equal(state.firstChild, "SOURCE");
    assert.equal(state.type, "image/avif");
    assert(new URL(state.src).pathname.endsWith(work.preview.avif));
    assert.equal(state.width, work.preview.width);
    assert.equal(state.height, work.preview.height);
    assert(
      state.displayedImageWidth <= state.width + 1,
      "Crop display must not enlarge beyond source pixels",
    );
    assert.equal(await img.getAttribute("width"), String(work.preview.width));
    assert.equal(await img.getAttribute("height"), String(work.preview.height));
    assert.equal(await img.getAttribute("alt"), work.preview.alt);
    assert.equal(await img.getAttribute("loading"), "lazy");
    const sourceResponse = await getLocalResource(state.src);
    assert.match(sourceResponse.headers()["content-type"], /image\/avif/);
    const formats = {};
    for (const format of ["png", "avif"]) {
      const relative = work.preview[format];
      const sourceBytes = await readFile(path.join(root, "public", relative));
      const builtBytes = await readFile(path.join(root, "dist", relative));
      assert(
        sourceBytes.equals(builtBytes),
        "Build must retain the exact requested image formats",
      );
      formats[format] = sourceBytes.length;
    }
    imageMetrics.push({
      id: work.id,
      width: state.width,
      height: state.height,
      crop: work.preview.crop,
      bytes: formats,
      selected: "avif",
    });
    await picture.screenshot({
      path: path.join(qa, `work-preview-${work.id}-desktop.png`),
    });
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await writeFile(
    path.join(qa, "work-image-results.json"),
    JSON.stringify(imageMetrics, null, 2),
  );
  checks.push(
    "All pictures select AVIF, reserve dimensions, retain exact PNG/AVIF bytes and avoid source-pixel enlargement",
  );
  await noOverflow("Desktop");
  await page.screenshot({
    path: path.join(qa, "home-desktop.png"),
    fullPage: true,
  });
  await page.screenshot({
    path: path.join(qa, "review-works-desktop.png"),
    fullPage: true,
  });

  const fallbackContext = await localContext({
    viewport: { width: 1440, height: 1000 },
  });
  const fallbackRequests = [];
  fallbackContext.on("request", (request) =>
    fallbackRequests.push(request.url()),
  );
  await fallbackContext.route(main, async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    const html = await response.text();
    return route.fulfill({
      response,
      body: html.replaceAll('type="image/avif"', 'type="image/x-unsupported"'),
    });
  });
  const fallbackPage = await fallbackContext.newPage();
  await fallbackPage.goto(main);
  await loadPreviewImages(fallbackPage);
  for (const work of works) {
    const img = fallbackPage.locator(`[data-work-preview="${work.id}"] img`);
    const state = await img.evaluate((node) => ({
      src: node.currentSrc,
      width: node.naturalWidth,
      height: node.naturalHeight,
    }));
    assert(new URL(state.src).pathname.endsWith(work.preview.png));
    assert.equal(state.width, work.preview.width);
    assert.equal(state.height, work.preview.height);
    assert.match(
      (await getLocalResource(state.src)).headers()["content-type"],
      /image\/png/,
    );
  }
  assert(
    !fallbackRequests.some((url) => new URL(url).pathname.endsWith(".avif")),
    "Unsupported AVIF source must fall back without requesting AVIF",
  );
  await fallbackPage.screenshot({
    path: path.join(qa, "tools-png-fallback-desktop.png"),
    fullPage: true,
  });
  await fallbackContext.close();
  checks.push(
    "All native picture fallbacks select and decode PNG when AVIF MIME support is unavailable",
  );
  const firstCard = await page.locator(".work-card").first().boundingBox();
  await page.screenshot({
    path: path.join(qa, "paper-flat-pin-detail.png"),
    clip: {
      x: firstCard.x - 12,
      y: firstCard.y - 18,
      width: firstCard.width + 24,
      height: firstCard.height + 36,
    },
  });

  const motionMetrics = [];
  const activeSways = (target) =>
    target
      .locator("[data-work-card]")
      .evaluateAll((cards) =>
        cards.reduce(
          (count, card) =>
            count +
            card
              .getAnimations()
              .filter(
                (animation) =>
                  animation.animationName === "work-card-sway" &&
                  animation.playState !== "finished",
              ).length,
          0,
        ),
      );
  async function observeCardSway(target, label) {
    await target.waitForFunction(() =>
      Array.from(document.querySelectorAll("[data-work-card]")).some((card) =>
        card
          .getAnimations()
          .some((animation) => animation.animationName === "work-card-sway"),
      ),
    );
    const observation = await target.evaluate(async () => {
      const card = Array.from(
        document.querySelectorAll("[data-work-card]"),
      ).find((node) => !node.closest("[data-work-item]").hidden);
      const item = card.closest("[data-work-item]");
      const pin = item.querySelector(".work-pin");
      // Observe the whole short cycle even when CI delays the browser round-trip.
      const sway = card
        .getAnimations()
        .find((animation) => animation.animationName === "work-card-sway");
      sway.currentTime = 0;
      const duration = sway.effect.getTiming().duration;
      const samples = [];
      const started = performance.now();
      for (;;) {
        const style = getComputedStyle(card);
        const matrix = new DOMMatrix(style.transform);
        const origin = style.transformOrigin.split(" ").map(Number.parseFloat);
        const pinBounds = pin.getBoundingClientRect();
        const itemBounds = item.getBoundingClientRect();
        const bottomBounds = card
          .querySelector(".card-bottom")
          .getBoundingClientRect();
        const animation = card
          .getAnimations()
          .find((value) => value.animationName === "work-card-sway");
        samples.push({
          elapsed: performance.now() - started,
          angle: (Math.atan2(matrix.b, matrix.a) * 180) / Math.PI,
          animationTime: animation?.currentTime ?? null,
          pinX: pinBounds.x + pinBounds.width / 2,
          pinY: pinBounds.y + pinBounds.height / 2,
          pivotX: itemBounds.x + card.offsetLeft + origin[0],
          pivotY: itemBounds.y + card.offsetTop + origin[1],
          bottomX: bottomBounds.x + bottomBounds.width / 2,
          staticRotate: style.rotate,
        });
        if (!animation) break;
        if (performance.now() - started > duration * 3)
          throw new Error("Paper sway did not settle");
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      return { samples, duration };
    });
    const { samples, duration } = observation;
    assert.equal(duration, 1000, `${label}: relaxed cycle duration`);
    assert(
      Math.abs(Math.abs(samples[0].angle) - 0.85) < 0.001,
      `${label}: starts from a side`,
    );
    const pinsX = samples.map((sample) => sample.pinX);
    const pinsY = samples.map((sample) => sample.pinY);
    const angles = samples.map((sample) => Math.abs(sample.angle));
    assert(
      Math.max(...pinsX) - Math.min(...pinsX) < 0.1,
      `${label}: pin horizontal movement`,
    );
    assert(
      Math.max(...pinsY) - Math.min(...pinsY) < 0.1,
      `${label}: pin vertical movement`,
    );
    assert(
      samples.every(
        (sample) =>
          Math.hypot(sample.pivotX - sample.pinX, sample.pivotY - sample.pinY) <
          0.15,
      ),
      `${label}: paper must rotate around pin center`,
    );
    assert(
      Math.max(...angles) > 0.25 && Math.max(...angles) <= 0.86,
      `${label}: subtle visible amplitude`,
    );
    assert(
      samples.some((sample) => sample.angle > 0.1) &&
        samples.some((sample) => sample.angle < -0.1),
      `${label}: paper must swing both ways`,
    );
    assert(
      new Set(samples.map((sample) => sample.staticRotate)).size === 1,
      `${label}: static tilt must be preserved`,
    );
    const early = samples
      .filter(
        (sample) =>
          sample.animationTime !== null &&
          sample.animationTime < duration * 0.5,
      )
      .map((sample) => Math.abs(sample.angle));
    const late = samples
      .filter(
        (sample) =>
          sample.animationTime !== null &&
          sample.animationTime > duration * 0.6,
      )
      .map((sample) => Math.abs(sample.angle));
    assert(
      early.length &&
        late.length &&
        Math.max(...late) < Math.max(...early) * 0.7,
      `${label}: late sway must decay`,
    );
    assert(
      Math.abs(samples.at(-1).angle) < 0.001,
      `${label}: final animated rotation must be zero`,
    );
    assert.equal(await activeSways(target), 0);
    const result = {
      label,
      duration,
      samples,
      maximumAngle: Math.max(...angles),
      pinDrift: Math.max(
        Math.max(...pinsX) - Math.min(...pinsX),
        Math.max(...pinsY) - Math.min(...pinsY),
      ),
    };
    motionMetrics.push(result);
  }

  await page.emulateMedia({ reducedMotion: "no-preference" });
  assert.equal(
    await activeSways(page),
    0,
    "Initial load and preference changes must not start card sway",
  );
  assert.equal(await page.locator(".work-swing-start").count(), 0);
  assert.equal(await page.locator(".work-card > .pin").count(), 0);
  assert.equal(
    await page.locator("[data-work-item] > .work-pin").count(),
    works.length,
  );
  checks.push(
    "Initial load has no sway; each pin is a stationary sibling of its paper card",
  );
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(main);
    const startAngles = await page.evaluate(() => {
      const sort = document.querySelector("[data-work-sort]");
      sort.click();
      return Array.from(document.querySelectorAll(".work-card"), (card) => {
        const matrix = new DOMMatrix(getComputedStyle(card).transform);
        return (Math.atan2(matrix.b, matrix.a) * 180) / Math.PI;
      });
    });
    assert(
      startAngles.every((angle) => Math.abs(Math.abs(angle) - 0.85) < 0.001),
      "The starting tilt must be set before any paint",
    );
    assert(
      startAngles.every(
        (angle, index) => Math.sign(angle) === (index % 2 ? -1 : 1),
      ),
      "Starting sides alternate in display order",
    );
    await observeCardSway(page, `Sway ${width}px`);
    motionMetrics.at(-1).startAngles = startAngles;
    await noOverflow(`Settled sway ${width}px`);
    checks.push(
      `${width}px paper sway follows a fixed pin center, retains static tilt, changes direction, decays and fully settles`,
    );
  }

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${contentSite}qa-work-order/`);
  await page.evaluate(() => {
    const root = document.querySelector("[data-work-filter]");
    const article = root.querySelector('[data-work-tag="記事"]');
    const sort = root.querySelector("[data-work-sort]");
    const clear = root.querySelector("[data-clear-work-filter]");
    for (let index = 0; index < 30; index++) {
      article.click();
      sort.click();
      clear.click();
    }
    clear.click();
    root.querySelector('[data-work="equal-jst-first"]').focus();
    article.click();
    while (sort.dataset.workSortOrder !== "oldest") sort.click();
  });
  await page.waitForFunction(
    () => document.querySelectorAll(".work-card.work-swing").length === 4,
  );
  assert.deepEqual(
    await page
      .locator(".work-card:visible")
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.workCard)),
    ["older", "between-equals", "same-day-newer", "unknown-first"],
  );
  assert.deepEqual(
    await page
      .locator("[data-work-card]")
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.workCard)),
    fixtureOrders.oldest,
  );
  assert.equal(
    await page.locator('[data-work-tag="記事"][aria-pressed="true"]').count(),
    4,
  );
  assert.equal(
    await page.locator("[data-work-sort]").getAttribute("data-work-sort-order"),
    "oldest",
  );
  assert.equal(
    await page
      .locator("[data-clear-work-filter]")
      .evaluate((node) => node === document.activeElement),
    true,
    "Focus must leave a newly hidden card",
  );
  assert.equal(
    await page
      .locator("[data-work-item][hidden] :is(.work-swing, .work-swing-start)")
      .count(),
    0,
  );
  await observeCardSway(page, "Rapid filter/sort/clear");
  assert.deepEqual(
    await page
      .locator(".work-card:visible")
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.workCard)),
    ["older", "between-equals", "same-day-newer", "unknown-first"],
  );
  checks.push(
    "Rapid filter/sort/clear is coalesced, preserves final DOM/tag/sort state, leaves hidden cards without animation and restores visible focus",
  );

  await page.locator("[data-clear-work-filter]").click();
  await page.waitForFunction(() =>
    document
      .querySelector(".work-card")
      .getAnimations()
      .some((animation) => animation.animationName === "work-card-sway"),
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(
    () => !document.querySelector(".work-swing, .work-swing-start"),
  );
  assert.equal(await activeSways(page), 0);
  await setWorkOrder(page, "newest");
  await page.locator('[data-work-tag="記事"]').first().click();
  await page.locator("[data-clear-work-filter]").click();
  assert.equal(await activeSways(page), 0);
  assert.equal(await page.locator(".work-swing").count(), 0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  assert.equal(
    await activeSways(page),
    0,
    "Changing the preference back must not replay old motion",
  );
  checks.push(
    "Reduced motion immediately stops active sway, disables subsequent switches and does not replay motion when the preference changes back",
  );
  // Read the starting transform synchronously, before the first animation frame.
  await page.goto(main);
  for (const tag of Object.keys(expectedTagMatches)) {
    const angles = await page.evaluate((tag) => {
      const button = Array.from(
        document.querySelectorAll("[data-work-tag]"),
      ).find((button) => button.dataset.workTag === tag);
      button.click();
      const starts = Array.from(
        document.querySelectorAll("[data-work-item]:not([hidden]) .work-card"),
        (card) => Math.sign(new DOMMatrix(getComputedStyle(card).transform).b),
      );
      button.click();
      return starts;
    }, tag);
    assert.deepEqual(
      angles,
      angles.map((_, i) => (i % 2 ? -1 : 1)),
    );
  }
  await page.waitForFunction(
    () => !document.querySelector(".work-swing, .work-swing-start"),
  );
  for (const specialMedia of [{ media: "print" }, { forcedColors: "active" }]) {
    await page.emulateMedia(specialMedia);
    await page.emulateMedia({ media: "screen", forcedColors: "none" });
    assert.equal(
      await activeSways(page),
      0,
      "Returning to screen must not replay a finished sway",
    );
    await page.locator("[data-work-sort]").click();
    await page.emulateMedia(specialMedia);
    await page.waitForFunction(
      () => !document.querySelector(".work-swing, .work-swing-start"),
    );
    await page.locator("[data-work-sort]").evaluate((button) => button.click());
    assert.equal(
      await page.locator(".work-swing, .work-swing-start").count(),
      0,
    );
    await page.emulateMedia({ media: "screen", forcedColors: "none" });
    assert.equal(
      await activeSways(page),
      0,
      "Interrupted sway must stay stopped",
    );
  }
  checks.push(
    "Filtered cards alternate their initial tilt; print and forced colors stop motion without replay",
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(main);
  await loadPreviewImages();
  // Firefox 159 can crash if axe scans the document used for the card checks.
  await audit("Desktop homepage");

  await page.keyboard.press("Tab");
  assert(
    await page
      .locator(".skip-link")
      .evaluate((node) => node === document.activeElement),
  );
  await page.keyboard.press("Enter");
  assert(
    await page
      .locator("main")
      .evaluate((node) => node === document.activeElement),
  );
  await page.keyboard.press("Tab");
  const initialSort = page.locator("[data-work-sort]");
  const initialSortName = await initialSort.evaluate((node) => {
    const clone = node.cloneNode(true);
    for (const decoration of clone.querySelectorAll('[aria-hidden="true"]'))
      decoration.remove();
    return clone.textContent.replace(/\s+/g, " ").trim();
  });
  assert.equal(await initialSort.evaluate((node) => node.tagName), "BUTTON");
  assert.equal(await initialSort.getAttribute("type"), "button");
  const orderLabels = JSON.parse(
    await initialSort.getAttribute("data-work-sort-labels"),
  );
  assert.deepEqual(Object.keys(orderLabels), orderModes);
  assert.equal(await initialSort.getAttribute("aria-pressed"), null);
  const sortAppearance = await initialSort.evaluate((node) => {
    const label = node.querySelector("[data-work-sort-label]");
    const symbol = node.querySelector(".work-sort-symbol");
    return {
      underline: getComputedStyle(label).borderBlockEndStyle,
      underlineWidth: parseFloat(getComputedStyle(label).borderBlockEndWidth),
      icon: symbol.textContent.trim(),
      iconHidden: symbol.getAttribute("aria-hidden"),
      iconPosition: getComputedStyle(symbol).position,
    };
  });
  assert.equal(sortAppearance.underline, "dotted");
  assert(sortAppearance.underlineWidth >= 1);
  assert(sortAppearance.icon);
  assert.equal(sortAppearance.iconHidden, "true");
  assert.equal(sortAppearance.iconPosition, "static");
  assert(initialSortName?.trim());
  assert(await initialSort.evaluate((node) => node === document.activeElement));
  assert.equal(
    await initialSort.getAttribute("data-work-sort-order"),
    "recommended",
  );
  const initialSortLabel = await initialSort
    .locator("[data-work-sort-label]")
    .textContent();
  assert.equal(initialSortLabel, orderLabels.recommended);
  assert(initialSortLabel.trim());
  assert.notEqual(
    await initialSort.evaluate((node) => getComputedStyle(node).outlineStyle),
    "none",
  );
  assert((await initialSort.boundingBox()).height >= 44);
  for (let round = 0; round < 2; round++) {
    for (const mode of ["newest", "oldest", "recommended"]) {
      await initialSort.click();
      await assertWorkOrder(page, mode);
      assert.deepEqual(await visibleWorkIds(), expectedOrders[mode]);
      assert(
        await initialSort.evaluate((node) => node === document.activeElement),
      );
    }
  }
  assert.equal(
    await page.getByRole("button", { name: initialSortLabel }).count(),
    1,
  );
  for (const id of expectedWorks) {
    await page.keyboard.press("Tab");
    const focus = await page.evaluate(() => ({
      id: document.activeElement?.getAttribute("data-work"),
      outline: getComputedStyle(document.activeElement, "::after").outlineStyle,
    }));
    assert.equal(focus.id, id, "Work cards must follow visual keyboard order");
    assert.notEqual(focus.outline, "none");
    for (const tag of works.find((work) => work.id === id).tags) {
      await page.keyboard.press("Tab");
      const tagFocus = await page.evaluate(() => ({
        tag: document.activeElement?.getAttribute("data-work-tag"),
        outline: getComputedStyle(document.activeElement).outlineStyle,
      }));
      assert.equal(
        tagFocus.tag,
        tag,
        "Tags follow their own card link in keyboard order",
      );
      assert.notEqual(tagFocus.outline, "none");
    }
  }
  checks.push(
    "Skip link, card links, classification tags, keyboard order and visible focus passed",
  );

  async function visibleWorkIds(target = page) {
    return target
      .locator(".work-card:visible")
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.workCard));
  }
  const beforeTagInteractionUrl = page.url();
  const sampleWork =
    recommended.find((work) => work.tags.length > 1) ??
    recommended.find((work) => work.tags.length);
  if (sampleWork) {
    const [first, second] = sampleWork.tags;
    const card = page.locator(`[data-work-card="${sampleWork.id}"]`);
    const firstButton = tagButton(card, first);
    await firstButton.focus();
    await page.keyboard.press("Space");
    assert.deepEqual(await visibleWorkIds(), expectedTagMatches[first]);
    assert.equal(
      await page.locator('[data-work-tag][aria-pressed="true"]').count(),
      expectedTagMatches[first].length,
    );
    assert(
      (await page.locator("[data-work-announcement]").textContent()).includes(
        `${expectedTagMatches[first].length}件`,
      ),
    );
    assert.equal(page.url(), beforeTagInteractionUrl);
    const trigger = second ? tagButton(card, second) : firstButton;
    if (second) {
      await trigger.focus();
      await page.keyboard.press("Enter");
      assert.deepEqual(await visibleWorkIds(), expectedTagMatches[second]);
      assert.equal(await firstButton.getAttribute("aria-pressed"), "false");
    }
    await audit("Work category selection");
    await page.locator("[data-clear-work-filter]").click();
    assert.deepEqual(await visibleWorkIds(), expectedWorks);
    assert(await trigger.evaluate((node) => node === document.activeElement));
    assert.equal(
      await page.locator('[data-work-tag][aria-pressed="true"]').count(),
      0,
    );
    assert(!(await page.locator("[data-work-filter-status]").isVisible()));
  }
  for (const [tag, ids] of Object.entries(expectedTagMatches)) {
    const button = tagButton(page, tag);
    await button.focus();
    await page.keyboard.press("Enter");
    assert.deepEqual(
      await visibleWorkIds(),
      ids,
      `Unexpected matches for ${tag}`,
    );
    assert.equal(
      await page.locator('[data-work-tag][aria-pressed="true"]').count(),
      ids.length,
    );
    assert.equal(page.url(), beforeTagInteractionUrl);
    if (tag === "記事") await audit("External article category selection");
    await button.click();
    assert.deepEqual(await visibleWorkIds(), expectedWorks);
    assert(!(await page.locator("[data-work-filter-status]").isVisible()));
  }
  checks.push(
    "All classifications filter the catalog, toggle, clear and restore focus without navigation",
  );

  const sortButton = initialSort;
  const domWorkIds = (target) =>
    target
      .locator("[data-work-card]")
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.workCard));
  await sortButton.focus();
  const previousAnnouncement = await page
    .locator("[data-work-announcement]")
    .textContent();
  await page.keyboard.press("Enter");
  await assertWorkOrder(page, "newest");
  assert.deepEqual(await domWorkIds(page), newestWorks);
  assert(await sortButton.evaluate((node) => node === document.activeElement));
  await page.keyboard.press("Space");
  await assertWorkOrder(page, "oldest");
  assert(await sortButton.evaluate((node) => node === document.activeElement));
  assert.equal(await sortButton.getAttribute("data-work-sort-order"), "oldest");
  assert.deepEqual(await domWorkIds(page), oldestWorks);
  assert.deepEqual(await visibleWorkIds(), oldestWorks);
  const announcement = page.locator("[data-work-announcement]");
  assert.equal(await announcement.getAttribute("role"), "status");
  assert.equal(await announcement.getAttribute("aria-live"), "polite");
  assert.notEqual(await announcement.textContent(), previousAnnouncement);
  assert.equal(page.url(), beforeTagInteractionUrl);
  for (const id of oldestWorks) {
    await page.keyboard.press("Tab");
    assert.equal(
      await page.evaluate(() =>
        document.activeElement?.getAttribute("data-work"),
      ),
      id,
    );
    for (const tag of works.find((work) => work.id === id).tags) {
      await page.keyboard.press("Tab");
      assert.equal(
        await page.evaluate(() =>
          document.activeElement?.getAttribute("data-work-tag"),
        ),
        tag,
      );
    }
  }
  await sortButton.focus();
  await page.keyboard.press("Enter");
  await assertWorkOrder(page, "recommended");
  assert.equal(
    await sortButton.getAttribute("data-work-sort-order"),
    "recommended",
  );
  assert.deepEqual(await domWorkIds(page), expectedWorks);
  assert.equal(
    await sortButton.locator("[data-work-sort-label]").textContent(),
    initialSortLabel,
  );
  await page.keyboard.press("Space");
  await assertWorkOrder(page, "newest");
  assert.equal(await sortButton.getAttribute("data-work-sort-order"), "newest");
  assert.deepEqual(await domWorkIds(page), newestWorks);
  await setWorkOrder(page, "oldest");
  await loadPreviewImages();
  await page.screenshot({
    path: path.join(qa, "review-works-oldest-desktop.png"),
    fullPage: true,
  });
  await audit("Oldest-first work order");
  checks.push(
    "Sort button cycles recommendations, newest and oldest with repeated clicks, Enter and Space; its underlined label and icon remain accessible and focus follows visual DOM order",
  );

  for (const [tag, ids] of Object.entries(expectedTagMatches)) {
    const button = tagButton(page, tag);
    await button.click();
    for (const mode of ["recommended", "newest", "oldest"]) {
      await setWorkOrder(page, mode);
      assert.deepEqual(
        await visibleWorkIds(),
        expectedOrders[mode].filter((id) => ids.includes(id)),
      );
      assert.equal(await button.getAttribute("aria-pressed"), "true");
    }
    if (tag === "記事") {
      await loadPreviewImages();
      await page.screenshot({
        path: path.join(qa, "review-works-oldest-articles-desktop.png"),
        fullPage: true,
      });
    }
    await page.locator("[data-clear-work-filter]").click();
    assert.deepEqual(await visibleWorkIds(), oldestWorks);
    assert.equal(
      await sortButton.getAttribute("data-work-sort-order"),
      "oldest",
    );
  }
  await page.reload();
  assert.deepEqual(await visibleWorkIds(), expectedWorks);
  assert.equal(
    await sortButton.getAttribute("data-work-sort-order"),
    "recommended",
  );
  checks.push(
    "All tags preserve their filter across all three modes; clear preserves order and reload restores recommendations",
  );

  const fixturePage = await context.newPage();
  await fixturePage.goto(`${contentSite}qa-work-order/`);
  assert.deepEqual(await domWorkIds(fixturePage), fixtureOrders.recommended);
  for (const mode of ["newest", "oldest", "recommended"]) {
    await setWorkOrder(fixturePage, mode);
    assert.deepEqual(await domWorkIds(fixturePage), fixtureOrders[mode]);
  }
  await tagButton(fixturePage, "記事").click();
  await setWorkOrder(fixturePage, "oldest");
  assert.deepEqual(await visibleWorkIds(fixturePage), [
    "older",
    "between-equals",
    "same-day-newer",
    "unknown-first",
  ]);
  await fixturePage.locator("[data-clear-work-filter]").click();
  assert.deepEqual(await visibleWorkIds(fixturePage), fixtureOrders.oldest);
  await fixturePage.close();
  checks.push(
    "Eight fixture cards render and sort by full timestamps, retain input order for equal instants across time zones and keep unknown dates last in both directions",
  );

  const socials = page.locator(".social-links a");
  await checkSocialIcons(page);
  assert.equal(await socials.count(), 2);
  assert.deepEqual(
    await socials.evaluateAll((nodes) => nodes.map((node) => node.href)),
    ["https://x.com/1m_lcei", "https://github.com/1m-lcei"],
  );

  for (const [index, id] of ["x", "github"].entries()) {
    assert((await socials.nth(index).getAttribute("aria-label"))?.trim());
    assert.equal(
      await socials.nth(index).locator("svg use").getAttribute("href"),
      `${base}social-icons.svg#${id}`,
    );
    assert((await socials.nth(index).boundingBox()).height >= 44);
  }
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll(".social-link use")).every(
      (node) => node.getBBox().width > 0,
    ),
  );
  assert.equal(await page.locator(".site-footer p").count(), 0);
  checks.push(
    "Verified X/GitHub profile destinations and accessible icon links render through local SVG symbols and use",
  );

  const navigationContext = await localContext({
    viewport: { width: 1440, height: 1000 },
  });
  const destinations = new Set(
    works.map(({ href }) => {
      const url = new URL(href);
      url.hash = "";
      return url.href;
    }),
  );
  await navigationContext.route("**/*", (route) => {
    const request = route.request();
    if (request.isNavigationRequest() && destinations.has(request.url()))
      return route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<h1 data-test-destination>Local test destination</h1>",
      });
    return route.fallback();
  });
  const navigationPage = await navigationContext.newPage();
  for (const work of works) {
    await navigationPage.goto(main);
    await navigationPage
      .locator(`[data-work-card="${work.id}"] .work-preview`)
      .scrollIntoViewIfNeeded();
    const preview = await navigationPage
      .locator(`[data-work-card="${work.id}"] .work-preview`)
      .boundingBox();
    await navigationPage.mouse.click(
      preview.x + preview.width / 2,
      preview.y + preview.height / 2,
    );
    const atDestination = (url) => url.href === new URL(work.href).href;
    await navigationPage.waitForURL(atDestination);
    assert(await navigationPage.locator("[data-test-destination]").isVisible());
    await navigationPage.goto(main);
    await navigationPage.locator(`[data-work="${work.id}"]`).focus();
    await navigationPage.keyboard.press("Enter");
    await navigationPage.waitForURL(atDestination);
  }
  await navigationContext.close();
  checks.push(
    "The entire card and keyboard Enter navigate to each configured work URL using mocked destinations; no public work is fetched",
  );

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(main);
    if (width === 390) await recordInitialLoad();
    await noOverflow(`Mobile ${width}`);
    await verifyImageFrames(`mobile ${width}`);
    await verifyRecommendations(`mobile ${width}`);
    await loadPreviewImages();
    await page.screenshot({
      path: path.join(qa, `review-recommended-mobile-${width}.png`),
      fullPage: true,
    });
    const mobileSort = page.locator("[data-work-sort]");
    assert((await mobileSort.boundingBox()).height >= 44);
    await setWorkOrder(page, "oldest");
    assert.deepEqual(await visibleWorkIds(), oldestWorks);
    await noOverflow(`Oldest mobile ${width}`);
    await loadPreviewImages();
    await page.screenshot({
      path: path.join(qa, `review-works-oldest-mobile-${width}.png`),
      fullPage: true,
    });
    if (sampleTag) {
      await tagButton(page, sampleTag).click();
      assert.deepEqual(
        await visibleWorkIds(),
        matchedInOrder(sampleTag, "oldest"),
      );
      if (width === 390) {
        await audit("Oldest tag filter on mobile");
        await page.screenshot({
          path: path.join(qa, "review-works-oldest-articles-mobile.png"),
          fullPage: true,
        });
      }
      await setWorkOrder(page, "newest");
      assert.deepEqual(
        await visibleWorkIds(),
        matchedInOrder(sampleTag, "newest"),
      );
      await page.locator("[data-clear-work-filter]").click();
    } else {
      await setWorkOrder(page, "newest");
    }
    assert.deepEqual(await visibleWorkIds(), newestWorks);
    await setWorkOrder(page, "recommended");
    assert.deepEqual(await visibleWorkIds(), expectedWorks);
    const cards = await page.locator("[data-work-item]").all();
    const positions = await Promise.all(
      cards.map((card) => card.boundingBox()),
    );
    assert(
      positions.every((box) => Math.abs(box.x - positions[0].x) < 1),
      "Mobile cards should form one column",
    );
    await page.goto(`${main}articles/`);
    assert(new URL(page.url()).pathname.endsWith("/articles/"));
    await assertArticleList(page, productionArticlePaths);
    await noOverflow(`Production article list at ${width}px`);
    await localLinksAndAssets();
    await page.goto(main);
    await loadPreviewImages();
    await page.screenshot({
      path: path.join(qa, `review-works-mobile-${width}.png`),
      fullPage: true,
    });
    if (width === 390) {
      await audit("Mobile homepage");
      await page.screenshot({
        path: path.join(qa, "home-mobile.png"),
        fullPage: true,
      });
      await page.screenshot({
        path: path.join(qa, "review-works-mobile.png"),
        fullPage: true,
      });
      for (const work of works) {
        await page.locator(`[data-work-preview="${work.id}"]`).screenshot({
          path: path.join(qa, `work-preview-${work.id}-mobile.png`),
        });
      }
      await page.evaluate(() => window.scrollTo(0, 0));
    }
  }
  await writeFile(
    path.join(qa, "work-frame-results.json"),
    JSON.stringify(frameMetrics, null, 2),
  );
  checks.push("320px and 390px layout and navigation passed");

  await checkTagFocus(page, recommended);
  checks.push("Keyboard tag reset keeps focus in view on mobile and desktop");
  await page.goto(main);
  await loadPreviewImages();
  await checkLargeText(page, qa);
  checks.push("200% text resizing passed at five widths from 320px to 1280px");
  await page.goto(main);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await loadPreviewImages();
  await audit("Light homepage on dark OS");
  await page.screenshot({
    path: path.join(qa, "home-light-dark-os.png"),
    fullPage: true,
  });
  await page.emulateMedia({ colorScheme: "light", forcedColors: "active" });
  await noOverflow("Forced colors");
  await page.goto(`${contentSite}qa-work-order/`);
  const forcedColorTag = page.locator("[data-work-tag]").first();
  const tagOutline = () =>
    forcedColorTag
      .locator(".tag")
      .evaluate((tag) => getComputedStyle(tag).outlineStyle);
  const unselectedOutline = await tagOutline();
  await forcedColorTag.click();
  await forcedColorTag.blur();
  assert.notEqual(await tagOutline(), "none");
  assert.notEqual(await tagOutline(), unselectedOutline);
  await forcedColorTag.click();
  assert.equal(await tagOutline(), unselectedOutline);
  checks.push(
    "Fixed light display on dark OS, reduced motion and forced colors checked",
  );
  await page.emulateMedia({ forcedColors: "none" });

  async function visibleArticlePaths(target = page) {
    return target
      .locator("[data-article-list] a:visible")
      .evaluateAll((nodes) => nodes.map((node) => new URL(node.href).pathname));
  }

  async function assertArticleList(target, expectedPaths) {
    assert.deepEqual(await visibleArticlePaths(target), expectedPaths);
    assert.equal(
      await target.locator("[data-empty-articles]").isVisible(),
      expectedPaths.length === 0,
    );
  }

  await page.goto(`${main}articles/`);
  await assertArticleList(page, productionArticlePaths);
  assert.equal(await page.locator(".preview-notice").count(), 0);
  const productionTags = [
    ...new Set(productionArticles.flatMap(({ tags }) => tags)),
  ].sort((a, b) => a.localeCompare(b, "ja"));
  assert.deepEqual(
    await page
      .locator("[data-article-tag]")
      .evaluateAll((buttons) =>
        buttons.map((button) => button.dataset.articleTag),
      ),
    productionTags.length > 0 ? ["", ...productionTags] : [],
  );
  await localLinksAndAssets();
  await audit("Production article list");
  for (const href of productionArticlePaths) {
    const response = await page.goto(new URL(href, main).href);
    assert.equal(response.status(), 200, href);
    await localLinksAndAssets();
  }
  if (productionArticlePaths.length)
    checks.push("Production article links, anchors and images resolve locally");

  await page.goto(`${emptySite}articles/`);
  await assertArticleList(page, []);
  assert.equal(
    await page
      .locator(
        "[data-article-list], [data-article-filter], [data-article-filter-script]",
      )
      .count(),
    0,
  );
  await localLinksAndAssets();
  await audit("Empty article list");

  await page.goto(contentSite);
  await loadPreviewImages();
  assert.equal(
    await page
      .locator(
        "[data-article-list], [data-article-filter], [data-empty-articles]",
      )
      .count(),
    0,
  );

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${contentSite}articles/`);
  await loadPreviewImages();
  assert(await page.locator(".preview-notice").isVisible());
  await assertArticleList(page, sampleArticlePaths);
  assert(!(await page.content()).includes("DRAFT_SENTINEL"));
  assert.equal(
    await page.locator("[data-article-tag]").count(),
    4,
    "Duplicate Markdown tags must become one option",
  );
  assert.equal(
    await page.locator("script[data-article-filter-script]").count(),
    1,
  );
  checks.push(
    "Isolated article fixtures cover the empty state, publication order and draft exclusion",
  );
  await noOverflow("Preview desktop");
  await audit("Preview article list with tag controls");
  await page.screenshot({
    path: path.join(qa, "review-preview-desktop.png"),
    fullPage: true,
  });
  const notesTag = page.locator('[data-article-tag="制作ノート"]');
  await notesTag.focus();
  assert.notEqual(
    await notesTag.evaluate((node) => getComputedStyle(node).outlineStyle),
    "none",
  );
  await page.keyboard.press("Space");
  assert.deepEqual(await visibleArticlePaths(), [
    `${base}articles/qa-newer/`,
    `${base}articles/qa-archive/`,
  ]);
  assert.equal(
    await page.locator('[data-article-tag][aria-pressed="true"]').count(),
    1,
  );
  assert.equal(await notesTag.getAttribute("aria-pressed"), "true");
  assert.equal(new URL(page.url()).searchParams.get("tag"), "制作ノート");
  await page.locator('[data-article-tag="道具のメモ"]').click();
  assert.deepEqual(await visibleArticlePaths(), [
    `${base}articles/qa-newer/`,
    `${base}articles/qa-tools/`,
  ]);
  await page.locator('[data-article-tag=""]').focus();
  await page.keyboard.press("Enter");
  await assertArticleList(page, sampleArticlePaths);
  assert.equal(new URL(page.url()).searchParams.has("tag"), false);
  checks.push(
    "Markdown tag deduplication, single selection, keyboard Space/Enter, older matches and reset passed on the retained article list",
  );
  const unfilteredPaths = await visibleArticlePaths();
  await notesTag.click();
  await notesTag.press("Enter");
  assert.deepEqual(await visibleArticlePaths(), unfilteredPaths);
  assert.equal(await notesTag.getAttribute("aria-pressed"), "false");
  assert.equal(
    await page.locator('[data-article-tag=""]').getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(new URL(page.url()).searchParams.has("tag"), false);
  await page.goto(
    `${contentSite}articles/?tag=${encodeURIComponent("見つからないタグ")}`,
  );
  assert.equal((await visibleArticlePaths()).length, 0);
  assert(await page.locator("[data-filter-empty]").isVisible());
  assert.match(await page.locator("[data-filter-status]").textContent(), /0件/);
  await audit("Zero matching articles");
  await page.locator("[data-clear-filter]").click();
  await assertArticleList(page, sampleArticlePaths);
  assert.equal(
    await page.locator('[data-article-tag=""]').getAttribute("aria-pressed"),
    "true",
  );
  checks.push(
    "Unknown tag URL shows a clear zero-result state; reset restores all articles",
  );
  await page.goto(
    `${contentSite}articles/?tag=${encodeURIComponent("制作ノート")}`,
  );
  assert.deepEqual(await visibleArticlePaths(), [
    `${base}articles/qa-newer/`,
    `${base}articles/qa-archive/`,
  ]);
  await page.reload();
  assert.equal((await visibleArticlePaths()).length, 2);
  await page.locator('[data-article-tag=""]').click();
  await assertArticleList(page, sampleArticlePaths);
  await audit("Article list tag controls");
  checks.push(
    "Article list filters all articles and restores the full list on reset; selected URL survives reload",
  );
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${contentSite}articles/`);
    await noOverflow(`Preview mobile ${width}`);
    for (const button of await page.locator("[data-article-tag]").all()) {
      assert((await button.boundingBox()).height >= 44);
    }
    if (width === 390) {
      await audit("Preview mobile with tags");
      await page.screenshot({
        path: path.join(qa, "review-preview-mobile.png"),
        fullPage: true,
      });
    }
  }
  checks.push("390px and 320px preview layout and 44px tag targets passed");

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${contentSite}articles/qa-newer/`);
  assert.equal(await page.evaluate(() => window.innerWidth), 1440);
  assert.equal(await page.locator(".prose h2").count(), 2);
  assert.equal(await page.locator(".prose pre").count(), 1);
  assert.equal(await page.locator(".prose table").count(), 1);
  await localLinksAndAssets();
  await noOverflow("Article desktop");
  await audit("Markdown article");
  await page.screenshot({
    path: path.join(qa, "article-fixture-desktop.png"),
    fullPage: true,
  });
  await page.emulateMedia({ colorScheme: "dark" });
  await audit("Light Markdown article on dark OS");
  await page.screenshot({
    path: path.join(qa, "article-fixture-light-dark-os.png"),
    fullPage: true,
  });
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => window.innerWidth), 390);
  await noOverflow("Article mobile");
  await audit("Mobile Markdown article");
  await page.screenshot({
    path: path.join(qa, "article-fixture-mobile.png"),
    fullPage: true,
  });
  await page.locator(".prose a").click();
  assert(new URL(page.url()).pathname.endsWith("/qa-older/"));
  assert((await page.locator("main h1").textContent()).includes("< と &"));
  await page.locator(".article-navigation a").click();
  assert(new URL(page.url()).pathname.endsWith("/articles/"));
  checks.push(
    "Markdown headings, code, table, escaping and article navigation passed",
  );

  for (const slug of ["qa-hidden", "qa-default-draft", "missing-article"]) {
    const response = await page.goto(`${contentSite}articles/${slug}/`);
    assert.equal(
      response.status(),
      404,
      `Unpublished or missing article should be 404: ${slug}`,
    );
    assert.equal(
      await page.locator("meta[name='robots']").getAttribute("content"),
      "noindex",
    );
    assert(!(await page.content()).includes("HIDDEN_BODY_SENTINEL"));
    await localLinksAndAssets();
  }
  await audit("404 page");
  await page.screenshot({
    path: path.join(qa, "404-mobile.png"),
    fullPage: true,
  });
  checks.push(
    "Explicit drafts, default drafts and missing articles return the custom 404",
  );

  async function assertFixedLight(target, label) {
    await target.waitForLoadState("load");
    const state = await target.evaluate(() => ({
      scheme: getComputedStyle(document.documentElement).colorScheme,
      board: getComputedStyle(document.documentElement)
        .getPropertyValue("--board")
        .trim(),
      paper: getComputedStyle(
        document.querySelector(
          ".work-card, .article-page, .article-card, .empty-note",
        ),
        "::before",
      ).backgroundColor,
      theme: document.documentElement.getAttribute("data-theme"),
      meta: Array.from(
        document.querySelectorAll('meta[name="theme-color"]'),
      ).map((meta) => ({
        content: meta.content,
        media: meta.getAttribute("media"),
      })),
      colorScheme: document.querySelector('meta[name="color-scheme"]').content,
    }));
    assert.equal(state.scheme, "light", label);
    assert.equal(state.board, "#ead8bd", label);
    assert(
      ["rgb(255, 252, 244)", "rgb(248, 240, 222)"].includes(state.paper),
      label,
    );
    assert.equal(state.theme, null, label);
    assert.equal(state.colorScheme, "light", label);
    assert.deepEqual(state.meta, [{ content: "#ead8bd", media: null }], label);
    assert.equal(
      await target
        .locator(
          "[data-theme-switch], [data-theme-choice], script[data-theme-script]",
        )
        .count(),
      0,
      label,
    );
  }

  async function seedSavedTheme(context, origin) {
    await context.addInitScript((siteOrigin) => {
      if (window.location.origin === siteOrigin) {
        window.localStorage.setItem("kei-pinboard:theme", "dark");
      }
    }, origin);
  }

  for (const systemTheme of ["dark", "light"]) {
    for (const savedTheme of [null, "dark"]) {
      const lightContext = await localContext({
        colorScheme: systemTheme,
        viewport: { width: 1440, height: 1000 },
        locale: "ja-JP",
        reducedMotion: "reduce",
      });
      if (savedTheme) await seedSavedTheme(lightContext, sites[1].origin);
      const lightPage = await lightContext.newPage();
      lightPage.on("pageerror", (error) => errors.push(error.message));
      const label = `Light display on ${systemTheme} OS with ${savedTheme || "no"} saved choice`;
      await lightPage.goto(contentSite);
      await assertFixedLight(lightPage, label);
      if (savedTheme) {
        assert.equal(
          await lightPage.evaluate(() =>
            localStorage.getItem("kei-pinboard:theme"),
          ),
          "dark",
          "The old choice remains stored but has no effect",
        );
      }
      await lightPage.reload();
      await assertFixedLight(lightPage, "Reload keeps light display");
      await lightPage.emulateMedia({
        colorScheme: systemTheme === "dark" ? "light" : "dark",
      });
      await assertFixedLight(lightPage, "OS changes keep light display");
      await lightPage.emulateMedia({ colorScheme: systemTheme });
      if (systemTheme === "dark" && savedTheme === "dark") {
        await loadPreviewImages(lightPage);
        await audit(
          "Light homepage with saved dark choice on dark OS",
          lightPage,
        );
        await lightPage.screenshot({
          path: path.join(qa, "home-light-saved-dark-desktop.png"),
          fullPage: true,
        });
      }
      await lightPage.goto(`${contentSite}articles/`);
      await lightPage.locator("[data-article-list] a").first().click();
      await assertFixedLight(lightPage, "Article stays light");
      assert.equal(
        await lightPage
          .locator(".astro-code")
          .evaluate((code) => getComputedStyle(code).backgroundColor),
        "rgb(255, 255, 255)",
        "Code highlighting stays light",
      );
      await lightPage.reload();
      await assertFixedLight(lightPage, "Article reload stays light");
      await lightPage.locator(".article-navigation a").click();
      await assertFixedLight(lightPage, "Article list stays light");
      await lightPage.locator(".brand").click();
      await assertFixedLight(
        lightPage,
        "Brand link returns to the light homepage",
      );
      await lightPage.setViewportSize({ width: 390, height: 844 });
      await lightPage.goto(contentSite);
      await assertFixedLight(lightPage, "Mobile stays light");
      const width = await lightPage.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      assert(width.scroll <= width.client + 1);
      if (systemTheme === "dark" && savedTheme === "dark") {
        await loadPreviewImages(lightPage);
        await lightPage.screenshot({
          path: path.join(qa, "home-light-saved-dark-mobile.png"),
          fullPage: true,
        });
      }
      checks.push(
        `${label}: reload, OS changes, article/code, navigation and mobile passed`,
      );
      await assertLocalOnly(lightPage);
      await lightContext.close();
    }
  }

  const touchContext = await localContext({
    colorScheme: "dark",
    reducedMotion: "reduce",
    viewport: { width: 390, height: 844 },
    isMobile: channel !== "firefox",
    hasTouch: true,
  });
  await seedSavedTheme(touchContext, sites[0].origin);
  const touchPage = await touchContext.newPage();
  await touchPage.goto(main);
  assert.equal(
    await touchPage.evaluate(() => localStorage.getItem("kei-pinboard:theme")),
    "dark",
  );
  assert.deepEqual(await visibleWorkIds(touchPage), expectedWorks);
  for (const [tag, ids] of Object.entries(expectedTagMatches)) {
    await tagButton(touchPage, tag).tap();
    assert.deepEqual(await visibleWorkIds(touchPage), ids);
    await touchPage.locator("[data-clear-work-filter]").tap();
    assert.deepEqual(await visibleWorkIds(touchPage), expectedWorks);
  }
  checks.push("All work tags and clear work on a touch device");
  const touchSort = touchPage.locator("[data-work-sort]");
  assert((await touchSort.boundingBox()).height >= 44);
  for (const mode of ["newest", "oldest", "recommended"]) {
    await touchSort.tap();
    await assertWorkOrder(touchPage, mode);
    assert.deepEqual(await visibleWorkIds(touchPage), expectedOrders[mode]);
  }
  await setWorkOrder(touchPage, "oldest", "tap");
  assert.deepEqual(await visibleWorkIds(touchPage), oldestWorks);
  if (sampleTag) {
    await tagButton(touchPage, sampleTag).tap();
    assert.deepEqual(
      await visibleWorkIds(touchPage),
      matchedInOrder(sampleTag, "oldest"),
    );
    await setWorkOrder(touchPage, "newest", "tap");
    assert.deepEqual(
      await visibleWorkIds(touchPage),
      matchedInOrder(sampleTag, "newest"),
    );
    await setWorkOrder(touchPage, "oldest", "tap");
    await touchPage.locator("[data-clear-work-filter]").tap();
  }
  assert.deepEqual(await visibleWorkIds(touchPage), oldestWorks);
  await setWorkOrder(touchPage, "recommended", "tap");
  assert.deepEqual(await visibleWorkIds(touchPage), expectedWorks);
  checks.push(
    "Mobile sort button cycles once per tap, supports all modes, preserves tag selection and retains order after clear",
  );
  await assertFixedLight(
    touchPage,
    "Touch device with saved dark choice stays light",
  );
  await touchPage.goto(`${main}articles/`);
  await assertFixedLight(touchPage, "Touch article navigation stays light");
  await touchPage.goto(`${contentSite}articles/`);
  await touchPage.locator('[data-article-tag="制作ノート"]').tap();
  assert.deepEqual(await visibleArticlePaths(touchPage), [
    `${base}articles/qa-newer/`,
    `${base}articles/qa-archive/`,
  ]);
  await touchPage.locator('[data-article-tag=""]').tap();
  await assertArticleList(touchPage, sampleArticlePaths);
  await assertFixedLight(touchPage, "Tag taps keep the light palette");
  await touchPage.goto(main);
  await touchPage.emulateMedia({ reducedMotion: "no-preference" });
  await setWorkOrder(touchPage, "newest", "tap");
  await observeCardSway(touchPage, "Touch paper sway 390px");
  await touchPage.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await activeSways(touchPage), 0);
  checks.push(
    "Mobile order selection triggers damped paper sway around a stationary pin and respects a changed motion preference",
  );
  await writeFile(
    path.join(qa, "work-motion-results.json"),
    JSON.stringify(motionMetrics, null, 2),
  );
  await touchPage.goto(`${contentSite}articles/`);
  await touchPage.locator(".brand").tap();
  await touchPage.waitForURL(contentSite);
  assert.equal(await touchPage.locator("a[data-work]").count(), works.length);
  await assertLocalOnly(touchPage);
  await touchContext.close();
  checks.push(
    "Touch navigation stays light on dark OS with a saved dark choice",
  );

  const noJs = await localContext({
    javaScriptEnabled: false,
    colorScheme: "dark",
    viewport: { width: 390, height: 844 },
    isMobile: channel !== "firefox",
    hasTouch: true,
  });
  const noJsPage = await noJs.newPage();
  await noJsPage.goto(main);
  assert.equal(
    await noJsPage
      .locator("[data-theme-switch], script[data-theme-script]")
      .count(),
    0,
  );
  assert.equal(
    await noJsPage.evaluate(
      () => getComputedStyle(document.documentElement).colorScheme,
    ),
    "light",
  );
  assert.equal(
    await noJsPage.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--board")
        .trim(),
    ),
    "#ead8bd",
  );
  assert.equal(await noJsPage.locator("a[data-work]").count(), works.length);
  assert.deepEqual(await visibleWorkIds(noJsPage), expectedWorks);
  assert(!(await noJsPage.locator("[data-work-controls]").isVisible()));
  assert.equal(
    await noJsPage.locator("[data-work-sort]").getAttribute("disabled"),
    "",
  );
  assert.equal(
    await noJsPage.locator("[data-work-tag]:disabled").count(),
    works.reduce((sum, work) => sum + work.tags.length, 0),
  );
  assert(!(await noJsPage.locator("[data-work-filter-status]").isVisible()));
  for (const [site, expectedPaths] of [
    [main, productionArticlePaths],
    [emptySite, []],
    [contentSite, sampleArticlePaths],
  ]) {
    await noJsPage.goto(`${site}articles/`);
    await assertArticleList(noJsPage, expectedPaths);
    assert(!(await noJsPage.locator("[data-article-filters]").isVisible()));
  }
  await noJsPage.locator("[data-article-list] a").first().click();
  await noJsPage.waitForURL(new URL(sampleArticlePaths[0], contentSite).href);
  assert(await noJsPage.locator(".article-header h1").isVisible());
  await noJsPage.locator(".article-navigation a").click();
  await noJsPage.waitForURL(`${contentSite}articles/`);
  await assertArticleList(noJsPage, sampleArticlePaths);
  await noJsPage.goto(contentSite);
  assert.equal(await noJsPage.locator("[data-article-list]").count(), 0);
  checks.push(
    "Without JavaScript, filter controls stay hidden and article links remain usable",
  );
  await assertLocalOnly(noJsPage);
  await noJs.close();
  checks.push(
    "Light display on dark OS, touch navigation and content work with JavaScript disabled",
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(externalRequests, []);
  await writeFile(
    path.join(qa, "results.json"),
    `${JSON.stringify({ runtime, channel, checks, initialLoads, manualReview, externalRequests, errors }, null, 2)}\n`,
  );
  console.log(
    `${checks.length} browser/content checks passed (Bun ${runtime.version}, ${channel}). Screenshots: ${path.relative(root, qa)}`,
  );
} finally {
  try {
    await browser?.close();
  } finally {
    try {
      await Promise.all(sites.map((site) => site.close()));
      await Promise.all([
        ...ownedFixtures.map(removePreviewFixture),
        output?.release?.(),
      ]);
    } finally {
      interrupt.release();
    }
  }
}
