import { glob, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseFrontmatter } from "astro/markdown";
import { slug } from "github-slugger";

/** @type {import("astro/loaders").Loader} */
export const publishedPostLoader = {
  name: "published-posts",
  async load({
    config,
    store,
    parseData,
    renderMarkdown,
    generateDigest,
    watcher,
    logger,
  }) {
    const root = fileURLToPath(config.root);
    const directory = fileURLToPath(new URL("content/posts/", config.srcDir));

    async function sync() {
      const sources = new Map();
      const routes = new Map();
      for await (const entry of glob("**/*.md", { cwd: directory })) {
        const filename = path.join(directory, entry);
        const source = await readFile(filename, "utf8");
        let parsed;
        try {
          parsed = parseFrontmatter(source);
          const { frontmatter } = parsed;
          if (frontmatter.draft !== false) continue;
          // Astro's YAML timestamp conversion rolls impossible dates into the next month.
          if (
            frontmatter.date instanceof Date &&
            !source.trimStart().startsWith("+++")
          ) {
            frontmatter.date = Bun.YAML.parse(parsed.rawFrontmatter).date;
          }
        } catch (error) {
          throw new Error(`${filename}: ${error.message}`, { cause: error });
        }
        const data = parsed.frontmatter;
        const rawId = data.slug
          ? String(data.slug)
          : entry
              .slice(0, -3)
              .split(path.sep)
              .map((part) => slug(part))
              .join("/")
              .replace(/\/index$/, "");
        const segments = rawId.split("/").filter(Boolean);
        if (
          !segments.length ||
          /[?#%\\]/.test(rawId) ||
          segments.some((part) => part === "." || part === "..")
        ) {
          throw new Error(`Invalid article ID "${rawId}" in ${filename}`);
        }
        const id = segments.join("/");
        // Windows can otherwise overwrite a second page whose ID differs only in case.
        const key = id.toLowerCase();
        const previous = routes.get(key);
        if (previous) {
          throw new Error(
            `Duplicate article ID "${id}": ${previous} and ${filename}`,
          );
        }
        routes.set(key, filename);
        sources.set(id, {
          filename,
          source,
          data,
          body: parsed.content.trim(),
        });
      }

      for (const id of store.keys()) {
        if (!sources.has(id)) store.delete(id);
      }
      for (const [id, { filename, source, data, body }] of sources) {
        const filePath = path
          .relative(root, filename)
          .split(path.sep)
          .join("/");
        const digest = generateDigest({ filePath, source });
        if (store.get(id)?.digest === digest) continue;
        const parsed = await parseData({ id, data, filePath: filename });
        const rendered = await renderMarkdown(source, {
          fileURL: pathToFileURL(filename),
        });
        store.set({
          id,
          filePath,
          digest,
          data: parsed,
          body,
          rendered,
          assetImports: rendered.metadata?.imagePaths,
        });
      }
    }

    await sync();
    if (!watcher) return;
    let pending = Promise.resolve();
    watcher.add(directory);
    watcher.on("all", (event, filename) => {
      if (
        !["add", "change", "unlink"].includes(event) ||
        !filename.endsWith(".md")
      )
        return;
      const relative = path.relative(directory, filename);
      if (relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
        return;
      pending = pending
        .then(sync)
        .catch((error) => logger.error(error.message));
    });
  },
};
