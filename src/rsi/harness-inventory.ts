import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import type {
  HarnessAgentsEntry,
  HarnessInventory,
  HarnessPromptEntry,
  HarnessSkillEntry,
  RsiScope,
} from "../contracts/domain/rsi.ts";
import { getUserHomeDirectory } from "../settings/user-home.ts";

/** Read-only Orient step: snapshot active AGENTS.md, skills, prompts, and extensions. */
export function collectHarnessInventory(cwd: string): HarnessInventory {
  const home = getUserHomeDirectory();
  const resolvedCwd = resolve(cwd || home);

  const agents_files = _collectAgentsFiles(resolvedCwd, home);
  const skills = _collectSkills(resolvedCwd, home);
  const prompts = _collectPrompts(resolvedCwd, home);
  const extensions = _collectExtensions(resolvedCwd, home);

  return {
    cwd: resolvedCwd,
    agents_files,
    skills,
    prompts,
    extensions,
  };
}

function _collectAgentsFiles(cwd: string, home: string): HarnessAgentsEntry[] {
  const seen = new Set<string>();
  const results: HarnessAgentsEntry[] = [];

  const globalAgents = join(home, ".pi", "agent", "AGENTS.md");
  if (existsSync(globalAgents)) {
    seen.add(resolve(globalAgents));
    results.push(_readAgentsFile(globalAgents, "global"));
  }

  let current = cwd;
  const projectCandidates: string[] = [];
  while (true) {
    const candidate = join(current, "AGENTS.md");
    const resolved = resolve(candidate);
    if (!seen.has(resolved) && existsSync(candidate)) {
      projectCandidates.push(candidate);
      seen.add(resolved);
    }
    if (existsSync(join(current, ".git")) || current === home) break;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  projectCandidates.reverse();
  for (const file of projectCandidates) {
    results.push(_readAgentsFile(file, "project"));
  }
  return results;
}

function _readAgentsFile(path: string, scope: RsiScope): HarnessAgentsEntry {
  const text = readFileSync(path, "utf8");
  const lines = text.split(/\r?\n/);
  const headings = lines
    .filter((line) => /^#{1,3}\s+/.test(line))
    .map((line) => line.replace(/^#{1,3}\s+/, "").trim())
    .slice(0, 12);
  return {
    path,
    scope,
    lines: lines.length,
    bytes: statSync(path).size,
    headings,
  };
}

function _collectSkills(cwd: string, home: string): HarnessSkillEntry[] {
  const roots: Array<{ dir: string; scope: RsiScope }> = [
    { dir: join(cwd, ".agents", "skills"), scope: "project" },
    { dir: join(cwd, ".pi", "skills"), scope: "project" },
    { dir: join(home, ".agents", "skills"), scope: "global" },
    { dir: join(home, ".pi", "agent", "skills"), scope: "global" },
  ];
  const results: HarnessSkillEntry[] = [];
  const seen = new Set<string>();
  for (const root of roots) {
    if (!existsSync(root.dir)) continue;
    for (const file of _walkFiles(root.dir, (name) => name === "SKILL.md")) {
      const resolved = resolve(file);
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      const parsed = _parseMarkdownFrontmatter(readFileSync(file, "utf8"));
      const name =
        typeof parsed.data.name === "string" && parsed.data.name.trim()
          ? parsed.data.name.trim()
          : dirname(file).split(/[\\/]/).pop() ?? "unnamed";
      const description =
        typeof parsed.data.description === "string"
          ? parsed.data.description.trim()
          : "";
      results.push({ name, description, path: file, scope: root.scope });
    }
  }
  return results;
}

function _collectPrompts(cwd: string, home: string): HarnessPromptEntry[] {
  const roots: Array<{ dir: string; scope: RsiScope }> = [
    { dir: join(cwd, ".pi", "prompts"), scope: "project" },
    { dir: join(home, ".pi", "agent", "prompts"), scope: "global" },
  ];
  const results: HarnessPromptEntry[] = [];
  const seen = new Set<string>();
  for (const root of roots) {
    if (!existsSync(root.dir)) continue;
    for (const entry of readdirSync(root.dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const file = join(root.dir, entry.name);
      const resolved = resolve(file);
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      const text = readFileSync(file, "utf8");
      const parsed = _parseMarkdownFrontmatter(text);
      const firstLine =
        parsed.body
          .split(/\r?\n/)
          .map((line) => line.trim())
          .find(Boolean) ?? "";
      const description =
        typeof parsed.data.description === "string" &&
        parsed.data.description.trim()
          ? parsed.data.description.trim()
          : firstLine.slice(0, 120);
      results.push({
        name: entry.name.replace(/\.md$/, ""),
        description,
        path: file,
        scope: root.scope,
      });
    }
  }
  return results;
}

function _collectExtensions(cwd: string, home: string): string[] {
  const items = new Set<string>();
  for (const settingsPath of [
    join(home, ".pi", "agent", "settings.json"),
    join(cwd, ".pi", "settings.json"),
  ]) {
    if (!existsSync(settingsPath)) continue;
    try {
      const parsed = JSON.parse(readFileSync(settingsPath, "utf8")) as Record<
        string,
        unknown
      >;
      for (const pkg of _arrayItems(parsed.packages)) {
        if (typeof pkg === "string") items.add(pkg);
        else if (
          pkg &&
          typeof pkg === "object" &&
          typeof (pkg as { source?: unknown }).source === "string"
        ) {
          items.add((pkg as { source: string }).source);
        }
      }
      for (const ext of _arrayItems(parsed.extensions)) {
        if (typeof ext === "string" && !ext.startsWith("-")) items.add(ext);
      }
    } catch {
      // Ignore unreadable settings files in read-only inventory.
    }
  }
  return [...items];
}

function _parseMarkdownFrontmatter(text: string): {
  data: Record<string, unknown>;
  body: string;
} {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { data: {}, body: text };
  try {
    const parsed = parseYaml(match[1]) as unknown;
    return {
      data:
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {},
      body: match[2],
    };
  } catch {
    return { data: {}, body: match[2] };
  }
}

function _walkFiles(dir: string, match: (name: string) => boolean): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(..._walkFiles(path, match));
    else if (entry.isFile() && match(entry.name)) files.push(path);
  }
  return files;
}

function _arrayItems(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
