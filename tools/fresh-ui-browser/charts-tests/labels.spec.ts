import { expect, test } from "@playwright/test";
import { labelsOnData } from "./labels.ts";
import { chart, dated, openCharts, pointAt, SETTINGS } from "./support.ts";

/** From a small phone to a wide desktop. */
const WIDTHS = Array.from({ length: 20 }, (_, i) => 290 + i * 50);

test.use({
  contextOptions: { reducedMotion: "reduce" },
  viewport: { width: 1280, height: 900 },
});

for (const dir of ["ltr", "rtl"] as const) {
  for (const name of ["time", "spread", "marks"]) {
    test(`no text lies on data on the page "${name}", ${dir}`, async ({ page }) => {
      await openCharts(page, { page: name, dir });
      expect(await labelsOnData(page, WIDTHS)).toEqual([]);
    });
  }

  test(`no text lies on data with the settings of any theme, ${dir}`, async ({ page }) => {
    for (const settings of SETTINGS) {
      await openCharts(page, { page: "time", settings, dir });
      expect(await labelsOnData(page, [290, 390, 640, 1240]), settings).toEqual(
        [],
      );
      await openCharts(page, { page: "marks", settings, dir });
      expect(await labelsOnData(page, [290, 390, 640, 1240]), settings).toEqual(
        [],
      );
    }
  });
}

test("the label of the marked value steps back while a reader looks at another one", async ({ page }) => {
  await openCharts(page, { page: "time" });
  const figure = chart(page, "Invitations, bars");
  const label = figure.locator("[data-part=marked]");
  /** The place of the label in its chart. */
  const place = () =>
    label.evaluate((element) => {
      const [own, root] = [element, element.closest(".ns-plot")!].map((part) =>
        part.getBoundingClientRect()
      );
      return [own.left - root.left, own.top - root.top, root.height];
    });
  await expect(label).toHaveText(dated("^53 Tue 26 May$"));
  await expect(label).toHaveCSS("opacity", "1");
  const before = await place();
  await pointAt(page, figure, 0.3);
  await expect(figure.locator("[data-part=readout]")).toBeVisible();
  await expect(label).toHaveCSS("opacity", "0");
  expect(await place()).toEqual(before);
  await page.mouse.move(2, 2);
  await expect(label).toHaveCSS("opacity", "1");
});

test("a group has its short name only where the long one does not fit", async ({ page }) => {
  /** The names that a reader sees: the box in the middle of the second line of each group. */
  const names = () =>
    page.locator("[data-part=groups]").first().locator("> span").evaluateAll((
      groups,
    ) =>
      groups.map((group) =>
        [...group.querySelectorAll("em, small")].filter((name) => {
          const [own, outer] = [name, group].map((part) =>
            part.getBoundingClientRect()
          );
          return own.width > 1 && own.bottom < outer.bottom + 1 &&
            name.scrollWidth <= own.width + 1;
        }).map((name) => name.textContent).join()
      )
    );
  await page.setViewportSize({ width: 390, height: 900 });
  await openCharts(page, { page: "time" });
  expect((await names())[0]).toBe("W18");
  await page.setViewportSize({ width: 1240, height: 900 });
  expect(await names()).toEqual(
    [18, 19, 20, 21, 22].map((week) => `Week ${week}`),
  );
});

test("a label above the plot has a line down to its mark", async ({ page }) => {
  await openCharts(page, { page: "time" });
  // The column behind a pill is as high as the plot, so the label stands above it.
  const gap = await chart(page, "Invitations, pills").evaluate((root) => {
    const marked = root.querySelector("[data-part=marked]")!;
    const line = getComputedStyle(marked, "::before");
    const plot = root.querySelector("[data-part=plot]")!
      .getBoundingClientRect();
    const strong = root.querySelector("[data-part=bar]:not([data-dim])")!
      .getBoundingClientRect();
    const text = marked.firstElementChild!.getBoundingClientRect();
    return {
      toBar: strong.top - (plot.bottom - Number.parseFloat(line.bottom)),
      toPlot: plot.top - text.bottom,
    };
  });
  expect(gap.toBar).toBeCloseTo(8, 0);
  expect(gap.toPlot).toBeCloseTo(8, 0);
});
