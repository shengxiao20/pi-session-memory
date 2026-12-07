import { Worker } from "node:worker_threads";

/** Execute one local engine call with a deadline. Workers have no session or UI context. */
export function runOntologyWorker<T>(task: Record<string, unknown>, signal?: AbortSignal, timeoutMs = 5_000): Promise<T> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const workerOptions = {
      workerData: task,
      resourceLimits: { maxOldGenerationSizeMb: 96 },
      smol: true,
    } as ConstructorParameters<typeof Worker>[1];
    const worker = new Worker(new URL("./ontology-engine-worker.js", import.meta.url), workerOptions);
    let settled = false;
    const finish = (outcome: { error: unknown } | { value: T }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      void worker.terminate().then(() => "error" in outcome ? reject(outcome.error) : resolve(outcome.value), reject);
    };
    const abort = () => finish({ error: signal!.reason });
    const timer = setTimeout(() => finish({ error: new Error("Local ontology execution exceeded its time limit") }), timeoutMs);
    signal?.addEventListener("abort", abort, { once: true });
    worker.once("error", error => finish({ error }));
    worker.once("exit", code => { if (!settled) finish({ error: new Error(`Ontology worker exited before returning a result (${code})`) }); });
    worker.once("message", message => "error" in message ? finish({ error: new Error(message.error) }) : finish({ value: message.result }));
    if (signal?.aborted) abort();
  });
}
