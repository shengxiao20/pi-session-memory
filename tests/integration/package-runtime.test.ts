import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

assert.ok(process.versions.bun, "package runtime tests must execute under Bun");
const root = fileURLToPath(new URL("../../", import.meta.url));
const temporary = mkdtempSync(join(tmpdir(), "pi-package-runtime-"));
try {
  const packPath = execFileSync(process.execPath, ["pm", "pack", "--quiet", "--ignore-scripts", "--destination", temporary],
    { cwd: root, encoding: "utf8" }).trim();
  // Required: installed ontology validation works when Pi skips automatic peer installation.
  // Production: packaged parseConstraints + validateOntology and the real worker.
  // Detect missing runtime dependencies and skipped literal datatype validation.
  const consumer = join(temporary, "consumer");
  mkdirSync(consumer);
  writeFileSync(join(consumer, "package.json"), JSON.stringify({
    name: "pi-package-runtime-test",
    private: true,
    type: "module",
    dependencies: { "pi-session-memory": `file:${packPath}` },
  }));
  execFileSync(process.execPath, ["install", "--omit=dev", "--omit=peer", "--ignore-scripts"],
    { cwd: consumer, encoding: "utf8" });
  const installed = join(consumer, "node_modules/pi-session-memory");
  const hostModules = join(root, "node_modules");
  for (const peer of ["@earendil-works/pi-coding-agent", "@earendil-works/pi-tui", "typebox"]) {
    const peerPath = join(consumer, "node_modules", peer);
    rmSync(peerPath, { recursive: true, force: true });
    mkdirSync(dirname(peerPath), { recursive: true });
    symlinkSync(join(hostModules, peer), peerPath, "dir");
  }
  const constraintsUrl = pathToFileURL(join(installed, "src/ontology/engine/ontology-constraints.ts")).href;
  const validationScript = join(consumer, "validate.mjs");
  writeFileSync(validationScript, `
    import assert from "node:assert/strict";
    const { parseConstraints, validateOntology } = await import(${JSON.stringify(constraintsUrl)});
    const shapes = parseConstraints('@prefix sh: <http://www.w3.org/ns/shacl#> . @prefix ex: <https://example.org/> . @prefix xsd: <http://www.w3.org/2001/XMLSchema#> . ex:S a sh:NodeShape ; sh:targetNode ex:a ; sh:property [ sh:path ex:age ; sh:datatype xsd:integer ] .');
    const valid = await validateOntology('@prefix ex: <https://example.org/> . ex:a ex:age 42 .', shapes);
    assert.equal(valid.conforms, true);
    assert.equal(valid.targeted_nodes, 1);
    const invalid = await validateOntology('@prefix ex: <https://example.org/> . @prefix xsd: <http://www.w3.org/2001/XMLSchema#> . ex:a ex:age "adult"^^xsd:integer .', shapes);
    assert.equal(invalid.conforms, false);
    assert.ok(invalid.results.some(result => result.constraint.value.endsWith("DatatypeConstraintComponent")));
  `);
  const validation = spawnSync(process.execPath, [validationScript], { cwd: consumer, encoding: "utf8" });
  assert.equal(validation.error, undefined);
  assert.equal(validation.status, 0, validation.stderr);
  const importExtension = `const { default: extension } = await import(${JSON.stringify(pathToFileURL(join(installed, "extensions/index.ts")).href)});`;
  const importSetup = `const { readMemorySetup } = await import(${JSON.stringify(pathToFileURL(join(installed, "src/setup/setup.ts")).href)});`;
  let runIndex = 0;
  function runInstalled(script: string) {
    const scriptPath = join(temporary, `run-installed-${runIndex++}.mjs`);
    writeFileSync(scriptPath, script);
    const result = spawnSync(process.execPath, [scriptPath], {
      cwd: installed, encoding: "utf8", env: { ...process.env, HOME: join(temporary, "home"), USERPROFILE: join(temporary, "home"), MEMORY_DB_PATH: join(temporary, "unused.db") },
    });
    assert.equal(result.error, undefined);
    return result;
  }
  const imported = runInstalled(`${importExtension}${importSetup}
    extension({on() {}, registerTool() {}, registerCommand() {}});
    console.log(JSON.stringify({configuration:readMemorySetup().configuration}));`);
  assert.equal(imported.status, 0, imported.stderr);
  assert.equal(JSON.parse(imported.stdout).configuration, null);
  assert.ok(!existsSync(join(temporary, "unused.db"))
    && !existsSync(join(temporary, "home/.pi/agent/pi-session-memory/config.json")),
  "import and read-only setup create no history or configuration");
  rmSync(join(installed, "prompts/setup.md"));
  const missingGuide = runInstalled(`${importSetup}readMemorySetup();`);
  assert.notEqual(missingGuide.status, 0, "missing Markdown must fail");
  rmSync(join(installed, "prompts/tools.ts"));
  const missingModule = runInstalled(importExtension);
  assert.notEqual(missingModule.status, 0, "missing static prompt module must fail");
  console.log("package runtime tests passed: isolated installed validation, installed imports, read-only setup and missing-resource failures");
} finally { rmSync(temporary, { recursive: true, force: true }); }
