import { z } from "zod";

import type { SourceReview } from "./memory-review";
import type { MemoryKind } from "../memory/types";

export const memoryKindFilterSchema = z.enum(["all", "profile", "preference", "fact", "episode"]).optional();
export const memorySourceKindFilterSchema = z.enum(["all", "conversation", "manual", "agent", "scheduled", "source"]).optional();

export interface MemoryReviewFilters {
  readonly kind?: "all" | MemoryKind;
  readonly sourceKind?: "all" | SourceReview["sourceKind"];
}

export interface FilterableMemoryReview {
  readonly kind: string;
  readonly sourceKind: string;
}

export function memoryFiltersActive(filters: MemoryReviewFilters): boolean {
  return (filters.kind ?? "all") !== "all" || (filters.sourceKind ?? "all") !== "all";
}

export function filterMemoryReview<T extends FilterableMemoryReview>(
  memories: readonly T[],
  filters: MemoryReviewFilters,
  limit: number,
): readonly T[] {
  const kind = filters.kind ?? "all";
  const sourceKind = filters.sourceKind ?? "all";
  return memories
    .filter((memory) => (kind === "all" || memory.kind === kind) && (sourceKind === "all" || memory.sourceKind === sourceKind))
    .slice(0, limit);
}
