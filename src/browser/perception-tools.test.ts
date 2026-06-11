import { expect, test } from "bun:test";

import { browseExtract } from "./perception-tools";
import type { BrowserSession } from "./session";

const currentState = "page-current";

const fakeBrowser: BrowserSession = {
  async read(url) {
    return { url, title: "Read", state: "page-read", snapshot: "", text: "" };
  },
  async currentPage() {
    return { url: "https://example.com/current", title: "Current", state: currentState, snapshot: "", text: "" };
  },
  async findText() {
    return { view: await this.currentPage(), matches: [] };
  },
  async waitFor() {
    return this.currentPage();
  },
  async extract(kind) {
    if (kind === "buttons") return { kind, items: [{ text: "Submit order", role: "button" }] };
    if (kind === "forms") {
      return {
        kind,
        items: [
          {
            name: "Checkout",
            method: "post",
            action: "https://example.com/checkout",
            fields: "Email [email required autocomplete=email] / Account password [password] / Plan [select options: Free / Pro] / Evidence upload [file]",
            _fieldsJson: JSON.stringify([
              { role: "textbox", name: "Email", type: "email", options: "" },
              { role: "textbox", name: "Account password", type: "password", options: "", sensitive: "true" },
              { role: "combobox", name: "Plan", type: "select", options: "Free / Pro" },
              { role: "button", name: "Evidence upload", type: "file", options: "" },
            ]),
            buttons: "Submit order",
            fieldCount: "4",
            buttonCount: "1",
          },
        ],
      };
    }
    if (kind === "fields") {
      return {
        kind,
        items: [
          { label: "Email", tag: "input", type: "email", options: "" },
          { label: "Plan", tag: "select", type: "", options: "Free / Pro" },
          { label: "Evidence upload", tag: "input", type: "file", options: "" },
        ],
      };
    }
    return { kind, items: [{ text: "Home", href: "https://example.com/" }] };
  },
  async screenshot() {
    return { url: "https://example.com/current", title: "Current", pageState: currentState, imageUrl: "", width: 1, height: 1 };
  },
  async tabs() {
    return [];
  },
  async switchToTab() {
    return this.currentPage();
  },
  blockedRequests() {
    return [];
  },
  async click() {
    return this.currentPage();
  },
  async hover() {
    return this.currentPage();
  },
  async type() {
    return this.currentPage();
  },
  async select() {
    return this.currentPage();
  },
  async upload() {
    return this.currentPage();
  },
  async download() {
    return { url: "", title: "", pageState: "", snapshot: "", text: "", fileName: "", path: "", bytes: 0 };
  },
  async press() {
    return this.currentPage();
  },
  async scroll() {
    return this.currentPage();
  },
  async back() {
    return this.currentPage();
  },
  async undo() {
    return this.currentPage();
  },
  allows() {
    return true;
  },
  allow() {},
  setAllowlist() {},
  async close() {},
};

test("browse_extract suggests exact next actions for links, buttons, fields, and forms", async () => {
  const links = await browseExtract.invoke({ kind: "links", limit: 5 }, { root: "/", browser: fakeBrowser });
  expect(links.ok).toBe(true);
  expect(links.content).toContain("suggested action arguments");
  expect(links.data).toMatchObject({
    pageState: currentState,
    items: [
      {
        suggestedAction: { tool: "browse_click", arguments: { role: "link", name: "Home", pageState: currentState } },
      },
    ],
  });

  const buttons = await browseExtract.invoke({ kind: "buttons", limit: 5 }, { root: "/", browser: fakeBrowser });
  expect(buttons.data).toMatchObject({
    items: [
      {
        suggestedAction: { tool: "browse_click", arguments: { role: "button", name: "Submit order", pageState: currentState } },
      },
    ],
  });

  const fields = await browseExtract.invoke({ kind: "fields", limit: 5 }, { root: "/", browser: fakeBrowser });
  expect(fields.data).toMatchObject({
    items: [
      {
        suggestedAction: {
          tool: "browse_type",
          arguments: { role: "textbox", name: "Email", pageState: currentState, replace: true },
          missing: ["text"],
        },
      },
      {
        suggestedAction: {
          tool: "browse_select",
          arguments: { role: "combobox", name: "Plan", pageState: currentState },
          missing: ["option"],
          options: "Free / Pro",
        },
      },
      {
        suggestedAction: {
          tool: "browse_upload_file",
          arguments: { role: "button", name: "Evidence upload", pageState: currentState },
          missing: ["paths"],
        },
      },
    ],
  });

  const forms = await browseExtract.invoke({ kind: "forms", limit: 5 }, { root: "/", browser: fakeBrowser });
  expect(forms.ok).toBe(true);
  expect(forms.content).toContain("suggested action arguments");
  expect(forms.content).not.toContain("_fieldsJson");
  expect(forms.data).toMatchObject({
    items: [
      {
        suggestedAction: {
          tool: "browse_fill_form",
          arguments: {
            pageState: currentState,
            fields: [
              { role: "textbox", name: "Email", replace: true },
              { role: "textbox", name: "Account password", replace: true, sensitive: true },
            ],
          },
          missing: ["fields[].text"],
          fields: "Email / Account password",
        },
        suggestedActions: [
          {
            tool: "browse_type",
            arguments: { role: "textbox", name: "Email", pageState: currentState, replace: true },
            missing: ["text"],
          },
          {
            tool: "browse_type",
            arguments: { role: "textbox", name: "Account password", pageState: currentState, replace: true, sensitive: true },
            missing: ["text"],
          },
          {
            tool: "browse_select",
            arguments: { role: "combobox", name: "Plan", pageState: currentState },
            missing: ["option"],
            options: "Free / Pro",
          },
          {
            tool: "browse_upload_file",
            arguments: { role: "button", name: "Evidence upload", pageState: currentState },
            missing: ["paths"],
          },
        ],
      },
    ],
  });
});
