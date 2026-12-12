import { defineCollection } from "astro:content";
import { z } from "astro/zod";
import { publishedPostLoader } from "./lib/post-loader.mjs";

const publicationDate = z.union([
  z.date(),
  z.iso.date().transform((value) => new Date(value)),
  z
    .string()
    .transform((value) => value.replace(" ", "T"))
    .pipe(z.iso.datetime({ offset: true, local: true }))
    .transform(
      (value) =>
        new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`),
    ),
]);

const posts = defineCollection({
  loader: publishedPostLoader,
  schema: z.object({
    title: z.string().trim().min(1),
    description: z.string().trim().min(1),
    date: publicationDate,
    draft: z.literal(false),
    tags: z
      .array(z.string().trim().min(1))
      .default([])
      .transform((tags) => [...new Set(tags)]),
  }),
});

export const collections = { posts };
