import { describe, expect, test } from "bun:test";

import { screenshotCapturePlan, screenshotPreviewPlan } from "./screenshot";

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

  test("plans a bounded jpeg preview for review history", () => {
    expect(screenshotPreviewPlan({ width: 1280, height: 720 })).toEqual({
      params: { format: "jpeg", quality: 42, fromSurface: true, clip: { x: 0, y: 0, width: 1280, height: 720, scale: 0.25 } },
      width: 320,
      height: 180,
    });
  });

  test("keeps preview clips bounded to the requested region", () => {
    expect(screenshotPreviewPlan({ width: 1200, height: 800 }, { clip: { x: 100, y: 50, width: 300, height: 200 } })).toEqual({
      params: { format: "jpeg", quality: 42, fromSurface: true, clip: { x: 100, y: 50, width: 300, height: 200, scale: 1 } },
      width: 300,
      height: 200,
    });
  });
});
