/**
 * Stand-in for lib/demo until the hybrid data layer lands. The lead repoints these two exports at
 * '../../lib/demo' after merging; nothing else in components/try needs to change.
 */
export const useDemoMode = (): boolean => false;
export const isDemoError = (_err?: unknown): boolean => false;
