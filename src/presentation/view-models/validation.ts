import type { OkfValidationResult } from "../../knowledge/okf/okf-validation.ts";
import type { OntologyFilesReport } from "../../ontology/ontology-file-validation.ts";

const PREVIEW_LIMIT = 3;

export interface ValidationIssueViewModel {
  severity: "error" | "warning";
  path: string;
  message: string;
}

/** Compact tool-result details for collapsed TUI output. */
export interface ValidationViewModel {
  kind: "ontology" | "okf";
  valid: boolean;
  checked: number;
  errors: number;
  warnings: number;
  issues: ValidationIssueViewModel[];
  previewTruncated: boolean;
  sourceTruncated: boolean;
}

export function toOntologyValidationViewModel(
  report: OntologyFilesReport,
): ValidationViewModel {
  const issues: ValidationIssueViewModel[] = [];
  let truncated = false;
  for (const file of report.results) {
    if (file.error) {
      issues.push({ severity: "error", path: file.path, message: file.error });
    }
    const validation = file.validation;
    if (!validation) {
      if (!file.valid && !file.error) {
        issues.push({
          severity: "error",
          path: file.path,
          message: "Validation failed without a diagnostic.",
        });
      }
      continue;
    }
    truncated ||= validation.truncated;
    for (const result of validation.results) {
      const warning = result.severity.value.endsWith("Warning") ||
        result.severity.value.endsWith("Info");
      issues.push({
        severity: warning ? "warning" : "error",
        path: file.path,
        message: result.messages.join("; ") || "Constraint violation.",
      });
    }
  }
  return _viewModel("ontology", report.valid, report.checked, issues, truncated);
}

export function toOkfValidationViewModel(
  result: OkfValidationResult,
): ValidationViewModel {
  return _viewModel(
    "okf",
    result.valid,
    result.checked,
    result.issues.map(issue => ({
      severity: issue.severity,
      path: issue.path,
      message: issue.message,
    })),
    result.truncated,
  );
}

export function formatValidationViewModel(
  view: ValidationViewModel,
): string {
  const errors = `${view.errors} reported errors`;
  const warnings = `${view.warnings} reported warnings`;
  const lines = [
    `${view.kind === "okf" ? "OKF" : "Ontology"} validation ${view.valid ? "passed" : "failed"}` +
      ` · checked ${view.checked} · ${errors} · ${warnings}`,
    ...view.issues.map(issue =>
      `${issue.severity}: ${issue.path}: ${issue.message}`,
    ),
  ];
  if (view.previewTruncated) lines.push("Expand to see the remaining returned issues.");
  if (view.sourceTruncated) lines.push("The validator omitted additional issues from its report.");
  return lines.join("\n");
}

function _viewModel(
  kind: ValidationViewModel["kind"],
  valid: boolean,
  checked: number,
  allIssues: ValidationIssueViewModel[],
  sourceTruncated: boolean,
): ValidationViewModel {
  return {
    kind,
    valid,
    checked,
    errors: allIssues.filter(issue => issue.severity === "error").length,
    warnings: allIssues.filter(issue => issue.severity === "warning").length,
    issues: allIssues.slice(0, PREVIEW_LIMIT),
    previewTruncated: allIssues.length > PREVIEW_LIMIT,
    sourceTruncated,
  };
}
