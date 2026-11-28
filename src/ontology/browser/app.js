import { graphView } from "./state.js";

const $ = id => document.getElementById(id);
let model;
let selected;
let focus;
const controls = { query: "", definitions: true, isolated: false };
const initialDetails = $("details").cloneNode(true);
const element = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const status = (kind, title, detail) => {
  document.body.dataset.status = kind;
  $("state").hidden = kind === "ready";
  $("state-title").textContent = title;
  $("state-detail").textContent = detail;
};
const showError = error => {
  graph.elements().remove(); model = undefined; selected = undefined; focus = undefined;
  $("picker").replaceChildren(element("option", "Choose a node"));
  $("counts").textContent = ""; $("details").replaceChildren();
  status("error", "Preview unavailable", String(error));
};
const action = fn => (...args) => Promise.resolve().then(() => fn(...args)).catch(showError);
window.addEventListener("error", event => showError(event.error ?? event.message));
window.addEventListener("unhandledrejection", event => showError(event.reason));

export const graph = window.cytoscape({
  container: $("graph"), minZoom: 0.15, maxZoom: 3,
  style: [
    { selector: "node", style: { label: "data(label)", width: 116, height: 66, shape: "round-rectangle", "background-color": "#284c74", "border-color": "#85baff", "border-width": 1.5, color: "#f0f5ff", "text-wrap": "wrap", "text-max-width": 104, "font-size": 15, "text-valign": "center", "text-halign": "center" } },
    { selector: 'node[kind="class"]', style: { shape: "ellipse", "background-color": "#304638", "border-color": "#8bbb9a" } },
    { selector: 'node[kind="blank"]', style: { "border-style": "dashed" } },
    { selector: "edge", style: { label: "data(label)", width: 1.8, "curve-style": "bezier", "line-color": "#789cc9", "target-arrow-color": "#789cc9", "target-arrow-shape": "triangle", "arrow-scale": 1.1, color: "#c1d4ed", "font-size": 12, "text-rotation": "autorotate", "text-background-color": "#101722", "text-background-opacity": 0.9, "text-background-padding": "3px", "text-wrap": "wrap", "text-max-width": 140 } },
    { selector: 'edge[kind="definition"]', style: { "line-style": "dashed", "line-color": "#d6b46c", "target-arrow-color": "#d6b46c", color: "#e5c987" } },
    { selector: 'edge[kind="hierarchy"]', style: { "target-arrow-shape": "triangle", "target-arrow-fill": "hollow", "line-color": "#8bbb9a", "target-arrow-color": "#8bbb9a" } },
    { selector: ":selected", style: { "border-width": 4, "border-color": "#ffffff", "line-color": "#ffffff", "target-arrow-color": "#ffffff", "z-index": 10 } },
  ],
});
const arrange = () => {
  graph.layout({ name: "cose", animate: false, randomize: false, nodeRepulsion: 12000, idealEdgeLength: 135, nodeOverlap: 24, componentSpacing: 100, padding: 55 }).run();
  const bounds = graph.elements().boundingBox();
  const container = graph.container();
  if (bounds.h > bounds.w && container.clientWidth > container.clientHeight) {
    graph.nodes().positions(node => { const position = node.position(); return { x: position.y, y: position.x }; });
  }
  graph.fit(undefined, 55);
};
const statementList = attributes => {
  const list = element("dl");
  for (const attribute of attributes) list.append(element("dt", attribute.predicate), element("dd", attribute.value));
  return list;
};
function chooseNode(id, center = false) {
  const node = model?.nodes.find(item => item.id === id);
  if (!node) throw new Error("Select a resource from the current graph");
  selected = id; $("picker").value = id;
  graph.elements().unselect(); graph.getElementById(id).select();
  if (center) graph.center(graph.getElementById(id));
  const details = $("details");
  details.replaceChildren(element("h2", node.label), element("span", node.kind, "badge"), element("p", node.term));
  const button = element("button", "Explore adjacent relationships", "relation");
  button.addEventListener("click", action(() => { focus = id; controls.query = ""; $("search").value = ""; paint(); }));
  details.append(button, element("h3", "Relationships"));
  for (const edge of model.edges.filter(item => item.source === id || item.target === id)) {
    const neighbor = model.nodes.find(item => item.id === (edge.source === id ? edge.target : edge.source));
    const relation = element("button", `${edge.source === id ? "→" : "←"} ${edge.label} · ${neighbor.label}${edge.kind === "definition" ? " · definition" : ""}`, "relation");
    relation.addEventListener("click", action(() => {
      focus = undefined; controls.query = ""; $("search").value = ""; paint(); chooseNode(neighbor.id, true);
    }));
    details.append(relation);
  }
  const displayed = new Set(model.edges.filter(edge => edge.source === id && edge.kind !== "definition").flatMap(edge => edge.evidence.map(triple => JSON.stringify([triple.predicate, triple.object]))));
  details.append(element("h3", "Data statements"), statementList(node.attributes.filter(item => !item.metadata && !displayed.has(JSON.stringify([item.predicate, item.value])))), element("h3", "Types and metadata"), statementList(node.attributes.filter(item => item.metadata)));
}
function chooseEdge(edge) {
  selected = undefined; $("picker").value = "";
  graph.elements().unselect(); graph.getElementById(edge.id).select();
  $("details").replaceChildren(element("h2", edge.label), element("span", edge.kind === "definition" ? "Domain/range definition" : "RDF triple", "badge"), element("p", edge.predicate));
  if (edge.kind === "definition") $("details").append(element("p", "This arrow combines the domain and range declarations below. It describes a class-level relationship. Multiple declarations apply together. Instance data, cardinality and validation require separate evidence."));
  $("details").append(element("h3", "RDF evidence"));
  for (const triple of edge.evidence) $("details").append(statementList([{ predicate: "Subject", value: triple.subject }, { predicate: "Predicate", value: triple.predicate }, { predicate: "Object", value: triple.object }]));
}
function paint({ layout = false, preserveViewport = false } = {}) {
  if (!model) return;
  const positions = new Map(graph.nodes().map(node => [node.id(), { ...node.position() }]));
  const viewport = { zoom: graph.zoom(), pan: { ...graph.pan() } };
  const view = graphView(model, { ...controls, focus });
  if (selected && !view.nodes.some(node => node.id === selected)) selected = undefined;
  if (!selected) {
    $("picker").value = "";
    $("details").replaceChildren(...Array.from(initialDetails.childNodes, node => node.cloneNode(true)));
  }
  graph.batch(() => {
    graph.elements().remove();
    graph.add(view.nodes.map((node, index) => ({ group: "nodes", data: node, position: positions.get(node.id) ?? { x: (index % 5) * 180, y: Math.floor(index / 5) * 150 } })));
    graph.add(view.edges.map(edge => ({ group: "edges", data: edge })));
    if (selected) graph.getElementById(selected).select();
  });
  $("counts").textContent = `${view.nodes.length} nodes · ${view.edges.length} arrows · ${model.totalTriples} RDF triples`;
  if (!view.nodes.length) status("empty", "No visible resources", "Clear the search, show isolated resources, or add relationships to the ontology source.");
  else {
    status("ready", "", "");
    if (layout || !positions.size) arrange();
    else if (preserveViewport) graph.viewport(viewport);
    else graph.fit(undefined, 55);
  }
}
async function refresh() {
  status("loading", "Loading graph", "Reading the selected ontology source.");
  const response = await fetch("graph", { cache: "no-store" });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error);
  model = value;
  if (focus && !model.nodes.some(node => node.id === focus)) focus = undefined;
  if (selected && !model.nodes.some(node => node.id === selected)) selected = undefined;
  $("title").textContent = model.title; document.title = `${model.title} · ontology preview`;
  $("revision").textContent = model.source.kind === "file"
    ? `Saved file · ${model.source.path} · read-only preview`
    : `Revision ${model.revision} · ${model.saved ? "Saved draft" : "Unsaved draft"} · preview data stays in memory`;
  $("refresh").textContent = model.source.kind === "file" ? "Reload file" : "Refresh draft";
  const placeholder = element("option", "Choose a node"); placeholder.value = "";
  $("picker").replaceChildren(placeholder, ...model.nodes.map(node => { const option = element("option", node.label); option.value = node.id; return option; }));
  paint({ preserveViewport: true });
  if (selected) chooseNode(selected);
}
graph.on("tap", "node", action(event => chooseNode(event.target.id())));
graph.on("tap", "edge", action(event => chooseEdge(event.target.data())));
$("picker").addEventListener("change", action(event => { if (event.target.value) { focus = undefined; controls.query = ""; $("search").value = ""; paint(); chooseNode(event.target.value, true); } }));
$("search").addEventListener("input", action(event => { controls.query = event.target.value; focus = undefined; paint(); }));
for (const id of ["definitions", "isolated"]) $(id).addEventListener("change", action(event => { controls[id] = event.target.checked; paint(); }));
$("fit").addEventListener("click", action(() => graph.fit(undefined, 55)));
$("layout").addEventListener("click", action(arrange));
$("all").addEventListener("click", action(() => { focus = undefined; controls.query = ""; $("search").value = ""; paint(); }));
$("refresh").addEventListener("click", action(refresh));
$("close").addEventListener("click", action(async () => {
  const response = await fetch("close", { method: "POST" });
  if (!response.ok) throw new Error((await response.json()).error);
  graph.elements().remove(); model = undefined; selected = undefined; focus = undefined;
  $("picker").replaceChildren(); $("details").replaceChildren(); $("counts").textContent = "";
  for (const control of document.querySelectorAll("button,input,select")) control.disabled = true;
  status("closed", "Preview closed", "The local preview server has stopped. You can close this tab.");
}));
new ResizeObserver(() => graph.resize()).observe($("graph"));
await action(refresh)();
