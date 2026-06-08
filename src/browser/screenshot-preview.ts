import { screenshotPreviewPlan, type BrowserScreenshotOptions } from "./screenshot";

const MAX_SCREENSHOT_PREVIEW_BYTES = 80_000;

export interface BrowserScreenshotPreview {
  readonly imageUrl: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
}

interface ScreenshotPreviewClient {
  send<T>(method: string, params: unknown, sessionId?: string): Promise<T>;
}

/** Best-effort, locally stored review image. The full screenshot remains transient model evidence. */
export async function captureScreenshotPreview(
  client: ScreenshotPreviewClient,
  sessionId: string,
  viewport: { readonly width?: number; readonly height?: number },
  options?: BrowserScreenshotOptions,
): Promise<BrowserScreenshotPreview | undefined> {
  try {
    const plan = screenshotPreviewPlan(viewport, options);
    const captured = await client.send<{ data?: string }>("Page.captureScreenshot", plan.params, sessionId);
    if (captured.data === undefined || captured.data.length === 0) return undefined;
    const bytes = Math.floor((captured.data.length * 3) / 4);
    if (bytes > MAX_SCREENSHOT_PREVIEW_BYTES) return undefined;
    return {
      imageUrl: `data:image/jpeg;base64,${captured.data}`,
      width: plan.width,
      height: plan.height,
      bytes,
    };
  } catch {
    return undefined;
  }
}
