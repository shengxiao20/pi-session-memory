import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import type { OntologyGraph } from "../engine/ontology-graph.ts";
import { projectOntology } from "./ontology-projection.ts";

type LaunchBrowser = (url: string, signal?: AbortSignal) => Promise<void>;
export type OntologyPreviewSource =
  | { kind: "draft"; title: string; graph: OntologyGraph; revision: number; savedPath?: string }
  | { kind: "file"; title: string; graph: OntologyGraph; path: string };

/** A capability-protected loopback view of a source provider. Preview data is never written to disk. */
export class OntologyPreview {
  private server?: Server;
  private url?: string;
  private origin?: string;
  private closing?: Promise<void>;
  private assets = new Map<string, { type: string; bytes: Buffer }>();

  constructor(private readonly getSource: () => OntologyPreviewSource | undefined,
    private readonly launch: LaunchBrowser, private readonly reportError: (error: unknown) => void) {}

  async show(signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted();
    try {
      if (!this.getSource()) throw new Error("Select an ontology source before opening its graph");
      if (!this.server) await this._start();
      signal?.throwIfAborted();
      await this.launch(this.url!, signal);
      signal?.throwIfAborted();
      if (!this.url) throw new Error("The ontology preview was closed while opening the browser");
      return this.url;
    } catch (error) { await this.close(); throw error; }
  }

  async close(): Promise<void> {
    if (this.closing) return this.closing;
    const server = this.server;
    this.server = undefined; this.url = undefined; this.origin = undefined; this.assets.clear();
    if (!server) return;
    this.closing = new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeIdleConnections();
    });
    try { await this.closing; } finally { this.closing = undefined; }
  }

  private async _start(): Promise<void> {
    if (this.closing) await this.closing;
    const prefix = `/preview/${randomBytes(32).toString("hex")}/`;
    for (const [file, type] of [["index.html", "text/html"], ["app.js", "text/javascript"], ["state.js", "text/javascript"], ["styles.css", "text/css"]]) {
      this.assets.set(file === "index.html" ? "" : file, { type, bytes: readFileSync(new URL(`../browser/${file}`, import.meta.url)) });
    }
    this.assets.set("vendor.js", { type: "text/javascript", bytes: readFileSync(createRequire(import.meta.url).resolve("cytoscape/dist/cytoscape.min.js")) });
    const server = createServer((request, response) => {
      try { this._handle(prefix, request, response); }
      catch (error) { this._json(response, 500, { error: String(error) }); }
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => { server.off("error", reject); resolve(); });
    });
    server.on("error", this.reportError);
    server.unref();
    this.server = server;
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Ontology preview requires a loopback TCP address");
    this.origin = `http://127.0.0.1:${address.port}`;
    this.url = this.origin + prefix;
  }

  private _handle(prefix: string, request: IncomingMessage, response: ServerResponse): void {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    if (!this.origin) { this._json(response, 410, { error: "Preview closed" }); return; }
    if (request.headers.host !== new URL(this.origin).host || (request.headers.origin !== undefined && request.headers.origin !== this.origin)) {
      this._json(response, 403, { error: "Use the local ontology preview origin" }); return;
    }
    if (!request.url?.startsWith(prefix)) { this._json(response, 404, { error: "Preview unavailable" }); return; }
    const route = request.url.slice(prefix.length);
    if (route === "close" && request.method === "POST") {
      response.setHeader("Connection", "close");
      this._json(response, 200, { closed: true });
      void this.close().catch(this.reportError); return;
    }
    if (request.method !== "GET") { this._json(response, 405, { error: "Use GET for read-only ontology preview" }); return; }
    if (route === "graph") {
      const source = this.getSource();
      if (!source) { this._json(response, 410, { error: "The ontology preview source was cleared. Return to Pi to select a saved file or create a draft." }); return; }
      const metadata = source.kind === "file"
        ? { source: { kind: "file", path: source.path }, saved: true }
        : { source: { kind: "draft" }, revision: source.revision, saved: Boolean(source.savedPath) };
      this._json(response, 200, { title: source.title, ...metadata, ...projectOntology(source.graph) }); return;
    }
    const asset = this.assets.get(route);
    if (!asset) { this._json(response, 404, { error: "Preview resource unavailable" }); return; }
    response.writeHead(200, { "Content-Type": `${asset.type}; charset=utf-8` }); response.end(asset.bytes);
  }

  private _json(response: ServerResponse, status: number, value: unknown): void {
    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }); response.end(JSON.stringify(value));
  }
}
