import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const root = path.join(process.cwd(), "supabase");

export function loadMigrations(includeLocalAuthStub: boolean): { name: string; sql: string }[] {
  const files: { name: string; sql: string }[] = [];
  if (includeLocalAuthStub) {
    const dir = path.join(root, "local");
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      files.push({ name: `local/${f}`, sql: readFileSync(path.join(dir, f), "utf8") });
    }
  }
  const dir = path.join(root, "migrations");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    files.push({ name: f, sql: readFileSync(path.join(dir, f), "utf8") });
  }
  return files;
}
