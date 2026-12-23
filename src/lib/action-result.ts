import type { AstroGlobal } from "astro";

/** The part of the `Astro` global these helpers read, so tests can pass a stand-in. */
type ResultReader = Pick<AstroGlobal, "getActionResult">;
type PageReader = Pick<AstroGlobal, "getActionResult" | "request">;
type AnyAction = Parameters<AstroGlobal["getActionResult"]>[0];

interface ActionErrorLike {
  code: string;
  message?: string;
}

interface Issue {
  message: string;
  path?: readonly PropertyKey[];
}

const GENERIC_ERROR = "Something went wrong. Please try again.";

const MESSAGE_BY_CODE: Record<string, string> = {
  UNAUTHORIZED: "Log in and try again.",
  FORBIDDEN: "You don't have permission to do that.",
  NOT_FOUND: "That couldn't be found. It may have been deleted.",
};

/** Zod's own wording ("Too small: expected number…") only makes sense next to the field's name. */
const ZOD_DEFAULT = /^(Invalid|Too|Unrecognized)\b/;

/** `durationMinutes` → `Duration minutes` */
function fieldLabel(name: string): string {
  const words = name.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function issueMessage({ message, path }: Issue): string {
  const field = path?.[0];
  return ZOD_DEFAULT.test(message) && typeof field === "string"
    ? `${fieldLabel(field)}: ${message}`
    : message;
}

/**
 * What to tell the user about a failed action. Never the raw `error.message`: for rejected input
 * that is a JSON dump of the issues, and for an unexpected throw it is the internal error's text.
 */
export function actionErrorMessage(error: ActionErrorLike): string {
  if (error.code === "INTERNAL_SERVER_ERROR") return GENERIC_ERROR;
  if ("issues" in error && Array.isArray(error.issues)) {
    const messages = new Set((error.issues as Issue[]).map(issueMessage));
    return [...messages].join(" ") || GENERIC_ERROR;
  }
  return error.message || MESSAGE_BY_CODE[error.code] || GENERIC_ERROR;
}

/** An action and what to say when it works: null says nothing, a function gets the action's data. */
export type ActionOutcome = readonly [
  action: AnyAction,
  success: string | null | ((data: any) => string),
];

export interface ActionMessage {
  message: string;
  messageType?: "success" | "danger";
}

/**
 * The message for the form action that led to this page, if it was one of `outcomes`. List every
 * action the page has a form for, or its failures are silent. Pass what `rejectedForm` returned to
 * leave that error to the form's dialog.
 */
export function actionMessage(
  astro: ResultReader,
  outcomes: readonly ActionOutcome[],
  rejected?: RejectedForm | null,
): ActionMessage {
  if (rejected) return { message: "" };
  for (const [action, success] of outcomes) {
    const result = astro.getActionResult(action);
    if (!result) continue;
    if (result.error) return { message: actionErrorMessage(result.error), messageType: "danger" };
    if (success === null) return { message: "" };
    return {
      message: typeof success === "function" ? success(result.data) : success,
      messageType: "success",
    };
  }
  return { message: "" };
}

/** Whether one of these actions just ran and worked, for pages that then redirect. */
export function actionSucceeded(astro: ResultReader, actions: readonly AnyAction[]): boolean {
  return actions.some((action) => {
    const result = astro.getActionResult(action);
    return result !== undefined && !result.error;
  });
}

/**
 * An action's form URL that keeps `params` in the page's query string. A plain `action={...}`
 * replaces the whole query, so a page that re-renders with an error loses e.g. `?redirect=`.
 */
export function actionUrl(action: AnyAction, params: Record<string, string | null>): string {
  const query = new URLSearchParams(String(action).replace(/^\?/, ""));
  for (const [name, value] of Object.entries(params)) if (value) query.set(name, value);
  return `?${query}`;
}

/**
 * The text fields of the form that led to this page, to fill it in again after an error. Never
 * put a password back on the page.
 */
export async function submittedFields(request: Request): Promise<Record<string, string[]>> {
  if (request.method !== "POST") return {};
  const fields: Record<string, string[]> = {};
  for (const [name, value] of await request.formData()) {
    if (typeof value === "string" && !/password/i.test(name)) (fields[name] ??= []).push(value);
  }
  return fields;
}

export interface RejectedForm {
  /** The form's id */
  form: string;
  error: string;
  /** What was sent, to fill the form in with */
  fields: Record<string, string[]>;
}

/**
 * The form in a dialog whose action just failed, if any, so the dialog can open again as it was
 * sent (`FormDialog` and `FormError` take it as `rejected`). `forms` has the action of each form by
 * the form's id. Only ask for dialogs that are on the page, or the error shows nowhere.
 */
export async function rejectedForm(
  astro: PageReader,
  forms: Record<string, AnyAction>,
): Promise<RejectedForm | null> {
  for (const [form, action] of Object.entries(forms)) {
    const error = astro.getActionResult(action)?.error;
    if (!error) continue;
    const fields = await submittedFields(astro.request);
    return { form, error: actionErrorMessage(error), fields };
  }
  return null;
}
