import { describe, expect, test } from "bun:test";
import { makeAdminCase } from "./admin-case";

describe("tools/make_admin_case", () => {
  test("is a safe local artifact tool", () => {
    expect(makeAdminCase.name).toBe("make_admin_case");
    expect(makeAdminCase.risk).toBe("safe");
  });

  test("creates a reviewable admin case artifact", async () => {
    let captured: { type: string; title: string; content: string } | undefined;
    const result = await makeAdminCase.invoke(
      {
        problemType: "refund",
        company: "Acme Travel",
        outcome: "Get the duplicate baggage fee refunded",
        facts: ["Charged twice on May 3", "Only one bag was checked"],
        evidence: ["Card statement", "Flight receipt"],
        questions: ["Which card did they use?"],
        deadlines: ["Refund window ends June 14"],
        escalationPath: ["Acme support chat", "Email supervisor"],
        officialPath: "https://support.acme.example/refunds",
        draftMessage: "I was charged twice for one checked bag and would like the duplicate fee refunded.",
        browserPlan: {
          startUrl: "https://support.acme.example/refunds",
          intent: "File the duplicate baggage-fee refund request",
          steps: [
            "Open the official refund form.",
            "Enter the non-private trip details from the reviewed case file.",
            "Stop before final submission if the page asks for payment-card or identity values.",
          ],
          expectedResult: "A refund request confirmation or reference number is visible.",
          receiptToCapture: "Confirmation number, final URL, and submitted request summary.",
        },
        externalActions: [
          {
            kind: "submit_form",
            label: "Submit refund request",
            officialPath: "Acme refund portal",
            reviewBefore: "Confirm refund amount and no private card numbers are included.",
          },
        ],
      },
      {
        root: "/tmp",
        createArtifact: async (input) => {
          captured = input;
          return { id: "case-1" };
        },
      },
    );

    expect(result.ok).toBe(true);
    expect(captured?.type).toBe("admin_case");
    expect(captured?.title).toBe("Refund case: Acme Travel");
    expect(captured?.content).toContain("## Known Facts");
    expect(captured?.content).toContain("- Charged twice on May 3");
    expect(captured?.content).toContain("- [ ] Card statement");
    expect(captured?.content).toContain("## External Submission Plan");
    expect(captured?.content).toContain("**Official path:** https://support.acme.example/refunds");
    expect(captured?.content).toContain("Submit form: Submit refund request via Acme refund portal.");
    expect(captured?.content).toContain("## Browser Execution Plan");
    expect(captured?.content).toContain("**Reviewed intent:** File the duplicate baggage-fee refund request");
    expect(captured?.content).toContain("- [ ] Stop before final submission");
    expect(captured?.content).toContain("**Expected proof:** A refund request confirmation");
    expect(captured?.content).toContain("> I was charged twice for one checked bag");
    expect(captured?.content).toContain("Ask again before any external submission");
    expect(result.data).toEqual({
      artifactId: "case-1",
      type: "admin_case",
      problemType: "refund",
      company: "Acme Travel",
    });
  });

  test("uses safe default steps when next actions are omitted", async () => {
    let content = "";
    await makeAdminCase.invoke(
      {
        problemType: "cancel",
        company: "StreamCo",
        outcome: "Cancel the subscription before renewal",
        facts: ["Renews tomorrow"],
      },
      {
        root: "/tmp",
        createArtifact: async (input) => {
          content = input.content;
          return { id: "case-2" };
        },
      },
    );

    expect(content).toContain("Find the official cancellation path");
    expect(content).toContain("Ask before submitting the cancellation");
    expect(content).toContain("Find the official portal, email address, or support channel before acting.");
    expect(content).toContain("## Browser Execution Plan");
    expect(content).toContain("**Reviewed intent:** Not ready yet");
    expect(content).toContain("> Not drafted yet.");
  });

  test("fails honestly when the artifact store is unavailable", async () => {
    const result = await makeAdminCase.invoke(
      {
        company: "Acme",
        outcome: "Fix the account issue",
        facts: ["The login fails"],
      },
      { root: "/tmp" },
    );

    expect(result.ok).toBe(false);
    expect(result.content).toContain("not available");
  });

  test("rejects blank facts at the schema boundary", async () => {
    const result = await makeAdminCase.invoke(
      {
        company: "Acme",
        outcome: "Fix the account issue",
        facts: ["   "],
      },
      { root: "/tmp", createArtifact: async () => ({ id: "case-3" }) },
    );

    expect(result.ok).toBe(false);
    expect(result.content).toContain("invalid arguments");
  });
});
