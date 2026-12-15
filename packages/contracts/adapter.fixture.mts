import { API_VERSION, createAgentRuntime, type AgentAdapter, type AgentHandlers } from './index.mjs';

// The test adapter doubles as a strict TypeScript consumer of the ESM surface.
export function fixture(handlers: AgentHandlers = {}, overrides: Partial<AgentAdapter> = {}) {
  const observations: Parameters<AgentAdapter['observe']>[0][] = [];
  const actions: string[] = [];
  const plugin: AgentAdapter = {
    id: 'sample', domain: 'agent', apiVersion: API_VERSION,
    capabilities: ['status', 'final', 'send', 'open'],
    observe(input) { observations.push(input); },
    send({ text }) { actions.push(text); return 'queued'; },
    open() { actions.push('open'); return true; },
    ...overrides,
  };
  const runtime = createAgentRuntime([plugin]);
  const scope = { petId: 1, agentId: plugin.id, sessionId: 'thread-1' };
  const session = runtime.bind(scope, handlers);
  function emit(turnId: string, text: string) {
    return observations.at(-1)!.publish({ type: 'final', scope, turnId, text });
  }
  return { scope, runtime, session, actions, observations, emit };
}
