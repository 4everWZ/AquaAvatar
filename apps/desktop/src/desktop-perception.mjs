import { registry } from './companion/registry.cjs';
import { createPerception } from './perception.mjs';

function desktopStatePlugin(readIdleState) {
  return { id: 'desktop-state', domain: 'perception', apiVersion: 1, execute: () => readIdleState(300) };
}

export function wireDesktopPerception({ readIdleState, source = desktopStatePlugin(readIdleState) }) {
  const plugins = registry('perception');
  plugins.register(source);
  return createPerception(plugins, source.id);
}
