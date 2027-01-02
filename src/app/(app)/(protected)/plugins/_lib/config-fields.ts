/** `GET /api/v1/plugins/{id}/config`. */
export interface PluginConfigResponse {
  config?: Record<string, unknown> | null;
  /** The plugin's own JSON Schema, stored by the server without a check. */
  schema?: unknown;
}

export interface ConfigField {
  key: string;
  description?: string;
  /** What the input shows: a string as it is, everything else as JSON. */
  text: string;
  /** Whether the input holds a plain string rather than JSON. */
  isText: boolean;
  type?: string;
}

interface SchemaProperty {
  type?: unknown;
  description?: unknown;
  default?: unknown;
}

/** One field per setting that the schema declares or the config holds (#1425). */
export function configFields({ config, schema }: PluginConfigResponse): ConfigField[] {
  const stored = config ?? {};
  const properties =
    (schema as { properties?: Record<string, SchemaProperty> } | null)?.properties ?? {};
  const keys = new Set([...Object.keys(properties), ...Object.keys(stored)]);
  return [...keys].map((key) => {
    const { type, description, default: fallback } = properties[key] ?? {};
    const value = stored[key] ?? fallback;
    const isText = typeof value === "string" || (value == null && (type ?? "string") === "string");
    return {
      key,
      description: typeof description === "string" ? description : undefined,
      text: value == null ? "" : typeof value === "string" ? value : JSON.stringify(value),
      isText,
      type: typeof type === "string" ? type : undefined,
    };
  });
}

/**
 * The stored config with the edited inputs applied. Saving replaces the whole
 * config, so untouched values are sent back as they are stored, with their type.
 * Throws when an input does not hold what its setting needs.
 */
export function applyConfigEdits(
  { config }: PluginConfigResponse,
  fields: ConfigField[],
  edits: Record<string, string>,
): Record<string, unknown> {
  const result = { ...config };
  for (const { key, isText, type } of fields) {
    const edit = edits[key];
    if (edit === undefined) continue;
    if (isText) {
      result[key] = edit;
    } else if (edit.trim() === "") {
      delete result[key];
    } else {
      result[key] = parseValue(key, edit, type);
    }
  }
  return result;
}

function parseValue(key: string, text: string, type?: string): unknown {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`"${key}" must be ${type ? `a valid ${type}` : "valid JSON"}`);
  }
  const expected = type === "integer" ? "number" : type;
  if ((expected === "number" || expected === "boolean") && typeof value !== expected) {
    throw new Error(`"${key}" must be a valid ${type}`);
  }
  return value;
}
