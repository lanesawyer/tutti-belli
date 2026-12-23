import { actionErrorMessage } from "./action-result";

/** Calls an action from a script. Returns what went wrong, or null if it worked. */
export async function postAction(
  name: string,
  fields: Record<string, string>,
): Promise<string | null> {
  const body = new FormData();
  for (const [field, value] of Object.entries(fields)) body.append(field, value);
  try {
    const response = await fetch(`/_actions/${name}`, { method: "POST", body });
    if (response.ok) return null;
    return actionErrorMessage(await response.json());
  } catch {
    return "That change couldn't be saved. Check your connection and try again.";
  }
}
