/** Filter the display graph without changing RDF data or turning definitions into asserted triples. */
export function graphView(model, { query = "", definitions = true, isolated = false, focus } = {}) {
  const edges = model.edges.filter(edge => definitions || edge.kind !== "definition");
  const endpoints = new Set(edges.flatMap(edge => [edge.source, edge.target]));
  let nodes = model.nodes.filter(node => isolated || endpoints.has(node.id) || node.attributes.some(attribute => !attribute.metadata));
  const phrase = query.trim().toLowerCase();
  if (phrase || focus) {
    const matches = new Set(nodes.filter(node => focus ? node.id === focus : [node.label, node.term, ...node.types, ...node.attributes.flatMap(attribute => [attribute.predicate, attribute.value])].some(value => value.toLowerCase().includes(phrase))).map(node => node.id));
    const visible = new Set(matches);
    for (const edge of edges) if (matches.has(edge.source) || matches.has(edge.target)) {
      visible.add(edge.source); visible.add(edge.target);
    }
    nodes = nodes.filter(node => visible.has(node.id));
  }
  const ids = new Set(nodes.map(node => node.id));
  return { nodes, edges: edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)) };
}
