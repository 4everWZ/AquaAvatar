export const API_VERSION: 1;
export type AgentCapability = 'status' | 'final' | 'send' | 'open';
export type ObservationAccess = 'off' | 'status' | 'final';
export type AgentScope = Readonly<{ petId: number | string; agentId: string; sessionId: string }>;
export type AgentStatus = Readonly<{ scope: AgentScope; turnId: string } & (
  | { state: 'working' | 'needs-input' | 'needs-approval' | 'replied' | 'failed' | 'interrupted' }
  | { state: 'completed'; taskId: string }
)>;
export type AgentReply = Readonly<{ scope: AgentScope; turnId: string; text: string }>;
export type AgentEvent =
  | (AgentStatus & { readonly type: 'status' })
  | (AgentReply & { readonly type: 'final' });
export type AgentReceipt = 'queued' | 'accepted' | 'rejected' | 'unknown';
export type SendResult = AgentReceipt | 'closed' | 'duplicate' | 'invalid' | 'unsupported';
export type OpenResult = 'opened' | 'unconfirmed' | 'closed' | 'unsupported';
type MaybeAsync<T> = T | Promise<T>;
type Operation = Readonly<{ scope: AgentScope; signal: AbortSignal }>;

export interface AgentMetadata {
  readonly apiVersion: typeof API_VERSION;
  readonly domain: 'agent';
  readonly id: string;
  readonly capabilities: readonly AgentCapability[];
}

export interface AgentAdapter extends AgentMetadata {
  observe(input: Operation & {
    readonly access: Exclude<ObservationAccess, 'off'>;
    readonly publish: (event: AgentEvent) => Promise<boolean>;
  }): MaybeAsync<void>;
  send?(input: Operation & { readonly requestId: string; readonly text: string }): MaybeAsync<AgentReceipt>;
  open?(input: Operation): MaybeAsync<boolean>;
  dispose?(): MaybeAsync<void>;
}

export interface AgentHandlers {
  onStatus?(status: AgentStatus, signal: AbortSignal): MaybeAsync<void>;
  onFinal?(reply: AgentReply, signal: AbortSignal): MaybeAsync<void>;
  explain?(reply: AgentReply, signal: AbortSignal): MaybeAsync<string>;
  onExplanation?(answer: AgentReply, signal: AbortSignal): MaybeAsync<void>;
}

export interface AgentSession {
  readonly scope: AgentScope;
  readonly user: Readonly<{
    send(requestId: string, text: string): Promise<SendResult>;
    open(): Promise<OpenResult>;
  }>;
  setAccess(access: ObservationAccess): void;
  health(): Partial<Record<'observe' | 'send' | 'open' | keyof AgentHandlers, 'healthy' | 'degraded'>>;
  dispose(): void;
}

export interface AgentRuntime {
  readonly metadata: readonly AgentMetadata[];
  bind(scope: AgentScope, handlers?: AgentHandlers): AgentSession;
  dispose(): Promise<void>;
}

export function createAgentRuntime(plugins: Iterable<AgentAdapter>): AgentRuntime;
