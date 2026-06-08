import { describe, expect, test } from "bun:test";

import { screenshotCapturePlan } from "./screenshot";

describe("browser/screenshot capture planning", () => {
  test("uses the full viewport by default", () => {
    expect(screenshotCapturePlan({ width: 1200, height: 800 })).toEqual({
      params: { format: "png", fromSurface: true },
      width: 1200,
      height: 800,
      scale: 1,
      cropped: false,
    });
  });

  test("clips and scales a page region inside the viewport", () => {
    expect(screenshotCapturePlan({ width: 1200, height: 800 }, { clip: { x: 100, y: 50, width: 300, height: 200 }, scale: 2 })).toEqual({
      params: { format: "png", fromSurface: true, clip: { x: 100, y: 50, width: 300, height: 200, scale: 2 } },
      width: 600,
      height: 400,
      scale: 2,
      cropped: true,
    });
  });

  test("bounds clips to the current viewport", () => {
    expect(screenshotCapturePlan({ width: 100, height: 80 }, { clip: { x: 90, y: 70, width: 50, height: 50 } })).toMatchObject({
      params: { clip: { x: 90, y: 70, width: 10, height: 10, scale: 1 } },
      width: 10,
      height: 10,
      cropped: true,
    });
  });
});
