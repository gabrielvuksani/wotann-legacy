import { z } from "zod";
import { unsafeToRemember } from "../memory/capture";
import { RpcInvalidParams } from "./errors";

export const memoryKindSchema = z.enum(["profile", "preference", "fact", "episode"]);

export function cleanMemoryText(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) throw new RpcInvalidParams("memory text cannot be empty");
  if (unsafeToRemember(trimmed)) throw new RpcInvalidParams("memory text looks like a secret; not saving");
  return trimmed;
}
