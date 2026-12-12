import assert from "node:assert/strict";

export const activeSways = (target) =>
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
export async function observeCardSway(target, label) {
  await target.waitForFunction(() =>
    Array.from(document.querySelectorAll("[data-work-card]")).some((card) =>
      card
        .getAnimations()
        .some((animation) => animation.animationName === "work-card-sway"),
    ),
  );
  const observation = await target.evaluate(async () => {
    const card = Array.from(document.querySelectorAll("[data-work-card]")).find(
      (node) => !node.closest("[data-work-item]").hidden,
    );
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
        sample.animationTime !== null && sample.animationTime < duration * 0.5,
    )
    .map((sample) => Math.abs(sample.angle));
  const late = samples
    .filter(
      (sample) =>
        sample.animationTime !== null && sample.animationTime > duration * 0.6,
    )
    .map((sample) => Math.abs(sample.angle));
  assert(
    early.length && late.length && Math.max(...late) < Math.max(...early) * 0.7,
    `${label}: late sway must decay`,
  );
  assert(
    Math.abs(samples.at(-1).angle) < 0.001,
    `${label}: final animated rotation must be zero`,
  );
  assert.equal(await activeSways(target), 0);
  return {
    label,
    duration,
    samples,
    maximumAngle: Math.max(...angles),
    pinDrift: Math.max(
      Math.max(...pinsX) - Math.min(...pinsX),
      Math.max(...pinsY) - Math.min(...pinsY),
    ),
  };
}
