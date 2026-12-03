import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MealRepeatsLine } from "./meal-card";
import { markupText } from "@/app/_helpers/ui-test-helpers";

const render = (repeats: Parameters<typeof MealRepeatsLine>[0]["repeats"]) =>
  renderToStaticMarkup(createElement(MealRepeatsLine, { repeats }));

describe("a Meal Series' Repeats line", () => {
  it("puts a repeat icon, hidden from screen readers, before the days", () => {
    const html = render([1, 2, 3, 4, 5]);
    expect(html).toMatch(/^<p class="mealCardRepeats"><svg aria-hidden="true"[^>]*>.*<\/svg>Repeats Mon to Fri<\/p>$/);
  });

  it("reads only the days", () => {
    expect(markupText(render([1, 2, 3, 4, 5, 6, 7]))).toBe("Repeats daily");
    expect(markupText(render([1, 3, 5]))).toBe("Repeats Mon, Wed, Fri");
  });
});
