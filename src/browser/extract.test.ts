import { expect, test } from "bun:test";

import { browserExtractExpression } from "./extract";
import { browseExtract } from "./perception-tools";

class FakeElement {
  readonly tagName: string;
  readonly children: FakeElement[];
  readonly attributes: Map<string, string>;
  parentElement?: FakeElement;
  textContent = "";
  innerText = "";
  value = "";
  placeholder = "";
  name = "";
  id = "";
  hidden = false;
  required = false;
  labels?: FakeElement[];

  constructor(tagName: string, attrs: Record<string, string> = {}, children: FakeElement[] = []) {
    this.tagName = tagName.toUpperCase();
    this.children = children;
    this.attributes = new Map(Object.entries(attrs));
    this.textContent = attrs["text"] ?? "";
    this.innerText = attrs["innerText"] ?? this.textContent;
    this.value = attrs["value"] ?? "";
    this.placeholder = attrs["placeholder"] ?? "";
    this.name = attrs["name"] ?? "";
    this.id = attrs["id"] ?? "";
    this.hidden = attrs["hidden"] === "true";
    this.required = attrs["required"] === "true";
    for (const child of this.children) child.parentElement = this;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    return descendants(this).filter((el) => matches(el, selector));
  }

  closest(selector: string): FakeElement | null {
    let node: FakeElement | undefined = this;
    while (node !== undefined) {
      if (matches(node, selector)) return node;
      node = node.parentElement;
    }
    return null;
  }
}

class FakeSelectElement extends FakeElement {
  readonly options: readonly { readonly label?: string; readonly textContent?: string; readonly value?: string }[];

  constructor(attrs: Record<string, string>, options: FakeSelectElement["options"]) {
    super("select", attrs);
    this.options = options;
  }
}

function descendants(root: FakeElement): FakeElement[] {
  return root.children.flatMap((child) => [child, ...descendants(child)]);
}

function matches(el: FakeElement, selector: string): boolean {
  return selector.split(",").some((rawPart) => {
    const part = rawPart.trim().toLowerCase();
    const tag = el.tagName.toLowerCase();
    if (part === tag) return true;
    if (part === "[contenteditable='true']") return el.getAttribute("contenteditable") === "true";
    if (part === "[role='button']") return el.getAttribute("role") === "button";
    if (part === "input[type='button']") return tag === "input" && el.getAttribute("type") === "button";
    if (part === "input[type='submit']") return tag === "input" && el.getAttribute("type") === "submit";
    return false;
  });
}

test("browserExtractExpression groups forms without leaking hidden fields", () => {
  const emailLabel = new FakeElement("label", { text: "Email" });
  const email = new FakeElement("input", { type: "email", autocomplete: "email", required: "true" });
  email.labels = [emailLabel];
  const csrf = new FakeElement("input", { type: "hidden", name: "csrf_token", value: "secret" });
  const plan = new FakeSelectElement(
    { "aria-label": "Plan" },
    [
      { label: "Free", value: "free" },
      { label: "Pro", value: "pro" },
    ],
  );
  const submit = new FakeElement("button", { text: "Submit order" });
  const form = new FakeElement("form", { "aria-label": "Checkout", method: "post", action: "/checkout" }, [email, csrf, plan, submit]);
  Object.defineProperty(form, "action", { value: "https://shop.example/checkout" });
  const loose = new FakeElement("textarea", { placeholder: "Notes" });
  const appButton = new FakeElement("div", { role: "button", text: "Save draft" });

  const document = {
    querySelectorAll(selector: string): FakeElement[] {
      return [form, loose, appButton].filter((el) => matches(el, selector)).concat(descendants(form).filter((el) => matches(el, selector)));
    },
  };

  const expression = browserExtractExpression("forms", 10);
  const result = new Function("document", "HTMLSelectElement", `return ${expression}`)(document, FakeSelectElement) as Record<string, string>[];

  expect(result).toHaveLength(2);
  expect(result[0]).toMatchObject({
    name: "Checkout",
    method: "post",
    action: "https://shop.example/checkout",
    fieldCount: "2",
    buttonCount: "1",
  });
  expect(result[0]?.["fields"]).toContain("Email [email required autocomplete=email]");
  expect(result[0]?.["fields"]).toContain("Plan [select options: Free / Pro]");
  expect(result[0]?.["fields"]).not.toContain("csrf");
  expect(result[0]?.["fields"]).not.toContain("secret");
  expect(JSON.parse(result[0]?.["_fieldsJson"] ?? "[]")).toEqual([
    { role: "textbox", name: "Email", type: "email", options: "", sensitive: "" },
    { role: "combobox", name: "Plan", type: "select", options: "Free / Pro", sensitive: "" },
  ]);
  expect(result[1]).toMatchObject({
    name: "(fields outside any form)",
    fields: "Notes [textarea]",
    buttons: "Save draft",
    fieldCount: "1",
    buttonCount: "1",
  });
});

test("browse_extract fields never surfaces a field's typed VALUE (credential-fill secret containment)", () => {
  // A password input whose only label is a <label> element (no aria-label) must be identified by that
  // label - NEVER by its current value. Before the fix, label() fell back to el.value, so a credential
  // typed server-side by browse_fill_credentials could be read straight back out via browse_extract.
  const pwLabel = new FakeElement("label", { text: "Password" });
  const pw = new FakeElement("input", { type: "password", value: "S3cr3t-Vault-Value" });
  pw.labels = [pwLabel];
  const bare = new FakeElement("input", { type: "text", value: "also-not-leaked" }); // no label at all

  const document = {
    querySelectorAll(selector: string): FakeElement[] {
      return [pw, bare].filter((el) => matches(el, selector));
    },
  };

  const expression = browserExtractExpression("fields", 10);
  const result = new Function("document", "HTMLSelectElement", `return ${expression}`)(document, FakeSelectElement) as Record<string, string>[];
  const joined = JSON.stringify(result);

  expect(joined).not.toContain("S3cr3t-Vault-Value");
  expect(joined).not.toContain("also-not-leaked");
  // The password field is still identified, by its label rather than its value.
  expect(result.find((r) => r["type"] === "password")?.["label"]).toBe("Password");
});

test("browse_extract accepts forms as a first-class extraction kind", async () => {
  const browser = {
    async extract(kind: string) {
      return {
        kind,
        items: [
          {
            name: "Checkout",
            method: "post",
            action: "https://shop.example/checkout",
            fields: "Email [email required autocomplete=email]",
            _fieldsJson: JSON.stringify([{ role: "textbox", name: "Email", type: "email", options: "", sensitive: "" }]),
            buttons: "Submit order",
            fieldCount: "1",
            buttonCount: "1",
          },
        ],
      };
    },
    async currentPage() {
      return { url: "https://shop.example", title: "Shop", state: "page-current", snapshot: "", text: "" };
    },
  };

  const forms = await browseExtract.invoke({ kind: "forms", limit: 5 }, { root: "/", browser: browser as never });
  expect(forms.ok).toBe(true);
  expect(forms.content).toContain("forms on the current page");
  expect(forms.content).toContain("fields: Email [email required autocomplete=email]");
  expect(forms.content).toContain("buttons: Submit order");
  expect(forms.content).not.toContain("_fieldsJson");
  expect(forms.data).toMatchObject({
    kind: "forms",
    pageState: "page-current",
    items: [
      {
        suggestedAction: {
          tool: "browse_fill_form",
          arguments: { pageState: "page-current", fields: [{ role: "textbox", name: "Email", replace: true }] },
          missing: ["fields[].text"],
        },
        suggestedActions: [
          {
            tool: "browse_type",
            arguments: { role: "textbox", name: "Email", pageState: "page-current", replace: true },
            missing: ["text"],
          },
        ],
      },
    ],
  });
});
