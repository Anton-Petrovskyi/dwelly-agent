// Safe HTML building. Messages are untrusted input, so every value interpolated into the
// `html` template is escaped unless it is already `Html` (the output of another `html` call).

export class Html {
  constructor(readonly text: string) {}
}

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

function render(value: unknown): string {
  if (value instanceof Html) {
    return value.text;
  }
  if (Array.isArray(value)) {
    return value.map(render).join("");
  }
  return escapeHtml(String(value ?? ""));
}

export function html(strings: TemplateStringsArray, ...values: unknown[]): Html {
  const parts = strings.map(
    (chunk, index) => chunk + (index < values.length ? render(values[index]) : ""),
  );
  return new Html(parts.join(""));
}

/** Markup we wrote ourselves (the stylesheet), which must not be escaped. */
export function trusted(text: string): Html {
  return new Html(text);
}
