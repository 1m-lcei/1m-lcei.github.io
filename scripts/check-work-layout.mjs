import assert from "node:assert/strict";
import path from "node:path";

export async function checkSocialIcons(page) {
  const clipped = await page.evaluate(async () => {
    const url = document.querySelector(".social-link use").getAttribute("href");
    const source = await (await fetch(url)).text();
    const doc = new DOMParser().parseFromString(source, "image/svg+xml");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    document.body.append(svg);
    try {
      return [...document.querySelectorAll(".social-link use")].flatMap(
        (use) => {
          const id = use.getAttribute("href").split("#")[1];
          const symbol = doc.getElementById(id);
          const box = symbol.viewBox.baseVal;
          svg.replaceChildren(...document.importNode(symbol, true).children);
          const path = svg.getBBox();
          return path.x < box.x ||
            path.y < box.y ||
            path.x + path.width > box.x + box.width ||
            path.y + path.height > box.y + box.height
            ? [id]
            : [];
        },
      );
    } finally {
      svg.remove();
    }
  });
  assert.deepEqual(clipped, [], "Social icon paths must fit their viewBox");
}

export async function checkTagFocus(page, works) {
  const last = works.at(-1);
  const matches = (tag) =>
    works.filter((work) => work.tags.includes(tag)).length;
  const [tag] = [...last.tags].sort((a, b) => matches(a) - matches(b));
  const trigger = page
    .locator(`[data-work-card="${last.id}"]`)
    .getByRole("button", { name: tag, exact: true });

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await trigger.focus();
    for (const key of ["Enter", "Space"]) {
      await page.keyboard.press(key);
      assert.equal(await trigger.getAttribute("aria-pressed"), "true");
      await page.keyboard.press(key);
      assert.equal(await trigger.getAttribute("aria-pressed"), "false");
      const inView = await trigger.evaluate((button) => {
        const { top, bottom } = button.getBoundingClientRect();
        return (
          document.activeElement === button && top >= 0 && bottom <= innerHeight
        );
      });
      assert(inView, `Tag focus after ${key} reset at ${width}px`);
    }
  }
}

export async function checkLargeText(page, qa) {
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  for (const width of [320, 390, 609, 768, 1280]) {
    await page.setViewportSize({ width, height: 1000 });
    const issues = await page.evaluate(() => {
      const failures = [];
      if (document.documentElement.scrollWidth > innerWidth + 1)
        failures.push("page overflow");
      const brand = document.querySelector(".brand").getBoundingClientRect();
      const word = document
        .querySelector(".brand-wordmark")
        .getBoundingClientRect();
      if (word.right > brand.right || word.left < brand.left)
        failures.push("brand overflow");
      for (const card of document.querySelectorAll("[data-work-card]")) {
        const title = card.querySelector("h2");
        const em = Number.parseFloat(getComputedStyle(title).fontSize);
        if (
          title.offsetWidth < 4 * em ||
          title.scrollWidth > title.clientWidth + 1
        )
          failures.push(`${card.dataset.workCard}: narrow title`);
        const date = card.querySelector(".work-publication");
        if (date) {
          const box = date.getBoundingClientRect();
          const arrow = card.querySelector(".arrow").getBoundingClientRect();
          if (box.right > arrow.left && box.bottom > arrow.top)
            failures.push(`${card.dataset.workCard}: date overlaps arrow`);
        }
      }
      return failures;
    });
    assert.deepEqual(issues, [], `200% text at ${width}px`);
    if (width === 320 || width === 1280)
      await page.screenshot({
        path: path.join(
          qa,
          width === 320 ? "home-text-200-mobile.png" : "home-text-200.png",
        ),
        fullPage: true,
      });
  }
}
