import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { parse as parseYaml } from "yaml";
import { ReportSpecSchema, type ReportSpec } from "../schema/report.ts";

export interface ParseResult {
  ok: true;
  spec: ReportSpec;
}

export interface ParseError {
  ok: false;
  errors: string[];
}

/**
 * Parse and validate a JSON or YAML string against ReportSpecSchema.
 */
export function parseReportString(
  raw: string,
  format?: "json" | "yaml",
): ParseResult | ParseError {
  let data: unknown;
  try {
    const trimmed = raw.trim();
    const useJson = format === "json" || (!format && (trimmed.startsWith("{") || trimmed.startsWith("[")));
    data = useJson ? JSON.parse(raw) : parseYaml(raw);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, errors: [`Syntax error: ${msg}`] };
  }

  const parsed = ReportSpecSchema.safeParse(data);
  if (!parsed.success) {
    const errors = parsed.error.issues.map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "<root>";
      return `${path}: ${issue.message}`;
    });
    return { ok: false, errors };
  }

  return { ok: true, spec: parsed.data };
}

/**
 * Read, parse, and validate a JSON/YAML report spec file from disk.
 */
export function parseReportFile(filePath: string): ParseResult | ParseError {
  const raw = readFileSync(filePath, "utf8");
  const ext = extname(filePath).toLowerCase();
  const format = ext === ".json" ? "json" : ext === ".yaml" || ext === ".yml" ? "yaml" : undefined;
  return parseReportString(raw, format);
}
