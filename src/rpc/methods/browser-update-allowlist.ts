import { z } from "zod";
import {
  mergeAllowlists,
  mutateBrowserAllowlist,
  normalizeAllowlistHost,
} from "../../browser/allowlist-store";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

const paramsSchema = z.object({
  add: z.array(z.string().min(1)).optional(),
  remove: z.array(z.string().min(1)).optional(),
}).strict();

function normalized(kind: "add" | "remove", hosts: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const host of hosts ?? []) {
    const normalizedHost = normalizeAllowlistHost(host);
    if (normalizedHost === null) throw new RpcInvalidParams(`invalid browser host to ${kind}: ${host}`);
    out.push(normalizedHost);
  }
  return [...new Set(out)].sort();
}

/** Add/remove user-managed browser hosts. Config/env hosts remain effective even if removed here. */
export const method = defineMethod({
  name: "browser.updateAllowlist",
  params: paramsSchema,
  async handle(params, ctx) {
    const path = ctx.services.browserAllowlistPath;
    if (path === undefined) throw new RpcInvalidParams("browser allowlist store is not configured");
    const configured = ctx.services.browserDefaultAllowlist ?? [];
    const add = normalized("add", params.add);
    const remove = new Set(normalized("remove", params.remove));
    const user = await mutateBrowserAllowlist(path, (store) => {
      const hosts = new Set(store.hosts);
      for (const host of remove) hosts.delete(host);
      for (const host of add) hosts.add(host);
      return { hosts: [...hosts] };
    });
    const effective = mergeAllowlists(configured, user.hosts);
    ctx.services.setBrowserAllowlist?.(effective);
    return { allowlist: { configured, user: user.hosts, effective } };
  },
});
