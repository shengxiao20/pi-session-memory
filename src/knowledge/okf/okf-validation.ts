import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { readDirectoryIndex, validateDirectoryEntries } from "../catalogue/knowledge-index.ts";
import { knowledgePath, readKnowledgeText } from "../catalogue/knowledge-layout.ts";
import { MEETING_EVIDENCE_TYPES, readConceptMetadata, type OkfSource } from "./okf-frontmatter.ts";

export type OkfValidationScope = "document" | "directory" | "catalogue";
export interface OkfValidationIssue { severity: "error" | "warning"; path: string; message: string; }
export interface OkfValidationResult {
  scope: OkfValidationScope;
  checked: number;
  valid: boolean;
  issues: OkfValidationIssue[];
  truncated: boolean;
}

const MAX_ISSUES = 100;

/** Validate saved OKF files without changing the knowledge root. */
export function validateOkf(root: string, scope: OkfValidationScope, path?: string): OkfValidationResult {
  const issues: OkfValidationIssue[] = [];
  const checkedPaths = new Set<string>();
  const addIssue = (severity: OkfValidationIssue["severity"], target: string, message: string) => {
    if (!issues.some(issue => issue.path === target && issue.message === message)) {
      issues.push({ severity, path: target || ".", message });
    }
  };
  const checkDocument = (relativePath: string) => {
    const displayPath = relativePath || ".";
    try {
      if (!relativePath.endsWith(".md")) throw new Error("The target must be a Markdown file.");
      const absolutePath = knowledgePath(root, relativePath);
      if (!statSync(absolutePath).isFile()) throw new Error("The target is not a regular file.");
      checkedPaths.add(relativePath);
      const markdown = readKnowledgeText(absolutePath);
      const metadata = readConceptMetadata(markdown, relativePath);
      if (metadata.type === "Meeting Minutes") _checkMeetingSources(root, relativePath, markdown, metadata, addIssue);
    } catch (error) {
      addIssue("error", displayPath, error instanceof Error ? error.message : String(error));
    }
  };
  const checkDirectory = (relativeDirectory: string) => {
    const displayPath = relativeDirectory || ".";
    let absoluteDirectory: string;
    try {
      absoluteDirectory = knowledgePath(root, relativeDirectory);
      if (!statSync(absoluteDirectory).isDirectory()) throw new Error("The target is not a directory.");
      checkedPaths.add(relativeDirectory ? `${relativeDirectory}/index.md` : "index.md");
    } catch (error) {
      addIssue("error", displayPath, error instanceof Error ? error.message : String(error));
      return;
    }

    const indexPath = join(absoluteDirectory, "index.md");
    if (!existsSync(indexPath)) {
      const entries = readdirSync(absoluteDirectory);
      if (!relativeDirectory && entries.every(name => name === "ontologies" || name.startsWith("."))) return;
      addIssue("error", `${displayPath}/index.md`, "Directory index.md is missing.");
    } else {
      try {
        const index = readDirectoryIndex(root, relativeDirectory);
        validateDirectoryEntries(root, relativeDirectory, index);
      } catch (error) {
        addIssue("error", `${displayPath}/index.md`, error instanceof Error ? error.message : String(error));
      }
    }

    for (const entry of readdirSync(absoluteDirectory, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".md") || entry.name === "index.md" || entry.name === "log.md") continue;
      const documentPath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      checkDocument(documentPath);
    }
  };

  if (scope === "document") {
    if (!path) throw new Error("A relative document path is required for document validation.");
    if (basename(path) === "index.md") checkDirectory(dirname(path) === "." ? "" : dirname(path));
    else checkDocument(path);
  } else if (scope === "directory") {
    if (!path && path !== "") throw new Error("A relative directory path is required for directory validation.");
    checkDirectory(path);
  } else {
    if (path) throw new Error("Catalogue validation does not accept a target path.");
    if (existsSync(root)) {
      const directories: string[] = [];
      const visit = (relativeDirectory: string) => {
        const absoluteDirectory = knowledgePath(root, relativeDirectory);
        directories.push(relativeDirectory);
        for (const entry of readdirSync(absoluteDirectory, { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
          if (!relativeDirectory && entry.name === "ontologies") continue;
          visit(relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name);
        }
      };
      visit("");
      for (const directory of directories) checkDirectory(directory);
    }
  }

  const truncated = issues.length > MAX_ISSUES;
  const reportedIssues = issues.slice(0, MAX_ISSUES);
  return {
    scope,
    checked: checkedPaths.size,
    valid: !issues.some(issue => issue.severity === "error"),
    issues: reportedIssues,
    truncated,
  };
}

function _checkMeetingSources(
  root: string,
  relativePath: string,
  markdown: string,
  metadata: ReturnType<typeof readConceptMetadata>,
  addIssue: (severity: OkfValidationIssue["severity"], target: string, message: string) => void,
): void {
  const directory = dirname(relativePath) === "." ? "" : dirname(relativePath);
  if (!Array.isArray(metadata.sources)) {
    addIssue("error", relativePath, "Meeting Minutes requires a sources list.");
  }
  const sourceIds = new Set<string>();
  for (const source of (metadata.sources ?? []) as OkfSource[]) {
    if (source.id && sourceIds.has(source.id)) {
      addIssue("error", relativePath, `Duplicate evidence source id: ${source.id}`);
    }
    if (source.id) sourceIds.add(source.id);
    if (!/^\.\/[^/\\\\]+\.md$/.test(source.resource) || source.resource.slice(2).startsWith(".")) {
      addIssue("error", relativePath, `Evidence resource must name a sibling file: ${source.resource}`);
      continue;
    }
    const resource = source.resource.slice(2);
    if (!resource.endsWith(".md")) {
      addIssue("error", relativePath, `Evidence resource must be a Markdown file: ${source.resource}`);
      continue;
    }
    const targetPath = directory ? `${directory}/${resource}` : resource;
    try {
      const absoluteTarget = knowledgePath(root, targetPath);
      if (!statSync(absoluteTarget).isFile()) throw new Error("not a regular file");
      const targetMetadata = readConceptMetadata(readKnowledgeText(absoluteTarget), targetPath);
      if (!(MEETING_EVIDENCE_TYPES as readonly unknown[]).includes(targetMetadata.type)) {
        addIssue("error", relativePath, `Evidence resource has an invalid type: ${targetPath}`);
      }
    } catch (error) {
      addIssue("error", relativePath, `Evidence resource ${targetPath} is invalid: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  for (const match of markdown.matchAll(/\[\^((?:transcript|consultation|context)-[^\]\n]+)\]|\[((?:transcript|consultation|context)-[^\]\n]*)\]|\(((?:transcript|consultation|context)-[^)\n]+)\)/g)) {
    const citation = match[1] ?? match[2] ?? match[3];
    if (citation && !sourceIds.has(citation)) addIssue("error", relativePath, `Citation has no matching evidence source: ${citation}`);
  }
}
