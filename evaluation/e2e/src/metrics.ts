import assert from "node:assert/strict";
import type { AgentSession, ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createCostEstimator, type CostEstimate, type PricingCurrency } from "../../../src/history/model-pricing.ts";

type AssistantMessage = Extract<AgentSession["messages"][number], { role: "assistant" }>;
type Provider = NonNullable<ReturnType<ModelRuntime["getProvider"]>>;
type Model = Parameters<Provider["streamSimple"]>[0];
type Stream = ReturnType<Provider["streamSimple"]>;
export type UsageRole = "agent" | "consultation" | "judge";
export type RecordedUsage = AssistantMessage["usage"] & { cacheWrite12h?: number };
export interface UsageRequest {
  id: number;
  role: UsageRole;
  provider: string;
  model: string;
  participantId?: string;
  stopReason?: AssistantMessage["stopReason"];
  usage?: RecordedUsage;
  estimate?: CostEstimate;
}
export interface StepMetrics { stepId: string; complete: boolean; requests: UsageRequest[]; }
export interface UsageTotals {
  requests: number;
  pendingRequests: number;
  failedRequests: number;
  missingUsage: number;
  unpricedRequests: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  estimatedCost: Record<PricingCurrency, number>;
  pricedRequests: Record<PricingCurrency, number>;
}

function tokens(value: number): number {
  assert(Number.isSafeInteger(value) && value >= 0, "Invalid metrics token count");
  return value;
}
function validateRequest(request: UsageRequest): void {
  assert(Number.isSafeInteger(request.id) && request.id > 0, "Invalid metrics request ID");
  assert(["agent", "consultation", "judge"].includes(request.role), "Invalid metrics role");
  assert(typeof request.provider === "string" && request.provider.trim() && typeof request.model === "string" && request.model.trim(), "Missing metrics model identity");
  if (request.role === "consultation") assert(typeof request.participantId === "string" && request.participantId.trim(), "Consultation metrics require a participant ID");
  else assert(request.participantId === undefined, "Only consultation metrics may include a participant ID");
  if (request.stopReason !== undefined) assert(["pending", "stop", "length", "toolUse", "error", "aborted", "deferred"].includes(request.stopReason), "Invalid metrics stop reason");
  if (request.usage) {
    assert(request.stopReason !== undefined && request.estimate, "Completed usage requires an estimate");
    for (const field of ["input", "output", "cacheRead", "cacheWrite", "totalTokens"] as const) tokens(request.usage[field]);
    tokens(request.usage.input + request.usage.output + request.usage.cacheRead + request.usage.cacheWrite);
    const oneHour = tokens(request.usage.cacheWrite1h ?? 0);
    const twelveHours = tokens(request.usage.cacheWrite12h ?? 0);
    assert(oneHour + twelveHours <= request.usage.cacheWrite, "Invalid metrics cache lifetime subsets");
    if (request.usage.reasoning !== undefined) assert(tokens(request.usage.reasoning) <= request.usage.output, "Invalid metrics reasoning subset");
  }
  if (request.estimate) {
    assert(request.usage, "Metrics estimate requires usage");
    if (request.estimate.status === "priced") {
      assert(["USD", "CNY"].includes(request.estimate.currency) && Number.isFinite(request.estimate.total) && request.estimate.total >= 0, "Invalid metrics cost estimate");
    } else assert(request.estimate.status === "unpriced" && typeof request.estimate.reason === "string" && request.estimate.reason.trim(), "Invalid unpriced metrics estimate");
  }
}

/** Validate retained records without recalculating their saved prices. */
export function readStepMetrics(value: unknown, stepId: string): StepMetrics {
  assert(value !== null && typeof value === "object", "Invalid step metrics");
  const metrics = value as StepMetrics;
  assert(metrics.stepId === stepId && typeof metrics.complete === "boolean" && Array.isArray(metrics.requests), "Invalid step metrics scope");
  metrics.requests.forEach(validateRequest);
  assert(new Set(metrics.requests.map(request => request.id)).size === metrics.requests.length, "Duplicate metrics requests");
  if (metrics.complete) assert(metrics.requests.every(request => request.stopReason !== undefined && request.stopReason !== "pending"), "Complete metrics contain pending requests");
  return metrics;
}

/** Sum request-level estimates. Cache and reasoning subsets stay counted once. */
export function summarizeUsage(requests: readonly UsageRequest[]): UsageTotals {
  const total: UsageTotals = { requests: requests.length, pendingRequests: 0, failedRequests: 0, missingUsage: 0, unpricedRequests: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, estimatedCost: { USD: 0, CNY: 0 }, pricedRequests: { USD: 0, CNY: 0 } };
  for (const request of requests) {
    validateRequest(request);
    if (request.stopReason === undefined || request.stopReason === "pending") total.pendingRequests++;
    if (request.stopReason === "error" || request.stopReason === "aborted") total.failedRequests++;
    if (!request.usage) { total.missingUsage++; continue; }
    for (const field of ["input", "output", "cacheRead", "cacheWrite"] as const) total[field] = tokens(total[field] + request.usage[field]);
    total.totalTokens = tokens(total.totalTokens + request.usage.input + request.usage.output + request.usage.cacheRead + request.usage.cacheWrite);
    if (request.estimate!.status === "priced") {
      const { currency, total: cost } = request.estimate!;
      total.estimatedCost[currency] += cost;
      assert(Number.isFinite(total.estimatedCost[currency]), "Metrics cost sum overflow");
      total.pricedRequests[currency]++;
    } else total.unpricedRequests++;
  }
  return total;
}

/** Persist a fresh snapshot at each request start, completion, and step completion. */
export class MetricsCollector {
  private current?: StepMetrics;
  private readonly estimate = createCostEstimator();
  constructor(private readonly changed: (metrics: StepMetrics) => void) {}

  beginStep(stepId: string): void {
    assert(stepId.trim() && (!this.current || this.current.complete), "Finish metrics before starting another step");
    this.current = { stepId, complete: false, requests: [] };
    this.publish(this.current);
  }
  completeStep(): void {
    assert(this.current && this.current.requests.every(request => request.stopReason !== undefined && request.stopReason !== "pending"), "Step has pending metrics requests");
    this.current.complete = true;
    this.publish(this.current);
  }
  snapshot(): StepMetrics {
    assert(this.current, "Metrics require an active step");
    return structuredClone(this.current);
  }
  startRequest(role: UsageRole, model: Pick<Model, "provider" | "id">, participantId?: string): (message?: AssistantMessage, failure?: "error" | "aborted") => void {
    assert(this.current && !this.current.complete, "Model request requires an active metrics step");
    const metrics = this.current;
    const request: UsageRequest = { id: metrics.requests.length + 1, role, provider: model.provider, model: model.id, ...(participantId === undefined ? {} : { participantId }) };
    validateRequest(request);
    metrics.requests.push(request);
    this.publish(metrics);
    return (message, failure) => {
      if (request.stopReason !== undefined) return;
      if (message) {
        request.provider = message.provider;
        request.model = message.model;
        request.usage = structuredClone(message.usage);
        if (request.usage) request.estimate = this.estimate({ model: request.model, input: request.usage.input, output: request.usage.output, cache_read: request.usage.cacheRead, cache_write: request.usage.cacheWrite, cache_write_1h: request.usage.cacheWrite1h ?? 0, cache_write_12h: request.usage.cacheWrite12h ?? 0 });
        request.stopReason = message.stopReason;
      } else {
        assert(failure, "Missing metrics request outcome");
        request.stopReason = failure;
      }
      validateRequest(request);
      this.publish(metrics);
    };
  }
  async observeResponse(role: UsageRole, model: Pick<Model, "provider" | "id">, run: () => Promise<AssistantMessage>): Promise<AssistantMessage> {
    const finish = this.startRequest(role, model);
    try { const message = await run(); finish(message); return message; }
    catch (error) { finish(undefined, "error"); throw error; }
  }
  observeStream(role: UsageRole, model: Pick<Model, "provider" | "id">, run: () => Stream, participantId?: string): Stream {
    const finish = this.startRequest(role, model, participantId);
    let source: Stream;
    try { source = run(); }
    catch (error) { finish(undefined, "error"); throw error; }
    // Iteration and result() can expose the same response. One closure records it once.
    return new Proxy(source, {
      get(target, key) {
        if (key === "result") return async () => {
          try { const message = await target.result(); finish(message); return message; }
          catch (error) { finish(undefined, "error"); throw error; }
        };
        if (key === Symbol.asyncIterator) return async function* () {
          try {
            for await (const event of target) {
              if (event.type === "done") finish(event.message);
              if (event.type === "error") finish(event.error);
              yield event;
            }
          } catch (error) { finish(undefined, "error"); throw error; }
        };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as Stream;
  }
  observeProvider(provider: Provider, participantId: string): Provider {
    return new Proxy(provider, {
      get: (target, key) => {
        if (key === "stream" || key === "streamSimple") return (model: Model, context: Parameters<Provider["streamSimple"]>[1], options: Parameters<Provider["streamSimple"]>[2]) => this.observeStream("consultation", model, () => target[key](model, context, options), participantId);
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }
  private publish(metrics: StepMetrics): void { this.changed(structuredClone(metrics)); }
}

/** Main-session messages exclude tool usage and restored historical messages. */
export function observeSessionMetrics(session: AgentSession, metrics: MetricsCollector): () => void {
  let finish: ReturnType<MetricsCollector["startRequest"]> | undefined;
  return session.subscribe(event => {
    if (event.type === "message_start" && event.message.role === "assistant") {
      assert(!finish, "Assistant metrics request is already running");
      finish = metrics.startRequest("agent", { provider: event.message.provider, id: event.message.model });
    }
    if (event.type === "message_end" && event.message.role === "assistant") {
      assert(finish, "Assistant metrics completion requires its start");
      finish(event.message);
      finish = undefined;
    }
  });
}
