import { describe, expect, test } from "bun:test";
import type { PopoverDOM } from "driver.js";

import { PRODUCT_TOUR_STEPS } from "@/lib/product-tour";

import { setPopoverText } from "./tour-runner";

/** Stand-ins for the two popover elements Driver.js hands to onPopoverRender. */
function fakePopover() {
  const title = { textContent: "", innerHTML: "", style: { display: "none" } };
  const description = { textContent: "", innerHTML: "", style: { display: "none" } };
  const popover = { title, description } as unknown as Pick<PopoverDOM, "title" | "description">;
  return { popover, title, description };
}

describe("setPopoverText", () => {
  test("tour popover uses text content", () => {
    const { popover, title, description } = fakePopover();
    const copy = PRODUCT_TOUR_STEPS[0];

    setPopoverText(popover, copy);

    // The static copy lands through textContent, never through an HTML assignment.
    expect(title.textContent).toBe(copy.title);
    expect(description.textContent).toBe(copy.body);
    expect(title.innerHTML).toBe("");
    expect(description.innerHTML).toBe("");
    // Driver.js keeps both hidden until their copy is set.
    expect(title.style.display).toBe("");
    expect(description.style.display).toBe("");
  });
});
