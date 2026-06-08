export interface BrowserScreenshotClip {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface BrowserScreenshotOptions {
  readonly clip?: BrowserScreenshotClip;
  readonly scale?: number;
}

export interface ScreenshotCapturePlan {
  readonly params: {
    readonly format: "png";
    readonly fromSurface: true;
    readonly clip?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly scale: number };
  };
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly cropped: boolean;
}

function boundedScale(raw: number | undefined): number {
  if (raw === undefined) return 1;
  if (!Number.isFinite(raw)) throw new Error("screenshot scale must be a finite number.");
  return Math.max(1, Math.min(3, raw));
}

export function screenshotCapturePlan(
  viewport: { readonly width?: number; readonly height?: number },
  options: BrowserScreenshotOptions = {},
): ScreenshotCapturePlan {
  const viewportWidth = Math.max(1, Math.round(viewport.width ?? 0));
  const viewportHeight = Math.max(1, Math.round(viewport.height ?? 0));
  const scale = boundedScale(options.scale);
  if (options.clip === undefined && scale === 1) {
    return { params: { format: "png", fromSurface: true }, width: viewportWidth, height: viewportHeight, scale, cropped: false };
  }
  const raw = options.clip ?? { x: 0, y: 0, width: viewportWidth, height: viewportHeight };
  if (raw.width <= 0 || raw.height <= 0) throw new Error("screenshot clip width and height must be positive.");
  const x = Math.min(Math.max(0, raw.x), viewportWidth - 1);
  const y = Math.min(Math.max(0, raw.y), viewportHeight - 1);
  const width = Math.min(raw.width, viewportWidth - x);
  const height = Math.min(raw.height, viewportHeight - y);
  return {
    params: { format: "png", fromSurface: true, clip: { x, y, width, height, scale } },
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
    cropped: options.clip !== undefined,
  };
}
