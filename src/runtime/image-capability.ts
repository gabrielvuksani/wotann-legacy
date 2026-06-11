import type { ImageInput, Message } from "../core/types";
import type { AgentState } from "../core/state";
import { modelSupportsImages, providerGroupName } from "../providers/catalog";
import type { ModelSelection } from "../providers/selection";
import type { RuntimeServices } from "./services";

export const IMAGE_DEPENDENT_TOOLS = new Set([
  "browse_screenshot",
  "desktop_screenshot",
  "desktop_click_point",
  "desktop_double_click_point",
  "desktop_right_click_point",
  "desktop_drag_point",
]);

export interface ImageTarget {
  readonly kind: string | undefined;
  readonly model: string | null | undefined;
}

function modelTargetLabel(kind: string | undefined, model: string | null | undefined): string {
  const group = providerGroupName(kind);
  if (model !== null && model !== undefined && model.length > 0) return `${group} ${model}`;
  return group;
}

export function unsupportedImageNote(source: string, target: ImageTarget): string {
  return (
    `[Wotann note: ${modelTargetLabel(target.kind, target.model)} cannot inspect image inputs. ` +
    `${source} was not sent to the model. Continue with text, browser structure, ` +
    `desktop_list_controls, desktop_read, or desktop_execute; ask the user to switch to a vision-capable model if the image itself is required.]`
  );
}

export function renderImageCapabilityNote(target: ImageTarget): string {
  return (
    `${modelTargetLabel(target.kind, target.model)} is text-only for this turn. Do not request screenshots, browser images, ` +
    `or screen-coordinate clicks as visual evidence. Use structured browser output, macOS accessibility controls, ` +
    `and native action plans instead; if visual inspection is required, ask the user to switch to a vision-capable model.`
  );
}

export function imageTargetForTurn(services: RuntimeServices, selection: ModelSelection | null): ImageTarget {
  const activeKind = services.providerInfo?.kind;
  if (selection?.provider !== undefined && selection.provider !== activeKind) {
    const routed = services.providerRouter?.configFor(selection.provider);
    return {
      kind: selection.provider,
      model: selection.model ?? (routed !== null && routed !== undefined && "model" in routed ? routed.model : undefined),
    };
  }
  return {
    kind: selection?.provider ?? activeKind,
    model: selection?.model ?? services.providerInfo?.model,
  };
}

export function imageSupportForTarget(target: ImageTarget): boolean | undefined {
  return modelSupportsImages(target.kind, target.model);
}

export function withToolImagesForModel(
  state: AgentState,
  toolName: string,
  images: readonly ImageInput[] | undefined,
  imageSupport: boolean | undefined,
  target: ImageTarget,
): { readonly state: AgentState; readonly omittedCount: number } {
  if (images === undefined || images.length === 0) return { state, omittedCount: 0 };
  const imageMessage: Message =
    imageSupport === false
      ? {
          role: "user",
          content: unsupportedImageNote(`Visual output from ${toolName}`, target),
        }
      : {
          role: "user",
          content: `Visual output from ${toolName}. Use this image only as evidence for that tool result.`,
          images,
        };
  return {
    state: {
      ...state,
      messages: [
        ...state.messages,
        imageMessage,
      ],
    },
    omittedCount: imageSupport === false ? images.length : 0,
  };
}
