import { screenshotCapturePlan, type BrowserScreenshotOptions } from "./screenshot";
import { captureScreenshotPreview } from "./screenshot-preview";
import type { BrowserScreenshot, PageView } from "./session-types";

interface ScreenshotClient {
  send<T>(method: string, params: unknown, sessionId?: string): Promise<T>;
}

export async function captureBrowserScreenshot(
  client: ScreenshotClient,
  sessionId: string,
  viewport: { readonly width?: number; readonly height?: number },
  view: PageView,
  options?: BrowserScreenshotOptions,
): Promise<BrowserScreenshot> {
  const plan = screenshotCapturePlan(viewport, options);
  const captured = await client.send<{ data?: string }>("Page.captureScreenshot", plan.params, sessionId);
  if (captured.data === undefined || captured.data.length === 0) throw new Error("Chrome did not return a screenshot image.");
  const preview = await captureScreenshotPreview(client, sessionId, viewport, options);
  return {
    url: view.url,
    title: view.title,
    pageState: view.state,
    imageUrl: `data:image/png;base64,${captured.data}`,
    width: plan.width,
    height: plan.height,
    scale: plan.scale,
    cropped: plan.cropped,
    ...(preview !== undefined
      ? {
          previewImageUrl: preview.imageUrl,
          previewWidth: preview.width,
          previewHeight: preview.height,
          previewBytes: preview.bytes,
        }
      : {}),
  };
}
