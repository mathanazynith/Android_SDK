import type { View } from 'react-native';

export type DashboardLaunchOrigin = {
  x: number;
  y: number;
  width?: number;
  height?: number;
  anchorId?: string;
};

const liveAnchors = new Map<string, View>();
let nextAnchorId = 0;

const validMeasurement = (x: number, y: number, width: number, height: number) =>
  [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0;

export const measureViewOrigin = (
  source: View | null,
  onMeasured: (origin?: DashboardLaunchOrigin) => void,
) => {
  if (!source) {
    onMeasured();
    return;
  }

  let finished = false;
  const timeout = setTimeout(() => {
    if (finished) return;
    finished = true;
    onMeasured();
  }, 100);
  source.measureInWindow((x, y, width, height) => {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    if (!validMeasurement(x, y, width, height)) {
      onMeasured();
      return;
    }

    const anchorId = `launch-anchor-${Date.now().toString(36)}-${++nextAnchorId}`;
    liveAnchors.set(anchorId, source);
    onMeasured({ x: x + width / 2, y: y + height / 2, width, height, anchorId });
  });
};

export const resolveLaunchOrigin = (
  origin: DashboardLaunchOrigin | undefined,
  onResolved: (resolvedOrigin?: DashboardLaunchOrigin) => void,
) => {
  const source = origin?.anchorId ? liveAnchors.get(origin.anchorId) : undefined;
  if (!source) {
    onResolved(origin);
    return;
  }

  let finished = false;
  const timeout = setTimeout(() => {
    if (finished) return;
    finished = true;
    onResolved(origin);
  }, 100);
  source.measureInWindow((x, y, width, height) => {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    onResolved(validMeasurement(x, y, width, height)
      ? { ...origin, x: x + width / 2, y: y + height / 2, width, height }
      : origin);
  });
};

export const releaseLaunchOrigin = (origin?: DashboardLaunchOrigin) => {
  if (origin?.anchorId) liveAnchors.delete(origin.anchorId);
};

const getOriginParams = (origin?: DashboardLaunchOrigin, prefix = 'launchOrigin') =>
  origin
    ? {
        [`${prefix}X`]: String(origin.x),
        [`${prefix}Y`]: String(origin.y),
        ...(origin.anchorId ? { [`${prefix}AnchorId`]: origin.anchorId } : {}),
        ...(origin.width && origin.height
          ? {
              [`${prefix}Width`]: String(origin.width),
              [`${prefix}Height`]: String(origin.height),
            }
          : {}),
      }
    : undefined;

const parseOrigin = (params: object | undefined, prefix: string): DashboardLaunchOrigin | undefined => {
  const values = params as Record<string, unknown> | undefined;
  const rawX = values?.[`${prefix}X`];
  const rawY = values?.[`${prefix}Y`];
  if (typeof rawX !== 'string' || typeof rawY !== 'string') return undefined;

  const x = Number(rawX);
  const y = Number(rawY);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;

  const rawWidth = values?.[`${prefix}Width`];
  const rawHeight = values?.[`${prefix}Height`];
  const width = typeof rawWidth === 'string' ? Number(rawWidth) : undefined;
  const height = typeof rawHeight === 'string' ? Number(rawHeight) : undefined;
  const rawAnchorId = values?.[`${prefix}AnchorId`];
  const anchorId = typeof rawAnchorId === 'string' ? rawAnchorId : undefined;
  return width && height && Number.isFinite(width) && Number.isFinite(height)
    ? { x, y, width, height, anchorId }
    : { x, y, anchorId };
};

export const getDashboardLaunchParams = (origin?: DashboardLaunchOrigin) =>
  getOriginParams(origin);

export const getTabLaunchParams = (origin?: DashboardLaunchOrigin) =>
  getOriginParams(origin, 'tabLaunchOrigin');

export const getActivityLaunchParams = (origin?: DashboardLaunchOrigin) =>
  getOriginParams(origin, 'activityLaunchOrigin');

export const getDashboardLaunchOrigin = (params?: object): DashboardLaunchOrigin | undefined =>
  parseOrigin(params, 'launchOrigin');

export const getTabLaunchOrigin = (params?: object): DashboardLaunchOrigin | undefined =>
  parseOrigin(params, 'tabLaunchOrigin');

export const getActivityLaunchOrigin = (params?: object): DashboardLaunchOrigin | undefined =>
  parseOrigin(params, 'activityLaunchOrigin');

export const launchFromView = (
  source: View | null,
  navigate: (origin?: DashboardLaunchOrigin) => void,
) => {
  measureViewOrigin(source, navigate);
};
