/**
 * Fills a form from values by field name, the shape `submittedFields` returns. Fields without a
 * value are cleared, so a dialog's form can be reused for the next record. File inputs can't be set.
 */
export function fillForm(form: HTMLFormElement, fields: Record<string, string[] | undefined>) {
  for (const el of form.elements) {
    const isInput = el instanceof HTMLInputElement;
    if (!isInput && !(el instanceof HTMLSelectElement) && !(el instanceof HTMLTextAreaElement)) {
      continue;
    }
    if (!el.name) continue;
    const values = fields[el.name] ?? [];
    if (isInput && (el.type === "checkbox" || el.type === "radio")) {
      el.checked = values.includes(el.value);
    } else if (!isInput || el.type !== "file") {
      el.value = values[0] ?? "";
    }
  }
}
