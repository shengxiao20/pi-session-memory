import { parentPort, workerData } from "node:worker_threads";

// Worker tasks receive serialized Turtle and return bounded evidence objects.
// The launcher owns cancellation and deadlines; this worker owns local execution.
function term(term) {
  if (!term) return undefined;
  return { type: term.termType, value: term.value,
    ...(term.termType === "Literal" ? { language: term.language, datatype: term.datatype.value } : {}) };
}

async function validate() {
  const [{ default: SHACLValidator }, { Parser, Store }] = await Promise.all([import("rdf-validate-shacl"), import("n3")]);
  const shapes = new Store(new Parser({ format: "Turtle", blankNodePrefix: "shape_" }).parse(workerData.shapes));
  const validator = new SHACLValidator(shapes, { maxErrors: 101 });
  // A missing parameter or inapplicable validator must fail before the rules can be reviewed.
  for (const quad of shapes) {
    const component = validator.shapesGraph.getComponentWithParameter(quad.predicate);
    if (component) {
      const shape = validator.shapesGraph.getShape(quad.subject);
      if (!shape.constraints.some(constraint => constraint.component === component && constraint.getParameterValue(quad.predicate)?.equals(quad.object))) throw new Error("Incomplete SHACL constraint parameters");
      if (shape.constraints.some(constraint => constraint.component.node.value !== "http://www.w3.org/ns/shacl#PropertyConstraintComponent" && typeof constraint.validate !== "function")) throw new Error("SHACL constraint is unavailable for this shape kind");
    }
    if (quad.predicate.value === "http://www.w3.org/ns/shacl#pattern") {
      const flags = [...shapes.match(quad.subject, validator.ns.sh.flags)][0]?.object.value ?? "";
      // Check regex syntax even when the data graph has no targets. The validator implements actual matching.
      new RegExp(quad.object.value, flags.replaceAll("x", ""));
    }
  }
  const targetedShapes = validator.shapesGraph.shapesWithTarget.filter(shape => !shape.deactivated);
  if (!targetedShapes.length) throw new Error("SHACL rules require at least one active target");
  const constraintShapes = validator.shapesGraph.shapeNodesWithConstraints.map(node => validator.shapesGraph.getShape(node));
  if (!constraintShapes.some(shape => shape.constraints.length)) throw new Error("Provide at least one supported SHACL Core constraint");
  const data = new Store(new Parser({ format: "Turtle", blankNodePrefix: "data_" }).parse(workerData.turtle ?? ""));
  const report = await validator.validate(data);
  const focus = new Set(targetedShapes.flatMap(shape => shape.getTargetNodes(validator.$data)).map(node => JSON.stringify(term(node))));
  return { conforms: report.conforms, targeted_nodes: focus.size, truncated: report.results.length > 100,
    results: report.results.slice(0, 100).map(result => ({ focus: term(result.focusNode), path: term(result.path),
      value: term(result.value), shape: term(result.sourceShape), constraint: term(result.sourceConstraintComponent),
      severity: term(result.severity), messages: result.message.map(message => message.value) })) };
}

async function query() {
  const ox = await import("oxigraph");
  const store = new ox.Store();
  for (const source of workerData.sources) store.load(source.turtle, { format: "text/turtle", to_graph_name: ox.namedNode(source.graph) });
  const result = store.query(workerData.sparql, { use_default_graph_as_union: true });
  if (typeof result === "boolean") return { kind: "ask", answer: result };
  if (workerData.queryType === "SELECT") return { kind: "select", rows: result.slice(0, workerData.limit).map(row =>
    Object.fromEntries([...row].map(([key, value]) => [key, term(value)]))), has_more: result.length > workerData.limit };
  return { kind: "construct", triples: result.slice(0, workerData.limit).map(quad => ({
    subject: term(quad.subject), predicate: term(quad.predicate), object: term(quad.object),
  })), has_more: result.length > workerData.limit };
}

try {
  const result = workerData.kind === "shacl" ? await validate() : await query();
  if (Buffer.byteLength(JSON.stringify(result), "utf8") > 200_000) throw new Error("Ontology results exceed the 200 KB evidence limit; narrow the query");
  parentPort.postMessage({ result });
} catch (error) { parentPort.postMessage({ error: error instanceof Error ? error.message : String(error) }); }
