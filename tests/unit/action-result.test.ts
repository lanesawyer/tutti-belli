import { describe, it, expect } from "vitest";
import { z } from "astro/zod";
import { ActionError } from "astro:actions";
import {
  actionErrorMessage,
  actionMessage,
  actionSucceeded,
  actionUrl,
  rejectedForm,
  submittedFields,
} from "@lib/action-result";

function inputError(schema: z.ZodType, input: unknown) {
  const { issues } = schema.safeParse(input).error!;
  const message = `Failed to validate: ${JSON.stringify(issues)}`;
  return { type: "AstroActionInputError", code: "BAD_REQUEST", message, issues };
}

describe("actionErrorMessage", () => {
  it("shows the schema's own messages, not the JSON dump", () => {
    const schema = z.object({
      title: z.string().min(1, "Title is required."),
      date: z.string().min(1, "Date is required."),
    });
    expect(actionErrorMessage(inputError(schema, { title: "", date: "" }))).toBe(
      "Title is required. Date is required.",
    );
  });

  it("names the field when the wording is zod's default", () => {
    const schema = z.object({ durationMinutes: z.number().min(15) });
    const message = actionErrorMessage(inputError(schema, { durationMinutes: 5 }));
    expect(message).toMatch(/^Duration minutes: Too small/);
    expect(message).not.toContain("{");
  });

  it("hides the text of an unexpected error", () => {
    const error = new ActionError({
      code: "INTERNAL_SERVER_ERROR",
      message: "SQLITE_ERROR: no such column",
    });
    expect(actionErrorMessage(error)).toBe("Something went wrong. Please try again.");
  });

  it("uses the action's message, or one for its code when it has none", () => {
    expect(actionErrorMessage(new ActionError({ code: "CONFLICT", message: "Taken." }))).toBe(
      "Taken.",
    );
    expect(actionErrorMessage(new ActionError({ code: "FORBIDDEN" }))).toMatch(/permission/);
    expect(actionErrorMessage(new ActionError({ code: "CONFLICT" }))).toMatch(/went wrong/);
  });
});

describe("actionMessage and actionSucceeded", () => {
  const create = "create" as never;
  const remove = "remove" as never;
  const page = (action: unknown, result: unknown) =>
    ({ getActionResult: (asked: unknown) => (asked === action ? result : undefined) }) as never;

  it("is empty when no action ran", () => {
    const astro = page(null, undefined);
    expect(actionMessage(astro, [[create, "Created."]])).toEqual({ message: "" });
    expect(actionSucceeded(astro, [create, remove])).toBe(false);
  });

  it("reports success, also for an action that returns nothing", () => {
    const astro = page(remove, { data: undefined, error: undefined });
    expect(
      actionMessage(astro, [
        [create, "Created."],
        [remove, "Removed."],
      ]),
    ).toEqual({ message: "Removed.", messageType: "success" });
    expect(actionSucceeded(astro, [create, remove])).toBe(true);
    expect(actionSucceeded(astro, [create])).toBe(false);
  });

  it("can build the message from the data, or say nothing", () => {
    const astro = page(create, { data: { name: "Ann" } });
    expect(actionMessage(astro, [[create, ({ name }) => `Added ${name}.`]]).message).toBe(
      "Added Ann.",
    );
    expect(actionMessage(astro, [[create, null]])).toEqual({ message: "" });
  });

  it("reports a failure as danger, even when success says nothing", () => {
    const astro = page(create, { error: new ActionError({ code: "CONFLICT", message: "Taken." }) });
    expect(actionMessage(astro, [[create, null]])).toEqual({
      message: "Taken.",
      messageType: "danger",
    });
    expect(actionSucceeded(astro, [create])).toBe(false);
  });
});

describe("actionUrl", () => {
  it("adds the parameters that have a value", () => {
    expect(actionUrl("?_action=auth.login" as never, { redirect: "/a?b=1&c", token: null })).toBe(
      "?_action=auth.login&redirect=%2Fa%3Fb%3D1%26c",
    );
  });
});

describe("submittedFields", () => {
  it("returns text fields, with repeats, but no passwords or files", async () => {
    const body = new FormData();
    body.append("name", "Ave Verum");
    body.append("parts", "a");
    body.append("parts", "b");
    body.append("newPassword", "secret");
    body.append("file", new File(["x"], "x.pdf"));
    expect(await submittedFields(new Request("http://x.test", { method: "POST", body }))).toEqual({
      name: ["Ave Verum"],
      parts: ["a", "b"],
    });
  });

  it("is empty for a GET", async () => {
    expect(await submittedFields(new Request("http://x.test"))).toEqual({});
  });
});

describe("rejectedForm", () => {
  const add = "add" as never;
  const edit = "edit" as never;
  const page = (failed: unknown, fields: Record<string, string> = {}) => {
    const body = new URLSearchParams(fields);
    const error = new ActionError({ code: "CONFLICT", message: "Taken." });
    return {
      request: new Request("http://localhost/parts", { method: "POST", body }),
      getActionResult: (asked: unknown) => (asked === failed ? { error } : undefined),
    } as never;
  };

  it("says which form failed, why, and what it sent", async () => {
    const astro = page(edit, { partId: "p1", name: "Alto" });
    const rejected = await rejectedForm(astro, { addForm: add, editForm: edit });
    expect(rejected).toEqual({
      form: "editForm",
      error: "Taken.",
      fields: { partId: ["p1"], name: ["Alto"] },
    });
    // The dialog shows the error, so the page doesn't repeat it.
    expect(actionMessage(astro, [[edit, "Saved."]], rejected)).toEqual({ message: "" });
  });

  it("is null when nothing failed, or something else did", async () => {
    expect(await rejectedForm(page(null), { addForm: add })).toBeNull();
    const astro = page(edit);
    const rejected = await rejectedForm(astro, { addForm: add });
    expect(rejected).toBeNull();
    expect(actionMessage(astro, [[edit, "Saved."]], rejected).message).toBe("Taken.");
  });
});
