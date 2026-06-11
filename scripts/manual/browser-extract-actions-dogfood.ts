import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { browseExtract } from "../../src/browser/perception-tools";
import { browseClick, browseFillForm, browseType, browseUploadFile } from "../../src/browser/tools";
import { browseSelect } from "../../src/browser/select-tool";
import { createBrowserSession } from "../../src/browser/session";
import type { Json } from "../../src/shared/json";

const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <title>Wotann Extract Action Dogfood</title>
  </head>
  <body style="font-family: system-ui, sans-serif; max-width: 720px; margin: 3rem auto;">
    <h1>Extract action dogfood</h1>
    <p>This page proves browse_extract suggestedAction arguments against a real browser page.</p>
    <a href="#docs" onclick="document.querySelector('#result').textContent = 'Docs opened from extracted link.'">Target docs</a>
    <form aria-label="Target setup" style="display: grid; gap: 1rem; margin-top: 1.5rem;">
      <label>
        Email target
        <input aria-label="Email target" name="email" autocomplete="off">
      </label>
      <label>
        Plan target
        <select aria-label="Plan target" name="plan">
          <option>Basic</option>
          <option>Pro</option>
        </select>
      </label>
      <label>
        Evidence upload target
        <input aria-label="Evidence upload target" name="evidence" type="file"
          onchange="document.querySelector('#result').textContent = 'Uploaded: ' + (this.files && this.files[0] ? this.files[0].name : 'none')">
      </label>
      <button type="button" aria-label="Launch target report" onclick="document.querySelector('#result').textContent = 'Report launched from extracted button.'">Launch target report</button>
    </form>
    <main id="result" aria-live="polite"></main>
    <section id="docs" aria-label="Target docs section"></section>
  </body>
</html>`;

type SuggestedAction = {
  readonly tool?: string;
  readonly arguments?: Readonly<Record<string, Json>>;
  readonly missing?: readonly string[];
  readonly fields?: string;
  readonly options?: string;
};

type ExtractData = {
  readonly items?: readonly Json[];
};

type ExtractItem = Readonly<Record<string, Json>>;

function objectValue(value: Json | undefined): Readonly<Record<string, Json>> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) return value as Readonly<Record<string, Json>>;
  throw new Error("Expected an object value.");
}

function suggestedAction(item: Json): SuggestedAction | undefined {
  const object = objectValue(item);
  const action = object["suggestedAction"];
  if (typeof action !== "object" || action === null || Array.isArray(action)) return undefined;
  return action as SuggestedAction;
}

function suggestedActions(item: Json): readonly SuggestedAction[] {
  const object = objectValue(item);
  const actions = object["suggestedActions"];
  if (!Array.isArray(actions)) return [];
  return actions
    .filter((action): action is SuggestedAction => typeof action === "object" && action !== null && !Array.isArray(action));
}

function actionArgs(action: SuggestedAction): Readonly<Record<string, Json>> {
  if (typeof action.arguments === "object" && action.arguments !== null && !Array.isArray(action.arguments)) {
    return action.arguments;
  }
  throw new Error(`Suggested action for ${action.tool ?? "unknown tool"} is missing arguments.`);
}

function str(value: Json | undefined, name: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`Expected ${name} to be a non-empty string.`);
  return value;
}

function bool(value: Json | undefined): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

async function main(): Promise<void> {
  const profile = await mkdtemp(join(tmpdir(), "wotann-browser-extract-dogfood-profile-"));
  const browser = createBrowserSession({
    userDataDir: profile,
    headless: process.env["WOTANN_DOGFOOD_HEADLESS"] === "1",
    allowlist: [],
  });
  const url = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
  const root = process.cwd();
  const uploadDir = await mkdtemp(join(root, ".wotann-browser-upload-dogfood-"));
  const uploadPath = join(uploadDir, "evidence.txt");
  const uploadRelativePath = relative(root, uploadPath);
  await writeFile(uploadPath, "dogfood upload proof\n", "utf8");

  async function reset(): Promise<void> {
    await browser.read(url);
  }

  async function extractItems(kind: "links" | "buttons" | "fields" | "forms"): Promise<readonly ExtractItem[]> {
    const result = await browseExtract.invoke({ kind, limit: 12 }, { root, browser });
    if (!result.ok) throw new Error(result.content);
    const data = result.data as ExtractData;
    return (data.items ?? []).map(objectValue);
  }

  async function extract(kind: "links" | "buttons" | "fields" | "forms"): Promise<readonly SuggestedAction[]> {
    return (await extractItems(kind)).map(suggestedAction).filter((item): item is SuggestedAction => item !== undefined);
  }

  try {
    await reset();
    const linkAction = (await extract("links")).find((action) => action.tool === "browse_click" && actionArgs(action)["name"] === "Target docs");
    if (linkAction === undefined) throw new Error("browse_extract did not suggest a click action for the Target docs link.");
    const linkArgs = actionArgs(linkAction);
    const linkResult = await browseClick.invoke({
      role: str(linkArgs["role"], "link role"),
      name: str(linkArgs["name"], "link name"),
      pageState: str(linkArgs["pageState"], "link pageState"),
    }, { root, browser });
    if (!linkResult.ok) throw new Error(linkResult.content);
    if (!linkResult.content.includes("Docs opened from extracted link.")) {
      throw new Error("The suggested link action ran, but the returned page did not show the expected link result.");
    }

    await reset();
    const buttonAction = (await extract("buttons")).find((action) => action.tool === "browse_click" && actionArgs(action)["name"] === "Launch target report");
    if (buttonAction === undefined) throw new Error("browse_extract did not suggest a click action for the Launch target report button.");
    const buttonArgs = actionArgs(buttonAction);
    const buttonResult = await browseClick.invoke({
      role: str(buttonArgs["role"], "button role"),
      name: str(buttonArgs["name"], "button name"),
      pageState: str(buttonArgs["pageState"], "button pageState"),
    }, { root, browser });
    if (!buttonResult.ok) throw new Error(buttonResult.content);
    if (!buttonResult.content.includes("Report launched from extracted button.")) {
      throw new Error("The suggested button action ran, but the returned page did not show the expected button result.");
    }

    await reset();
    const fieldActions = await extract("fields");
    const emailAction = fieldActions.find((action) => action.tool === "browse_type" && actionArgs(action)["name"] === "Email target");
    if (emailAction === undefined) throw new Error("browse_extract did not suggest a type action for the Email target field.");
    const emailArgs = actionArgs(emailAction);
    const typeResult = await browseType.invoke({
      role: str(emailArgs["role"], "email role"),
      name: str(emailArgs["name"], "email name"),
      pageState: str(emailArgs["pageState"], "email pageState"),
      replace: bool(emailArgs["replace"]) ?? true,
      text: "wotann@example.test",
    }, { root, browser });
    if (!typeResult.ok) throw new Error(typeResult.content);

    await reset();
    const formItem = (await extractItems("forms")).find((item) => typeof item["fields"] === "string" && item["fields"].includes("Email target"));
    if (formItem === undefined) throw new Error("browse_extract did not return the Target setup form item.");
    const formAction = suggestedAction(formItem);
    if (formAction === undefined) throw new Error("browse_extract did not suggest a fill-form action for the Target setup form.");
    const formFieldActions = suggestedActions(formItem);
    const formArgs = actionArgs(formAction);
    if (!formAction.missing?.includes("fields[].text")) throw new Error("Form suggestion did not mark field text values as missing.");
    const suggestedFields = formArgs["fields"];
    if (!Array.isArray(suggestedFields) || suggestedFields.length === 0) throw new Error("Form suggestion did not include any fillable fields.");
    const formFields: Json = suggestedFields.map((field): Json => {
      const object = objectValue(field);
      const sensitive = bool(object["sensitive"]);
      return {
        role: str(object["role"], "form field role"),
        name: str(object["name"], "form field name"),
        replace: bool(object["replace"]) ?? true,
        text: str(object["name"], "form field name").includes("Email") ? "form-filled@example.test" : "filled",
        ...(sensitive !== undefined ? { sensitive } : {}),
      };
    });
    const fillFormResult = await browseFillForm.invoke({
      pageState: str(formArgs["pageState"], "form pageState"),
      fields: formFields,
    }, { root, browser });
    if (!fillFormResult.ok) throw new Error(fillFormResult.content);
    if (!fillFormResult.content.includes("Email target")) {
      throw new Error("The suggested form action ran, but the receipt did not name the filled form field.");
    }

    await reset();
    const selectAction = formFieldActions.find((action) => action.tool === "browse_select" && actionArgs(action)["name"] === "Plan target");
    if (selectAction === undefined) throw new Error("browse_extract did not suggest a form-level select action for the Plan target field.");
    const selectArgs = actionArgs(selectAction);
    if (!selectAction.missing?.includes("option")) throw new Error("Select suggestion did not mark option as missing.");
    const selectResult = await browseSelect.invoke({
      role: str(selectArgs["role"], "select role"),
      name: str(selectArgs["name"], "select name"),
      pageState: str(selectArgs["pageState"], "select pageState"),
      option: "Pro",
    }, { root, browser });
    if (!selectResult.ok) throw new Error(selectResult.content);

    await reset();
    const uploadAction = formFieldActions.find((action) => action.tool === "browse_upload_file" && actionArgs(action)["name"] === "Evidence upload target");
    if (uploadAction === undefined) throw new Error("browse_extract did not suggest a form-level upload action for the Evidence upload target field.");
    const uploadArgs = actionArgs(uploadAction);
    if (!uploadAction.missing?.includes("paths")) throw new Error("Upload suggestion did not mark paths as missing.");
    const uploadResult = await browseUploadFile.invoke({
      role: str(uploadArgs["role"], "upload role"),
      name: str(uploadArgs["name"], "upload name"),
      pageState: str(uploadArgs["pageState"], "upload pageState"),
      paths: [uploadRelativePath],
    }, { root, browser });
    if (!uploadResult.ok) throw new Error(uploadResult.content);
    if (!uploadResult.content.includes("Uploaded: evidence.txt")) {
      throw new Error("The suggested upload action ran, but the page did not show the uploaded filename.");
    }

    console.log(JSON.stringify({
      ok: true,
      proved: {
        link: { tool: linkAction.tool, name: linkArgs["name"], contentIncludesResult: linkResult.content.includes("Docs opened from extracted link.") },
        button: { tool: buttonAction.tool, name: buttonArgs["name"] },
        textbox: { tool: emailAction.tool, name: emailArgs["name"], missing: emailAction.missing },
        form: { tool: formAction.tool, missing: formAction.missing, fields: formAction.fields, fieldActions: formFieldActions.length },
        select: { tool: selectAction.tool, name: selectArgs["name"], missing: selectAction.missing, options: selectAction.options },
        upload: { tool: uploadAction.tool, name: uploadArgs["name"], missing: uploadAction.missing, path: uploadRelativePath },
      },
    }, null, 2));
  } finally {
    await browser.close();
    await rm(uploadDir, { recursive: true, force: true });
    await rm(profile, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
