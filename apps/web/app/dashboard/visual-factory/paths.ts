import type { VisualScene } from '../../../../../packages/contracts/src/visual-factory';

export const visualFactoryPath = '/dashboard/visual-factory';

export function parseVideoJobId(value: unknown) {
  return typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)
    ? value
    : undefined;
}

export function openVisualFactoryBoard(board: VisualScene | 'video' | '') {
  const href = board ? visualFactoryPath + '?' + new URLSearchParams({ board }) : visualFactoryPath;
  window.history.pushState(null, '', href);
  window.scrollTo({ top: 0, behavior: 'instant' });
}

export function videoWorkspaceHref(
  view: Partial<Record<'tool' | 'history' | 'job' | 'material', string>> = {},
) {
  return visualFactoryPath + '?' + new URLSearchParams({ board: 'video', ...view });
}
