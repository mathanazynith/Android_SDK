import { Feather } from '@expo/vector-icons';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, StatusBar, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import MapView, { Marker, Polyline, PROVIDER_GOOGLE } from 'react-native-maps';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../contexts/ThemeContext';
import type { BackendGpsPoint, BackendPauseEvent, BackendPolylineRoute } from '../src/services/activityApi';
import { getGpsOptimizationConfig } from '../src/services/gpsOptimizationConfig';
import { RdpSimplifier } from '../src/services/rdpSimplifier';
import {
  formatActivityDistanceFromMeters,
  formatElevationFromMeters,
  formatPaceFromSecondsPerKm,
} from '../src/utils/activityUnitFormatters';
import { formatDurationHhMmSs } from '../src/utils/splitFormatters';
import { buildActivityRouteGroups, mergeActivityRouteGroups } from '../src/utils/activityRouteGroups';
import { decodePolyline } from '../src/utils/polylineDecoder';
import { createCatmullRomPolyline } from '../src/utils/catmullRom';

export interface ActivityMapStats {
  distance?: number;
  duration?: number;
  pace?: number;
  elevationGain?: number;
  activityType?: string;
}

interface RouteCoordinate {
  latitude: number;
  longitude: number;
}

const toRouteCoordinate = (value: {
  latitude?: unknown;
  longitude?: unknown;
} | null | undefined): RouteCoordinate | null => {
  if (!value) return null;
  const latitude = typeof value.latitude === 'string' && value.latitude.trim()
    ? Number(value.latitude)
    : value.latitude;
  const longitude = typeof value.longitude === 'string' && value.longitude.trim()
    ? Number(value.longitude)
    : value.longitude;
  if (
    typeof latitude !== 'number'
    || typeof longitude !== 'number'
    || !Number.isFinite(latitude)
    || !Number.isFinite(longitude)
    || latitude < -90
    || latitude > 90
    || longitude < -180
    || longitude > 180
  ) return null;
  return { latitude, longitude };
};
interface ActivityRouteMapProps {
  encodedPolyline?: string | null;
  plannedEncodedPolyline?: string | null;
  extraEncodedPolyline?: string | null;
  savedGpsPoints?: BackendGpsPoint[];
  runningRoutes?: BackendPolylineRoute[];
  pauseRoutes?: BackendPolylineRoute[];
  pauseEvents?: BackendPauseEvent[];
  pausePoints?: BackendGpsPoint[];
  variant?: 'detail' | 'preview';
  cropStartIndex?: number;
  cropEndIndex?: number;
  enableFullScreen?: boolean;
  compactPreview?: boolean;
  compactPreviewHeight?: number;
  googleMapPreview?: boolean;
  interactive?: boolean;
  routeOnly?: boolean;
  onPress?: () => void;
  activityStats?: ActivityMapStats;
  distanceUnit?: string | null;
}

const formatDuration = (seconds?: number) => {
  return seconds === undefined ? '--' : formatDurationHhMmSs(seconds);
};

const routeSimplifier = new RdpSimplifier();
const simplifyRouteForDisplay = (points: RouteCoordinate[]) => routeSimplifier.simplifyPreservingTurns(
  points,
  getGpsOptimizationConfig().livePolylineJitterToleranceMeters,
);
const smoothRecordedRouteForDisplay = (points: RouteCoordinate[]) => createCatmullRomPolyline(
  simplifyRouteForDisplay(points),
);
const ROUTE_OVERLAP_TOLERANCE_METERS = 8;

const distanceToRouteMeters = (point: RouteCoordinate, routes: RouteCoordinate[][]) => {
  const longitudeScale = 111_320 * Math.cos((point.latitude * Math.PI) / 180);
  let minimumDistance = Number.POSITIVE_INFINITY;

  for (const route of routes) {
    for (let index = 1; index < route.length; index += 1) {
      const startX = (route[index - 1].longitude - point.longitude) * longitudeScale;
      const startY = (route[index - 1].latitude - point.latitude) * 111_320;
      const endX = (route[index].longitude - point.longitude) * longitudeScale;
      const endY = (route[index].latitude - point.latitude) * 111_320;
      const segmentX = endX - startX;
      const segmentY = endY - startY;
      const segmentLengthSquared = segmentX * segmentX + segmentY * segmentY;
      const projection = segmentLengthSquared === 0
        ? 0
        : Math.max(0, Math.min(1, -(startX * segmentX + startY * segmentY) / segmentLengthSquared));
      const distance = Math.hypot(startX + projection * segmentX, startY + projection * segmentY);
      minimumDistance = Math.min(minimumDistance, distance);
    }
  }

  return minimumDistance;
};

const areRoutesOverlapping = (route: RouteCoordinate[], otherRoutes: RouteCoordinate[][]) => {
  const validOtherRoutes = otherRoutes.filter((otherRoute) => otherRoute.length >= 2);
  if (route.length < 2 || validOtherRoutes.length === 0) return false;

  return route.every((point) => distanceToRouteMeters(point, validOtherRoutes) <= ROUTE_OVERLAP_TOLERANCE_METERS)
    && validOtherRoutes.every((otherRoute) => otherRoute.every(
      (point) => distanceToRouteMeters(point, [route]) <= ROUTE_OVERLAP_TOLERANCE_METERS,
    ));
};

function ActivityRouteMap({
  encodedPolyline,
  plannedEncodedPolyline,
  extraEncodedPolyline,
  savedGpsPoints,
  runningRoutes,
  pauseRoutes,
  pauseEvents,
  pausePoints,
  variant = 'detail',
  cropStartIndex,
  cropEndIndex,
  enableFullScreen,
  compactPreview = false,
  compactPreviewHeight = 150,
  googleMapPreview = false,
  interactive = true,
  routeOnly = false,
  onPress,
  activityStats,
  distanceUnit,
}: ActivityRouteMapProps) {
  const { colors, isDark } = useTheme();
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const detailMapHeight = Math.min(340, Math.max(210, windowHeight * 0.34));
  const mapRef = useRef<MapView | null>(null);
  const fullScreenMapRef = useRef<MapView | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [fullScreenMapReady, setFullScreenMapReady] = useState(false);
  const [fullScreenVisible, setFullScreenVisible] = useState(false);
  const [mapType, setMapType] = useState<'standard' | 'hybrid'>('standard');

  const isFullScreenEnabled = enableFullScreen ?? (variant === 'detail');
  const compactPreviewWidth = Math.min(260, Math.max(180, windowWidth - 100));
  const previewRouteWidthScale = compactPreview ? 0.65 : 1;

  const routePoints = useMemo(() => {
    if (!encodedPolyline?.trim()) return [];

    try {
      return decodePolyline(encodedPolyline);
    } catch {
      return [];
    }
  }, [encodedPolyline]);

  const plannedRoutePoints = useMemo(() => {
    if (!plannedEncodedPolyline?.trim()) return [];
    try {
      return decodePolyline(plannedEncodedPolyline);
    } catch {
      return [];
    }
  }, [plannedEncodedPolyline]);

  const extraRoutePoints = useMemo(() => {
    if (!extraEncodedPolyline?.trim()) return [];
    try {
      return decodePolyline(extraEncodedPolyline);
    } catch {
      return [];
    }
  }, [extraEncodedPolyline]);
  const decodeRouteGroups = (routes?: BackendPolylineRoute[]) => (routes ?? []).flatMap((route) => {
    if (!route.encoded_polyline?.trim()) return [];
    try {
      const points = decodePolyline(route.encoded_polyline);
      return points.length >= 2 ? [points] : [];
    } catch {
      return [];
    }
  });
  const backendRunningRouteGroups = useMemo(
    () => decodeRouteGroups(runningRoutes),
    [runningRoutes],
  );
  const backendPauseRouteGroups = useMemo(
    () => decodeRouteGroups(pauseRoutes),
    [pauseRoutes],
  );
  const savedRouteGroups = useMemo(
    () => buildActivityRouteGroups(savedGpsPoints),
    [savedGpsPoints],
  );
  const hasPauseRouteBoundaries = (pauseEvents?.length ?? 0) > 0
    || (pauseRoutes?.length ?? 0) > 0
    || (pausePoints?.length ?? 0) > 0
    || savedRouteGroups.some((group) => group.type === 'pause');
  const hasExtraRouteBoundaries = extraRoutePoints.length > 1
    || savedRouteGroups.some((group) => group.type === 'extra');
  const useUnifiedRoute = !hasPauseRouteBoundaries && !hasExtraRouteBoundaries;
  const displaySavedRouteGroups = useMemo(
    () => useUnifiedRoute ? mergeActivityRouteGroups(savedRouteGroups) : savedRouteGroups,
    [savedRouteGroups, useUnifiedRoute],
  );
  const hasDrawableSavedRoute = displaySavedRouteGroups.some((group) => group.coordinates.length >= 2);
  const useSavedRouteGroups = hasDrawableSavedRoute
    && !(cropStartIndex !== undefined && cropEndIndex !== undefined);

  const visibleRoutePoints = useMemo(() => {
    if (routePoints.length === 0 || cropStartIndex === undefined || cropEndIndex === undefined) {
      return routePoints;
    }

    const start = Math.max(0, Math.min(Math.floor(cropStartIndex), routePoints.length - 1));
    const end = Math.max(start, Math.min(Math.floor(cropEndIndex), routePoints.length - 1));
    return routePoints.slice(start, end + 1);
  }, [cropEndIndex, cropStartIndex, routePoints]);

  const smoothedVisibleRoutePoints = useMemo(
    () => smoothRecordedRouteForDisplay(visibleRoutePoints),
    [visibleRoutePoints],
  );
  const smoothedPlannedRoutePoints = useMemo(
    () => simplifyRouteForDisplay(plannedRoutePoints),
    [plannedRoutePoints],
  );
  const smoothedExtraRoutePoints = useMemo(
    () => smoothRecordedRouteForDisplay(extraRoutePoints),
    [extraRoutePoints],
  );
  const smoothedSavedRouteGroups = useMemo(
    () => displaySavedRouteGroups
      .filter((group) => group.coordinates.length >= 2)
      .map((group) => ({
        type: group.type,
        coordinates: smoothRecordedRouteForDisplay(group.coordinates),
      })),
    [displaySavedRouteGroups],
  );
  const smoothedRunningRouteGroups = useMemo(() => {
    if (cropStartIndex !== undefined && cropEndIndex !== undefined) {
      return smoothedVisibleRoutePoints.length >= 2 ? [smoothedVisibleRoutePoints] : [];
    }
    if (useSavedRouteGroups) {
      return smoothedSavedRouteGroups
        .filter((group) => group.type === 'running')
        .map((group) => group.coordinates);
    }
    if (useUnifiedRoute) {
      const coordinates = routePoints.length >= 2
        ? smoothedVisibleRoutePoints
        : backendRunningRouteGroups.flat();
      return coordinates.length >= 2 ? [smoothRecordedRouteForDisplay(coordinates)] : [];
    }
    if (backendRunningRouteGroups.length > 0) {
      return backendRunningRouteGroups.map(smoothRecordedRouteForDisplay);
    }
    if (plannedRoutePoints.length >= 2 || extraRoutePoints.length >= 2) return [];
    return smoothedVisibleRoutePoints.length >= 2 ? [smoothedVisibleRoutePoints] : [];
  }, [
    backendRunningRouteGroups,
    cropEndIndex,
    cropStartIndex,
    extraRoutePoints.length,
    plannedRoutePoints.length,
    smoothedSavedRouteGroups,
    smoothedVisibleRoutePoints,
    routePoints.length,
    useUnifiedRoute,
    useSavedRouteGroups,
  ]);
  const showPlannedRoute = useMemo(
    () => smoothedPlannedRoutePoints.length > 1
      && !areRoutesOverlapping(smoothedPlannedRoutePoints, smoothedRunningRouteGroups),
    [smoothedPlannedRoutePoints, smoothedRunningRouteGroups],
  );
  const savedPauseMarkers = useMemo(() => {
    const eventMarkers = (pauseEvents ?? []).flatMap((event, index) => {
      const sequence = event.sequence ?? index + 1;
      const pauseLocation = toRouteCoordinate(event.pause_location);
      const resumeLocation = toRouteCoordinate(event.resume_location);
      return [
        ...(pauseLocation ? [{
          key: `pause-${sequence}`,
          title: 'Paused',
          coordinate: pauseLocation,
        }] : []),
        ...(resumeLocation ? [{
          key: `resume-${sequence}`,
          title: 'Resumed',
          coordinate: resumeLocation,
        }] : []),
      ];
    });
    if (eventMarkers.length > 0) return eventMarkers;

    const pointsByPause = new Map<number, RouteCoordinate[]>();
    (pausePoints ?? []).forEach((point) => {
      const coordinate = toRouteCoordinate(point);
      if (!coordinate) return;
      const sequence = point.pause_sequence ?? 1;
      const points = pointsByPause.get(sequence) ?? [];
      points.push(coordinate);
      pointsByPause.set(sequence, points);
    });
    if (pointsByPause.size > 0) {
      return [...pointsByPause.entries()].flatMap(([sequence, points]) => {
        const first = points[0];
        const last = points.at(-1);
        if (!first) return [];
        return [
          { key: `pause-${sequence}`, title: 'Paused', coordinate: first },
          ...(last && last !== first
            ? [{ key: `resume-${sequence}`, title: 'Resumed', coordinate: last }]
            : []),
        ];
      });
    }

    return backendPauseRouteGroups.flatMap((points, index) => {
      const first = points[0];
      const last = points.at(-1);
      if (!first) return [];
      const sequence = pauseRoutes?.[index]?.sequence ?? index + 1;
      return [
        { key: `pause-${sequence}`, title: 'Paused', coordinate: first },
        ...(last && last !== first
          ? [{ key: `resume-${sequence}`, title: 'Resumed', coordinate: last }]
          : []),
      ];
    });
  }, [backendPauseRouteGroups, pauseEvents, pausePoints, pauseRoutes]);
  const smoothedPauseRouteGroups = useMemo(
    () => useSavedRouteGroups
      ? smoothedSavedRouteGroups
        .filter((group) => group.type === 'pause')
        .map((group) => group.coordinates)
      : backendPauseRouteGroups.map(simplifyRouteForDisplay),
    [backendPauseRouteGroups, smoothedSavedRouteGroups, useSavedRouteGroups],
  );
  const smoothedExtraRouteGroups = useMemo(
    () => useSavedRouteGroups
      ? smoothedSavedRouteGroups
        .filter((group) => group.type === 'extra')
        .map((group) => group.coordinates)
      : smoothedExtraRoutePoints.length >= 2 ? [smoothedExtraRoutePoints] : [],
    [smoothedExtraRoutePoints, smoothedSavedRouteGroups, useSavedRouteGroups],
  );
  const allRouteCoordinates = useMemo(() => [
    ...(useSavedRouteGroups
      ? smoothedSavedRouteGroups.flatMap((group) => group.coordinates)
      : [
        ...smoothedRunningRouteGroups.flat(),
        ...smoothedPauseRouteGroups.flat(),
      ]),
    ...(showPlannedRoute ? smoothedPlannedRoutePoints : []),
    ...(useSavedRouteGroups ? [] : smoothedExtraRouteGroups.flat()),
  ], [
    smoothedExtraRouteGroups,
    smoothedPauseRouteGroups,
    smoothedPlannedRoutePoints,
    smoothedRunningRouteGroups,
    smoothedSavedRouteGroups,
    showPlannedRoute,
    useSavedRouteGroups,
  ]);

  const fitRoute = useCallback(() => {
    if (!mapRef.current || allRouteCoordinates.length < 2) return;

    mapRef.current.fitToCoordinates(allRouteCoordinates, {
      edgePadding: variant === 'preview'
        ? { top: 16, right: 16, bottom: 16, left: 16 }
        : { top: 36, right: 36, bottom: 36, left: 36 },
      animated: false,
    });
  }, [allRouteCoordinates, variant]);

  const fitFullScreenRoute = useCallback(() => {
    if (!fullScreenMapRef.current || allRouteCoordinates.length < 2) return;

    fullScreenMapRef.current.fitToCoordinates(allRouteCoordinates, {
      edgePadding: {
        top: 130,
        right: 36,
        bottom: activityStats ? 140 : 60,
        left: 36,
      },
      animated: true,
    });
  }, [allRouteCoordinates, activityStats]);

  useEffect(() => {
    if (!mapReady || allRouteCoordinates.length < 2) return;
    const frame = requestAnimationFrame(fitRoute);
    return () => cancelAnimationFrame(frame);
  }, [allRouteCoordinates.length, fitRoute, mapReady]);

  useEffect(() => {
    if (!fullScreenVisible || !fullScreenMapReady || allRouteCoordinates.length < 2) return;
    const timer = setTimeout(() => {
      fitFullScreenRoute();
    }, 350);
    return () => clearTimeout(timer);
  }, [allRouteCoordinates.length, fitFullScreenRoute, fullScreenMapReady, fullScreenVisible]);

  const handleMapPress = () => {
    if (onPress) {
      onPress();
      return;
    }
    if (isFullScreenEnabled) {
      setFullScreenVisible(true);
    }
  };

  const runningCoordinates = smoothedRunningRouteGroups.flat();
  const pauseCoordinates = smoothedPauseRouteGroups.flat();
  const routePointCoordinates = useSavedRouteGroups
    ? smoothedSavedRouteGroups
      .filter((group) => group.type === 'running')
      .flatMap((group) => group.coordinates)
    : [];
  const extraCoordinates = smoothedExtraRouteGroups.flat();
  const firstPoint = routePointCoordinates[0]
    ?? runningCoordinates[0]
    ?? pauseCoordinates[0]
    ?? smoothedPlannedRoutePoints[0]
    ?? extraCoordinates[0];
  const lastPoint = routePointCoordinates.at(-1)
    ?? runningCoordinates.at(-1)
    ?? pauseCoordinates.at(-1)
    ?? smoothedPlannedRoutePoints.at(-1)
    ?? extraCoordinates.at(-1);
  const previewRouteGroups = useMemo(() => [
    ...(useSavedRouteGroups
      ? smoothedSavedRouteGroups
      : smoothedRunningRouteGroups.map((coordinates) => ({ type: 'running' as const, coordinates }))
    ).filter((group) => group.type === 'running'),
    ...(useSavedRouteGroups
      ? smoothedSavedRouteGroups
      : smoothedPauseRouteGroups.map((coordinates) => ({ type: 'pause' as const, coordinates }))
    ).filter((group) => group.type === 'pause'),
    ...(showPlannedRoute ? [{ type: 'planned' as const, coordinates: smoothedPlannedRoutePoints }] : []),
    ...(useSavedRouteGroups
      ? smoothedSavedRouteGroups
      : smoothedExtraRouteGroups.map((coordinates) => ({ type: 'extra' as const, coordinates }))
    ).filter((group) => group.type === 'extra'),
  ].filter((group) => group.coordinates.length >= 2), [
    showPlannedRoute,
    smoothedExtraRouteGroups,
    smoothedPauseRouteGroups,
    smoothedPlannedRoutePoints,
    smoothedRunningRouteGroups,
    smoothedSavedRouteGroups,
    useSavedRouteGroups,
  ]);
  const previewProjection = useMemo(() => {
    const width = compactPreview ? compactPreviewWidth : 140;
    const height = compactPreview ? 130 : 140;
    const padding = compactPreview ? 18 : 25;
    const points = previewRouteGroups.flatMap((group) => group.coordinates);
    if (points.length < 2) return null;

    const referenceLatitude = points.reduce((total, point) => total + point.latitude, 0) / points.length;
    const longitudeScale = Math.max(0.01, Math.cos((referenceLatitude * Math.PI) / 180));
    const projected = points.map((point) => ({
      x: point.longitude * longitudeScale,
      y: -point.latitude,
    }));
    const bounds = projected.reduce((current, point) => ({
      minX: Math.min(current.minX, point.x),
      maxX: Math.max(current.maxX, point.x),
      minY: Math.min(current.minY, point.y),
      maxY: Math.max(current.maxY, point.y),
    }), {
      minX: Number.POSITIVE_INFINITY,
      maxX: Number.NEGATIVE_INFINITY,
      minY: Number.POSITIVE_INFINITY,
      maxY: Number.NEGATIVE_INFINITY,
    });
    const { minX, maxX, minY, maxY } = bounds;
    const spanX = Math.max(maxX - minX, 0.000001);
    const spanY = Math.max(maxY - minY, 0.000001);
    const scale = Math.min((width - padding * 2) / spanX, (height - padding * 2) / spanY);
    const offsetX = (width - spanX * scale) / 2;
    const offsetY = (height - spanY * scale) / 2;
    const project = (point: RouteCoordinate) => ({
      x: offsetX + (point.longitude * longitudeScale - minX) * scale,
      y: offsetY + (-point.latitude - minY) * scale,
    });

    return {
      width,
      height,
      routes: previewRouteGroups.map((group, index) => ({
        key: `${group.type}-${index}-${group.coordinates.length}`,
        color: group.type === 'pause' ? '#FB7185' : group.type === 'extra' ? '#CBD5E1' : '#34D399',
        path: group.coordinates.map((point, pointIndex) => {
          const projectedPoint = project(point);
          return `${pointIndex === 0 ? 'M' : 'L'}${projectedPoint.x.toFixed(2)},${projectedPoint.y.toFixed(2)}`;
        }).join(' '),
      })),
      start: firstPoint ? project(firstPoint) : null,
      finish: lastPoint ? project(lastPoint) : null,
    };
  }, [compactPreview, compactPreviewWidth, firstPoint, lastPoint, previewRouteGroups]);

  if (allRouteCoordinates.length === 0) {
    return (
      <View style={[styles.emptyRoute, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.emptyRouteText, { color: colors.textSecondary }]}>No saved route is available for this workout.</Text>
      </View>
    );
  }

  return (
    <>
      <View
        style={[
          variant === 'preview'
            ? styles.previewMapFrame
            : [styles.mapContainer, { height: detailMapHeight }],
          variant === 'preview' && styles.previewMapContainer,
          variant === 'preview' && compactPreview && [styles.compactPreviewMapContainer, { height: compactPreviewHeight }],
        ]}
      >
        {variant === 'preview' && previewProjection && (routeOnly || !googleMapPreview) ? (
          <Svg
            width="100%"
            height="100%"
            viewBox={`0 0 ${previewProjection.width} ${previewProjection.height}`}
            preserveAspectRatio="xMidYMid meet"
          >
            <Defs>
              <LinearGradient id="activityPreviewBackground" x1="0" y1="0" x2="1" y2="1">
                <Stop offset="0" stopColor={isDark ? '#132B2A' : '#E5F8EF'} />
                <Stop offset="0.55" stopColor={isDark ? '#1A3833' : '#D8F1E7'} />
                <Stop offset="1" stopColor={isDark ? '#20352D' : '#CBE9DC'} />
              </LinearGradient>
              <LinearGradient id="activityPreviewRoute" x1="0" y1="0" x2="1" y2="1">
                <Stop offset="0" stopColor="#A3F766" />
                <Stop offset="1" stopColor="#10B981" />
              </LinearGradient>
            </Defs>
            <Rect
              width={previewProjection.width}
              height={previewProjection.height}
              fill={routeOnly ? (isDark ? '#111827' : '#F3F4F6') : 'url(#activityPreviewBackground)'}
            />
            {!routeOnly ? (
              <>
                <Path
                  d={compactPreview
                    ? `M-12 ${previewProjection.height * 0.3} C${previewProjection.width * 0.18} ${previewProjection.height * 0.12} ${previewProjection.width * 0.32} ${previewProjection.height * 0.48} ${previewProjection.width * 0.5} ${previewProjection.height * 0.3} S${previewProjection.width * 0.82} ${previewProjection.height * 0.12} ${previewProjection.width + 12} ${previewProjection.height * 0.3} M-12 ${previewProjection.height * 0.53} C${previewProjection.width * 0.18} ${previewProjection.height * 0.35} ${previewProjection.width * 0.32} ${previewProjection.height * 0.7} ${previewProjection.width * 0.5} ${previewProjection.height * 0.53} S${previewProjection.width * 0.82} ${previewProjection.height * 0.35} ${previewProjection.width + 12} ${previewProjection.height * 0.53} M-12 ${previewProjection.height * 0.82} C${previewProjection.width * 0.18} ${previewProjection.height * 0.64} ${previewProjection.width * 0.32} ${previewProjection.height} ${previewProjection.width * 0.5} ${previewProjection.height * 0.82} S${previewProjection.width * 0.82} ${previewProjection.height * 0.64} ${previewProjection.width + 12} ${previewProjection.height * 0.82}`
                    : 'M-12 42 C18 20 40 56 70 35 S122 20 154 42 M-12 60 C18 38 40 74 70 53 S122 38 154 60 M-12 112 C18 90 40 126 70 105 S122 90 154 112'}
                  fill="none"
                  stroke={isDark ? '#B7F7DA' : '#39856B'}
                  strokeWidth={0.8}
                  opacity={isDark ? 0.1 : 0.13}
                />
                <Circle cx={compactPreview ? previewProjection.width * 0.82 : 116} cy={compactPreview ? previewProjection.height * 0.22 : 27} r={compactPreview ? previewProjection.height * 0.24 : 25} fill={isDark ? '#6EE7B7' : '#34D399'} opacity={0.08} />
                <Circle cx={compactPreview ? previewProjection.width * 0.82 : 116} cy={compactPreview ? previewProjection.height * 0.22 : 27} r={compactPreview ? previewProjection.height * 0.16 : 17} fill="none" stroke={isDark ? '#A7F3D0' : '#047857'} strokeWidth={0.8} opacity={0.15} />
                <Circle cx={compactPreview ? previewProjection.width * 0.17 : 24} cy={compactPreview ? previewProjection.height * 0.78 : 116} r={compactPreview ? previewProjection.height * 0.18 : 19} fill="none" stroke={isDark ? '#A7F3D0' : '#047857'} strokeWidth={0.8} opacity={0.12} />
                <Path d={compactPreview
                  ? `M0 ${previewProjection.height / 2} H${previewProjection.width} M${previewProjection.width / 2} 0 V${previewProjection.height}`
                  : 'M0 70 H140 M70 0 V140'} stroke={isDark ? '#D1FAE5' : '#166534'} strokeWidth={0.6} opacity={0.07} />
              </>
            ) : null}
            {previewProjection.routes.map((route) => (
              <Path
                key={`${route.key}-glow`}
                d={route.path}
                fill="none"
                stroke={route.color}
                strokeWidth={13 * previewRouteWidthScale}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.2}
              />
            ))}
            {previewProjection.routes.map((route) => (
              <Path
                key={`${route.key}-casing`}
                d={route.path}
                fill="none"
                stroke={isDark ? '#0B1C1B' : '#FFFFFF'}
                strokeWidth={8 * previewRouteWidthScale}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.9}
              />
            ))}
            {previewProjection.routes.map((route) => (
              <Path
                key={route.key}
                d={route.path}
                fill="none"
                stroke={route.key.startsWith('pause-') ? route.color : 'url(#activityPreviewRoute)'}
                strokeWidth={4.5 * previewRouteWidthScale}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
            {previewProjection.start && (
              <>
                <Circle cx={previewProjection.start.x} cy={previewProjection.start.y} r={7 * previewRouteWidthScale} fill="#FFFFFF" opacity={0.96} />
                <Circle cx={previewProjection.start.x} cy={previewProjection.start.y} r={4.5 * previewRouteWidthScale} fill="#10B981" />
                <SvgText x={previewProjection.start.x} y={previewProjection.start.y + 1.8 * previewRouteWidthScale} textAnchor="middle" fill="#FFFFFF" fontSize={5 * previewRouteWidthScale} fontWeight="bold">S</SvgText>
              </>
            )}
            {previewProjection.finish && (
              <>
                <Circle cx={previewProjection.finish.x} cy={previewProjection.finish.y} r={7 * previewRouteWidthScale} fill="#FFFFFF" opacity={0.96} />
                <Circle cx={previewProjection.finish.x} cy={previewProjection.finish.y} r={4.5 * previewRouteWidthScale} fill="#F43F5E" />
                <SvgText x={previewProjection.finish.x} y={previewProjection.finish.y + 1.8 * previewRouteWidthScale} textAnchor="middle" fill="#FFFFFF" fontSize={4.5 * previewRouteWidthScale} fontWeight="bold">F</SvgText>
              </>
            )}
          </Svg>
        ) : (
        <MapView
          ref={mapRef}
          provider={PROVIDER_GOOGLE}
          mapType={routeOnly ? 'none' : mapType}
          style={styles.map}
          pointerEvents={interactive ? 'auto' : 'none'}
          initialRegion={{
            latitude: firstPoint.latitude,
            longitude: firstPoint.longitude,
            latitudeDelta: 0.015,
            longitudeDelta: 0.015,
          }}
          onMapReady={() => setMapReady(true)}
          scrollEnabled={interactive && (!isFullScreenEnabled || googleMapPreview)}
          zoomEnabled={interactive && (!isFullScreenEnabled || googleMapPreview)}
          pitchEnabled={interactive && (!isFullScreenEnabled || googleMapPreview)}
          rotateEnabled={interactive && (!isFullScreenEnabled || googleMapPreview)}
        >
          {(useSavedRouteGroups
            ? smoothedSavedRouteGroups.filter((group) => group.type === 'running')
            : smoothedRunningRouteGroups.map((coordinates) => ({ type: 'running' as const, coordinates }))
          ).map(({ coordinates }, index) => (
            <Polyline
              key={`running-route-${index}`}
              coordinates={coordinates}
              strokeColor="#35C72B"
              strokeWidth={3}
            />
          ))}
          {(useSavedRouteGroups
            ? smoothedSavedRouteGroups.filter((group) => group.type === 'pause')
            : smoothedPauseRouteGroups.map((coordinates) => ({ type: 'pause' as const, coordinates }))
          ).map(({ coordinates }, index) => (
            <Polyline
              key={`pause-route-${index}-${pauseRoutes?.[index]?.sequence ?? index + 1}`}
              coordinates={coordinates}
              strokeColor="#EF4444"
              strokeWidth={3}
            />
          ))}
          {showPlannedRoute && (
            <Polyline coordinates={smoothedPlannedRoutePoints} strokeColor="#35C72B" strokeWidth={3} />
          )}
          {smoothedExtraRouteGroups.map((coordinates, index) => (
            <Polyline
              key={`extra-route-${index}`}
              coordinates={coordinates}
              strokeColor="#9CA3AF"
              strokeWidth={3}
            />
          ))}
          {savedPauseMarkers.map((marker) => (
            <Marker
              key={marker.key}
              coordinate={marker.coordinate}
              title={marker.title}
              anchor={{ x: 0.5, y: 0.5 }}
            >
              <View style={[styles.pauseMarker, variant === 'preview' && styles.previewPauseMarker]} />
            </Marker>
          ))}
          {firstPoint && (
            <Marker coordinate={firstPoint} anchor={{ x: 0.5, y: 0.5 }} title="Start">
              <View style={styles.startDotMarker}>
                <View style={styles.startDotInner} />
              </View>
            </Marker>
          )}
          {lastPoint && (
            <Marker coordinate={lastPoint} anchor={{ x: 0.5, y: 0.5 }} title="Finish">
              <View style={styles.finishDotMarker}>
                <View style={styles.finishDotInner} />
              </View>
            </Marker>
          )}
        </MapView>
        )}

        {isFullScreenEnabled && (
          <TouchableOpacity
            activeOpacity={0.88}
            onPress={handleMapPress}
            style={styles.expandOverlay}
            accessibilityRole="button"
            accessibilityLabel="Tap to view route map in full screen"
          >
            <View
              style={[
                styles.expandBadge,
                {
                  backgroundColor: isDark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.94)',
                  borderColor: colors.border,
                },
              ]}
            >
              <Feather name="maximize-2" size={13} color={colors.text} />
              <Text style={[styles.expandBadgeText, { color: colors.text }]}>Full Screen</Text>
            </View>
          </TouchableOpacity>
        )}
      </View>

      {isFullScreenEnabled && (
        <Modal
          visible={fullScreenVisible}
          animationType="slide"
          onRequestClose={() => setFullScreenVisible(false)}
          statusBarTranslucent
        >
          <View style={[styles.fullScreenContainer, { backgroundColor: colors.background }]}>
            <StatusBar
              barStyle={isDark ? 'light-content' : 'dark-content'}
              backgroundColor="transparent"
              translucent
            />

            <MapView
              ref={fullScreenMapRef}
              provider={PROVIDER_GOOGLE}
              mapType={mapType}
              style={StyleSheet.absoluteFill}
              initialRegion={{
                latitude: firstPoint.latitude,
                longitude: firstPoint.longitude,
                latitudeDelta: 0.015,
                longitudeDelta: 0.015,
              }}
              onMapReady={() => setFullScreenMapReady(true)}
              showsCompass
              showsScale
              zoomEnabled
              scrollEnabled
              pitchEnabled
              rotateEnabled
            >
              {(useSavedRouteGroups
                ? smoothedSavedRouteGroups.filter((group) => group.type === 'running')
                : smoothedRunningRouteGroups.map((coordinates) => ({ type: 'running' as const, coordinates }))
              ).map(({ coordinates }, index) => (
                <Polyline
                  key={`fs-running-route-${index}`}
                  coordinates={coordinates}
                  strokeColor="#35C72B"
                  strokeWidth={4}
                />
              ))}
              {(useSavedRouteGroups
                ? smoothedSavedRouteGroups.filter((group) => group.type === 'pause')
                : smoothedPauseRouteGroups.map((coordinates) => ({ type: 'pause' as const, coordinates }))
              ).map(({ coordinates }, index) => (
                <Polyline
                  key={`fs-pause-route-${index}-${pauseRoutes?.[index]?.sequence ?? index + 1}`}
                  coordinates={coordinates}
                  strokeColor="#EF4444"
                  strokeWidth={4}
                />
              ))}
              {showPlannedRoute && (
                <Polyline coordinates={smoothedPlannedRoutePoints} strokeColor="#35C72B" strokeWidth={4} />
              )}
              {smoothedExtraRouteGroups.map((coordinates, index) => (
                <Polyline
                  key={`fs-extra-route-${index}`}
                  coordinates={coordinates}
                  strokeColor="#9CA3AF"
                  strokeWidth={4}
                />
              ))}
              {savedPauseMarkers.map((marker) => (
                <Marker
                  key={`fs-${marker.key}`}
                  coordinate={marker.coordinate}
                  title={marker.title}
                  anchor={{ x: 0.5, y: 0.5 }}
                >
                  <View style={styles.pauseMarker} />
                </Marker>
              ))}
              {firstPoint && (
                <Marker coordinate={firstPoint} anchor={{ x: 0.5, y: 0.5 }} title="Start">
                  <View style={styles.startDotMarker}>
                    <View style={styles.startDotInner} />
                  </View>
                </Marker>
              )}
              {lastPoint && (
                <Marker coordinate={lastPoint} anchor={{ x: 0.5, y: 0.5 }} title="Finish">
                  <View style={styles.finishDotMarker}>
                    <View style={styles.finishDotInner} />
                  </View>
                </Marker>
              )}
            </MapView>

            <SafeAreaView edges={['top']} style={styles.fullScreenTopSafeArea}>
              <View style={styles.fullScreenHeader}>
                <TouchableOpacity
                  onPress={() => setFullScreenVisible(false)}
                  style={[
                    styles.controlButton,
                    {
                      backgroundColor: isDark ? 'rgba(24, 26, 28, 0.88)' : 'rgba(255, 255, 255, 0.94)',
                      borderColor: colors.border,
                    },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Close full screen map"
                >
                  <Feather name="arrow-left" size={22} color={colors.text} />
                </TouchableOpacity>

                <View
                  style={[
                    styles.fullScreenTitleBadge,
                    {
                      backgroundColor: isDark ? 'rgba(24, 26, 28, 0.88)' : 'rgba(255, 255, 255, 0.94)',
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text style={[styles.fullScreenTitleText, { color: colors.text }]}>Route View</Text>
                  {activityStats?.distance !== undefined && (
                    <Text style={[styles.fullScreenDistanceText, { color: colors.primary }]}>
                      {formatActivityDistanceFromMeters(activityStats.distance, distanceUnit)}
                    </Text>
                  )}
                </View>

                <View style={styles.topRightControls}>
                  <TouchableOpacity
                    onPress={() => setMapType((prev) => (prev === 'standard' ? 'hybrid' : 'standard'))}
                    style={[
                      styles.controlButton,
                      {
                        backgroundColor: isDark ? 'rgba(24, 26, 28, 0.88)' : 'rgba(255, 255, 255, 0.94)',
                        borderColor: colors.border,
                      },
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Toggle satellite view"
                  >
                    <Feather name="layers" size={20} color={mapType === 'hybrid' ? colors.primary : colors.text} />
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={fitFullScreenRoute}
                    style={[
                      styles.controlButton,
                      {
                        backgroundColor: isDark ? 'rgba(24, 26, 28, 0.88)' : 'rgba(255, 255, 255, 0.94)',
                        borderColor: colors.border,
                      },
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Re-center route"
                  >
                    <Feather name="crosshair" size={20} color={colors.primary} />
                  </TouchableOpacity>
                </View>
              </View>
            </SafeAreaView>

            {activityStats && (
              <SafeAreaView edges={['bottom']} style={styles.fullScreenBottomSafeArea}>
                <View
                  style={[
                    styles.floatingStatsPanel,
                    {
                      backgroundColor: isDark ? 'rgba(24, 26, 28, 0.92)' : 'rgba(255, 255, 255, 0.96)',
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <View style={styles.statColumn}>
                    <Text style={[styles.statLabel, { color: colors.textSecondary }]}>Distance</Text>
                    <Text style={[styles.statValue, { color: colors.text }]}>
                      {formatActivityDistanceFromMeters(activityStats.distance, distanceUnit)}
                    </Text>
                  </View>

                  {activityStats.duration !== undefined && (
                    <View style={[styles.statColumn, styles.statDivider, { borderLeftColor: colors.border }]}>
                      <Text style={[styles.statLabel, { color: colors.textSecondary }]}>Time</Text>
                      <Text style={[styles.statValue, { color: colors.text }]}>
                        {formatDuration(activityStats.duration)}
                      </Text>
                    </View>
                  )}

                  {activityStats.pace !== undefined && (
                    <View style={[styles.statColumn, styles.statDivider, { borderLeftColor: colors.border }]}>
                      <Text style={[styles.statLabel, { color: colors.textSecondary }]}>Pace</Text>
                      <Text style={[styles.statValue, { color: colors.text }]}>
                        {formatPaceFromSecondsPerKm(activityStats.pace, distanceUnit)}
                      </Text>
                    </View>
                  )}

                  {activityStats.elevationGain !== undefined && (
                    <View style={[styles.statColumn, styles.statDivider, { borderLeftColor: colors.border }]}>
                      <Text style={[styles.statLabel, { color: colors.textSecondary }]}>Gain</Text>
                      <Text style={[styles.statValue, { color: colors.text }]}>
                        +{formatElevationFromMeters(activityStats.elevationGain, distanceUnit)}
                      </Text>
                    </View>
                  )}
                </View>
              </SafeAreaView>
            )}
          </View>
        </Modal>
      )}
    </>
  );
}

export default memo(ActivityRouteMap);

const styles = StyleSheet.create({
  mapContainer: {
    height: 255,
    overflow: 'hidden',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#35C72B',
    position: 'relative',
  },
  previewMapContainer: { aspectRatio: 1, borderRadius: 20, overflow: 'hidden', borderColor: 'rgba(34, 197, 94, 0.38)' },
  compactPreviewMapContainer: { width: '100%', height: 150, aspectRatio: undefined },
  previewMapFrame: { width: '100%', aspectRatio: 1 },
  map: { flex: 1 },
  emptyRoute: {
    minHeight: 120,
    borderRadius: 22,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  emptyRouteText: { fontSize: 15, textAlign: 'center' },
  pauseMarker: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: '#D1D5DB',
  },
  previewPauseMarker: { width: 10, height: 10, borderWidth: 1 },
  startDotMarker: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#22C55E',
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 3,
    elevation: 5,
  },
  startDotInner: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#FFFFFF',
  },
  finishDotMarker: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#EF4444',
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 3,
    elevation: 5,
  },
  finishDotInner: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#FFFFFF',
  },
  expandOverlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'flex-start',
    alignItems: 'flex-end',
    padding: 12,
  },
  expandBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    gap: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.22,
    shadowRadius: 3,
    elevation: 4,
  },
  expandBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  fullScreenContainer: {
    flex: 1,
    position: 'relative',
  },
  fullScreenTopSafeArea: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
  },
  fullScreenHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  controlButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 3,
    elevation: 4,
  },
  fullScreenTitleBadge: {
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 3,
    elevation: 4,
  },
  fullScreenTitleText: {
    fontSize: 14,
    fontWeight: '700',
  },
  fullScreenDistanceText: {
    fontSize: 12,
    fontWeight: '700',
    marginTop: 1,
  },
  topRightControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  fullScreenBottomSafeArea: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 10,
  },
  floatingStatsPanel: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: 22,
    borderWidth: 1,
    paddingVertical: 14,
    paddingHorizontal: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 6,
  },
  statColumn: {
    flex: 1,
    alignItems: 'center',
  },
  statDivider: {
    borderLeftWidth: 1,
  },
  statLabel: {
    fontSize: 12,
    marginBottom: 4,
  },
  statValue: {
    fontSize: 16,
    fontWeight: '700',
  },
});
