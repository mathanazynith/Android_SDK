import polyline from '@mapbox/polyline';
import api from '../../service/api';
import { storage } from '../../service/storage';
import { ActivityExtraSplits, ActivityLapRecord, ActivitySegmentSplits, ActivitySplit, SPLIT_DISTANCE_METERS } from '../types/activity';
import type { ActivitySubmissionPayload } from '../types/running';
import { calculateDistanceMeters } from '../utils/distance';
import { activityDistanceOverrides } from './activityDistanceOverrides';
import { activityManualLapOverrides } from './activityManualLapOverrides';
import { activityTimingOverrides } from './activityTimingOverrides';
import { toGpxActivityImportRequest, type GpxWorkoutPreview } from './gpxService';
import { RunningApiClient } from './runningApi';

export interface BackendGpsPoint {
  latitude: number;
  longitude: number;
  altitude?: number | null;
  accuracy?: number | null;
  speed?: number | null;
  heading?: number | null;
  timestamp?: string;
  is_extra_distance?: boolean;
  is_paused?: boolean;
  pause_sequence?: number | null;
}

export interface BackendPolylineRoute {
  sequence: number;
  encoded_polyline: string | null;
  point_count: number;
}

export interface BackendPauseEvent {
  sequence?: number;
  paused_at?: string;
  resumed_at?: string | null;
  duration_s?: number | null;
  pause_location?: BackendGpsPoint | { latitude?: number; longitude?: number } | null;
  resume_location?: BackendGpsPoint | { latitude?: number; longitude?: number } | null;
}

const getPointTimestamp = (point: BackendGpsPoint): number | null => {
  if (!point.timestamp) return null;
  const timestamp = Date.parse(point.timestamp);
  return Number.isFinite(timestamp) ? timestamp : null;
};

const createSplitsFromGpsPoints = (
  points: BackendGpsPoint[],
  splitDistanceMeters: number,
  targetDistanceMeters?: number,
  targetTimeSeconds?: number,
): ActivitySplit[] => {
  if (!Number.isFinite(splitDistanceMeters) || splitDistanceMeters <= 0) return [];
  if (points.length < 2) return [];

  let rawTotalDistance = 0;
  let rawTotalTime = 0;
  for (let index = 1; index < points.length; index += 1) {
    const d = calculateDistanceMeters(points[index - 1], points[index]);
    if (Number.isFinite(d) && d > 0) rawTotalDistance += d;
    const t0 = getPointTimestamp(points[index - 1]);
    const t1 = getPointTimestamp(points[index]);
    if (t0 !== null && t1 !== null && t1 > t0) rawTotalTime += (t1 - t0) / 1000;
  }
  if (rawTotalDistance <= 0) return [];

  const hasTargetDistance = Number.isFinite(targetDistanceMeters) && (targetDistanceMeters ?? 0) > 0;
  const distanceScale = hasTargetDistance ? targetDistanceMeters! / rawTotalDistance : 1;
  const effectiveTotalDistance = hasTargetDistance ? targetDistanceMeters! : rawTotalDistance;

  const hasTargetTime = Number.isFinite(targetTimeSeconds) && (targetTimeSeconds ?? 0) > 0;
  const timeScale = hasTargetTime && rawTotalTime > 0 ? targetTimeSeconds! / rawTotalTime : 1;

  const splits: ActivitySplit[] = [];
  let splitNumber = 1;
  let splitDistance = 0;
  let splitTime = 0;

  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    const rawDistance = calculateDistanceMeters(previous, current);
    if (!Number.isFinite(rawDistance) || rawDistance <= 0) continue;

    const previousTime = getPointTimestamp(previous);
    const currentTime = getPointTimestamp(current);
    const rawIntervalTime = previousTime !== null && currentTime !== null
      ? Math.max(0, (currentTime - previousTime) / 1000)
      : 0;
    let remainingDistance = rawDistance * distanceScale;
    let remainingTime = rawIntervalTime * timeScale;

    while (remainingDistance > 0) {
      const distanceToBoundary = splitDistanceMeters - splitDistance;
      const distancePart = Math.min(distanceToBoundary, remainingDistance);
      const timePart = remainingDistance > 0
        ? remainingTime * (distancePart / remainingDistance)
        : 0;
      splitDistance += distancePart;
      splitTime += timePart;
      remainingDistance -= distancePart;
      remainingTime -= timePart;

      if (splitDistance >= splitDistanceMeters - 0.000001) {
        splits.push({
          split_number: splitNumber,
          distance_m: splitDistanceMeters,
          time_s: splitTime,
          pace_s_per_km: splitTime / (splitDistanceMeters / 1000),
        });
        splitNumber += 1;
        splitDistance = 0;
        splitTime = 0;
      }
    }
  }

  if (splitDistance > 0.000001) {
    const completedDistance = splits.reduce((total, split) => total + split.distance_m, 0);
    const finalDistance = hasTargetDistance
      ? Math.max(0, effectiveTotalDistance - completedDistance)
      : splitDistance;
    if (finalDistance > 0) {
      splits.push({
        split_number: splitNumber,
        distance_m: finalDistance,
        time_s: splitTime,
        pace_s_per_km: splitTime / (finalDistance / 1000),
      });
    }
  }

  return splits;
};

const getActivityPoints = (value: Record<string, unknown>): BackendGpsPoint[] => {
  const route = value.route && typeof value.route === 'object'
    ? value.route as Record<string, unknown>
    : {};
  const candidates = [value.gps_points, value.points, value.coordinates, route.points, route.gps_points, route.coordinates];
  const points = candidates.find((candidate): candidate is BackendGpsPoint[] => (
    Array.isArray(candidate) && candidate.length >= 2
  ));
  return points ?? [];
};

const getLapGpsPoints = (value: Record<string, unknown>): BackendGpsPoint[] => {
  const route = value.route && typeof value.route === 'object'
    ? value.route as Record<string, unknown>
    : {};
  const candidates = [value.gps_points, value.points, value.coordinates, route.points, route.gps_points, route.coordinates];
  return candidates.find((candidate): candidate is BackendGpsPoint[] => (
    Array.isArray(candidate) && candidate.length > 0
  )) ?? [];
};

const isExtraDistanceFlag = (value: unknown): boolean => (
  value === true
  || value === 1
  || (typeof value === 'string' && ['true', '1'].includes(value.trim().toLowerCase()))
);

const isExtraManualLapEvent = (
  item: Record<string, unknown>,
  points: BackendGpsPoint[],
): boolean => {
  if (item.is_extra_distance !== undefined && item.is_extra_distance !== null) {
    return isExtraDistanceFlag(item.is_extra_distance);
  }

  const extraStart = points
    .filter((point) => isExtraDistanceFlag(point.is_extra_distance))
    .map((point) => parseTimestamp(point.timestamp))
    .filter((timestamp): timestamp is number => timestamp !== null)
    .sort((left, right) => left - right)[0];
  const eventTimestamp = parseTimestamp(item.timestamp ?? item.ended_at);
  return extraStart !== undefined && eventTimestamp !== null && eventTimestamp >= extraStart;
};

const parseTimestamp = (value: unknown): number | null => {
  const timestamp = typeof value === 'number'
    ? value
    : typeof value === 'string'
      ? Date.parse(value)
      : Number.NaN;
  return Number.isFinite(timestamp) ? timestamp : null;
};

const optionalNumber = (...values: unknown[]): number | undefined => {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue;
    const number = Number(value);
    if (Number.isFinite(number) && number >= 0) return number;
  }
  return undefined;
};

const pauseSecondsBetween = (
  pauses: unknown[],
  intervalStart: number,
  intervalEnd: number,
  activityEnd: number,
): number => pauses.reduce<number>((total, pause) => {
  if (!pause || typeof pause !== 'object') return total;
  const value = pause as Record<string, unknown>;
  const pauseStart = parseTimestamp(value.paused_at);
  const pauseEnd = parseTimestamp(value.resumed_at) ?? activityEnd;
  if (pauseStart === null || pauseEnd <= pauseStart) return total;
  const overlap = Math.max(0, Math.min(intervalEnd, pauseEnd) - Math.max(intervalStart, pauseStart));
  return total + overlap / 1000;
}, 0);

const distanceBetweenPoints = (
  points: BackendGpsPoint[],
  intervalStart: number,
  intervalEnd: number,
): number | undefined => {
  let distance = 0;
  let foundTimedPair = false;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    if (previous.is_paused || current.is_paused || previous.is_extra_distance || current.is_extra_distance) continue;
    const previousTime = getPointTimestamp(previous);
    const currentTime = getPointTimestamp(current);
    if (previousTime === null || currentTime === null || currentTime <= previousTime) continue;
    const overlapStart = Math.max(intervalStart, previousTime);
    const overlapEnd = Math.min(intervalEnd, currentTime);
    if (overlapEnd <= overlapStart) continue;
    const segmentDistance = calculateDistanceMeters(previous, current);
    if (!Number.isFinite(segmentDistance) || segmentDistance <= 0) continue;
    distance += segmentDistance * ((overlapEnd - overlapStart) / (currentTime - previousTime));
    foundTimedPair = true;
  }
  return foundTimedPair ? distance : undefined;
};

const normalizeLapRecords = (
  value: Record<string, unknown>,
  includeManualEvents = true,
  includeWorkoutLaps = true,
  includeExtraManualEvents = false,
): ActivityLapRecord[] => {
  const backendLaps = includeWorkoutLaps && Array.isArray(value.laps) ? value.laps : [];
  const lapEvents = Array.isArray(value.lap_events) ? value.lap_events : [];
  const points = getLapGpsPoints(value);
  const pauses = Array.isArray(value.pause_events)
    ? value.pause_events
    : Array.isArray(value.pauses)
      ? value.pauses
      : [];
  const activityStart = parseTimestamp(value.start_time ?? value.started_at);
  const activityEnd = parseTimestamp(value.end_time ?? value.ended_at) ?? Date.now();

  const normalizedWorkoutLaps = backendLaps.flatMap((lap, index) => {
      if (!lap || typeof lap !== 'object') return [];
      const item = lap as Record<string, unknown>;
      const sequence = Math.max(1, Math.floor(toNumber(item.lap_number ?? item.event_number ?? item.sequence, index + 1)));
      const segmentType = String(item.segment_type ?? item.type ?? '').replace(/[-_]/g, ' ').trim();
      const segmentSequence = optionalNumber(item.segment_order ?? item.segment_sequence);
      const repeat = optionalNumber(item.repeat_number);
      const repeats = optionalNumber(item.total_repeats);
      const label = segmentType
        ? `${segmentType}${repeat !== undefined ? ` ${repeat}${repeats !== undefined ? `/${repeats}` : ''}` : ''}`
        : `Lap ${sequence}`;
      const distance = optionalNumber(item.distance_meters, item.distance_m, item.distance);
      const time = optionalNumber(item.duration_seconds, item.time_s, item.duration);
      const pace = optionalNumber(item.pace_seconds_per_km, item.pace_s_per_km, item.pace)
        ?? (distance !== undefined && distance > 0 && time !== undefined ? time / (distance / 1000) : undefined);
      return [{
        sequence,
        ...(segmentSequence !== undefined ? { segment_sequence: segmentSequence } : {}),
        label,
        timestamp: typeof item.timestamp === 'string' ? item.timestamp : undefined,
        distance_m: distance,
        time_s: time,
        pace_s_per_km: pace,
      }];
  });
  if (!includeManualEvents) return normalizedWorkoutLaps;

  let previousBoundary = activityStart;
  const normalizedManualLaps = lapEvents.flatMap((event, index) => {
    if (!event || typeof event !== 'object') return [];
    const item = event as Record<string, unknown>;
    if (isExtraManualLapEvent(item, points) !== includeExtraManualEvents) return [];
    const eventTimestamp = parseTimestamp(item.timestamp ?? item.ended_at);
    const sequence = Math.max(1, Math.floor(toNumber(
      item.manual_lap_number ?? item.split_number ?? item.event_number ?? item.sequence,
      index + 1,
    )));
    const distance = optionalNumber(item.distance_m, item.distance_meters, item.distance)
      ?? (eventTimestamp !== null && previousBoundary !== null
        ? distanceBetweenPoints(points, previousBoundary, eventTimestamp)
        : undefined);
    const suppliedTime = optionalNumber(item.time_s, item.duration_seconds, item.duration);
    const time = suppliedTime ?? (eventTimestamp !== null && previousBoundary !== null
      ? Math.max(0, (eventTimestamp - previousBoundary) / 1000
        - pauseSecondsBetween(pauses, previousBoundary, eventTimestamp, activityEnd))
      : undefined);
    const pace = optionalNumber(item.pace_s_per_km, item.pace)
      ?? (distance !== undefined && distance > 0 && time !== undefined ? time / (distance / 1000) : undefined);
    if (eventTimestamp !== null) previousBoundary = eventTimestamp;
    if (eventTimestamp === null && time === undefined && distance === undefined) return [];
    return [{
      sequence,
      label: `Lap ${sequence}`,
      timestamp: typeof item.timestamp === 'string' ? item.timestamp : undefined,
      distance_m: distance,
      time_s: time,
      pace_s_per_km: pace,
    }];
  });
  return [...normalizedWorkoutLaps, ...normalizedManualLaps];
};

const toNumber = (value: unknown, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const normalizeSplit = (value: unknown, index: number): ActivitySplit | null => {
  if (!value || typeof value !== 'object') return null;
  const split = value as Record<string, unknown>;
  const distance = toNumber(split.distance_m ?? split.distance);
  const time = toNumber(split.time_s ?? split.duration_s ?? split.duration);
  if (distance <= 0 || time < 0) return null;
  return {
    split_number: Math.max(1, Math.floor(toNumber(split.split_number, index + 1))),
    distance_m: distance,
    time_s: time,
    pace_s_per_km: toNumber(split.pace_s_per_km ?? split.pace, time / (distance / 1000)),
    ...((split.steps !== undefined ? split.steps : split.step_count) === null
      ? { steps: null }
      : (split.steps !== undefined ? split.steps : split.step_count) !== undefined
        ? { steps: toNumber(split.steps !== undefined ? split.steps : split.step_count) }
        : {}),
    ...(split.average_spm !== undefined
      ? { average_spm: split.average_spm === null ? null : toNumber(split.average_spm) }
      : {}),
    ...((split.cadence_spm ?? split.average_spm) === null
      ? { cadence_spm: null }
      : (split.cadence_spm ?? split.average_spm) !== undefined
        ? { cadence_spm: toNumber(split.cadence_spm ?? split.average_spm) }
        : {}),
  };
};

const normalizeSplits = (value: unknown): ActivitySplit[] =>
  Array.isArray(value)
    ? value.map((split, index) => normalizeSplit(split, index)).filter((split): split is ActivitySplit => split !== null)
    : [];

const isRecovery = (type: string) => ['RECOVERY', 'REST'].includes(type.replace(/[-_ ]/g, '').toUpperCase());

const repartitionSplits = (splits: ActivitySplit[], targetDistanceMeters: number = 1000): ActivitySplit[] => {
  if (splits.length === 0) return [];
  const totalDistance = splits.reduce((sum, s) => sum + s.distance_m, 0);
  const totalTime = splits.reduce((sum, s) => sum + s.time_s, 0);
  if (totalDistance <= 0) return [];

  // If total distance is <= targetDistanceMeters (1 km), keep as a single split
  if (totalDistance <= targetDistanceMeters + 0.000001) {
    if (splits.length === 1 && Math.abs(splits[0].distance_m - totalDistance) < 0.001) {
      return splits;
    }
    return [{
      split_number: 1,
      distance_m: totalDistance,
      time_s: totalTime,
      pace_s_per_km: totalDistance > 0 ? totalTime / (totalDistance / 1000) : 0,
    }];
  }

  // If already properly partitioned at targetDistanceMeters, keep as is
  const isAlreadyPartitioned = splits.every((split, idx) => {
    if (idx < splits.length - 1) {
      return Math.abs(split.distance_m - targetDistanceMeters) < 0.01;
    }
    return split.distance_m <= targetDistanceMeters + 0.01;
  });
  if (isAlreadyPartitioned) {
    return splits;
  }

  // Repartition into targetDistanceMeters (1000m) splits
  const repartitioned: ActivitySplit[] = [];
  let splitNumber = 1;
  let currentSplitDistance = 0;
  let currentSplitTime = 0;

  for (const split of splits) {
    let remainingDistance = split.distance_m;
    let remainingTime = split.time_s;

    while (remainingDistance > 0) {
      const distanceNeeded = targetDistanceMeters - currentSplitDistance;
      const takeDistance = Math.min(distanceNeeded, remainingDistance);
      const takeTime = remainingDistance > 0 ? remainingTime * (takeDistance / remainingDistance) : 0;

      currentSplitDistance += takeDistance;
      currentSplitTime += takeTime;
      remainingDistance -= takeDistance;
      remainingTime -= takeTime;

      if (currentSplitDistance >= targetDistanceMeters - 0.000001) {
        repartitioned.push({
          split_number: splitNumber,
          distance_m: targetDistanceMeters,
          time_s: currentSplitTime,
          pace_s_per_km: currentSplitTime / (targetDistanceMeters / 1000),
        });
        splitNumber += 1;
        currentSplitDistance = 0;
        currentSplitTime = 0;
      }
    }
  }

  if (currentSplitDistance > 0.000001) {
    repartitioned.push({
      split_number: splitNumber,
      distance_m: currentSplitDistance,
      time_s: currentSplitTime,
      pace_s_per_km: currentSplitTime / (currentSplitDistance / 1000),
    });
  }

  return repartitioned;
};

const createSplitsFromDistanceAndTime = (
  distanceMeters: number,
  timeSeconds: number,
  targetDistanceMeters: number = 1000,
): ActivitySplit[] => {
  if (distanceMeters <= 0 || timeSeconds < 0) return [];
  if (distanceMeters <= targetDistanceMeters + 0.000001) {
    return [{
      split_number: 1,
      distance_m: distanceMeters,
      time_s: timeSeconds,
      pace_s_per_km: distanceMeters > 0 ? timeSeconds / (distanceMeters / 1000) : 0,
    }];
  }

  const splits: ActivitySplit[] = [];
  let remainingDistance = distanceMeters;
  let remainingTime = timeSeconds;
  let splitNumber = 1;

  while (remainingDistance >= targetDistanceMeters - 0.000001) {
    const splitTime = distanceMeters > 0 ? timeSeconds * (targetDistanceMeters / distanceMeters) : 0;
    splits.push({
      split_number: splitNumber,
      distance_m: targetDistanceMeters,
      time_s: splitTime,
      pace_s_per_km: targetDistanceMeters > 0 ? splitTime / (targetDistanceMeters / 1000) : 0,
    });
    splitNumber += 1;
    remainingDistance -= targetDistanceMeters;
    remainingTime -= splitTime;
  }

  if (remainingDistance > 0.000001) {
    splits.push({
      split_number: splitNumber,
      distance_m: remainingDistance,
      time_s: Math.max(0, remainingTime),
      pace_s_per_km: remainingDistance > 0 ? Math.max(0, remainingTime) / (remainingDistance / 1000) : 0,
    });
  }

  return splits;
};

const normalizeSegment = (value: unknown, index: number): ActivitySegmentSplits | null => {
  if (!value || typeof value !== 'object') return null;
  const segment = value as Record<string, unknown>;
  const gpsPoints = Array.isArray(segment.gps_points)
    ? segment.gps_points as BackendGpsPoint[]
    : undefined;
  const type = String(segment.type ?? segment.segment_type ?? 'RUN').toUpperCase();
  const nestedRecovery = segment.recovery && typeof segment.recovery === 'object'
    ? normalizeSegment(segment.recovery, index + 1)
    : undefined;
  const sequence = Math.max(1, Math.floor(toNumber(segment.sequence ?? segment.segment_order, index + 1)));
  const laps = Array.isArray(segment.laps)
    ? segment.laps.flatMap((lap, lapIndex) => {
      if (!lap || typeof lap !== 'object') return [];
      const value = lap as Record<string, unknown>;
      const lapNumber = Math.max(1, Math.floor(toNumber(value.lap_number ?? value.sequence, lapIndex + 1)));
      const distance = optionalNumber(value.distance_m, value.distance_meters, value.distance);
      const time = optionalNumber(value.time_s, value.duration_seconds, value.time);
      const pace = optionalNumber(value.pace_s_per_km, value.pace_seconds_per_km, value.pace)
        ?? (distance !== undefined && distance > 0 && time !== undefined ? time / (distance / 1000) : undefined);
      const stepsValue = value.steps !== undefined ? value.steps : value.step_count;
      return [{
        sequence: lapNumber,
        segment_sequence: sequence,
        label: `Lap ${lapNumber}`,
        distance_m: distance,
        time_s: time,
        pace_s_per_km: pace,
        ...(stepsValue === null
          ? { steps: null }
          : stepsValue !== undefined
            ? { steps: toNumber(stepsValue) }
            : {}),
        ...(value.cadence_spm === null
          ? { cadence_spm: null }
          : value.cadence_spm !== undefined
            ? { cadence_spm: toNumber(value.cadence_spm) }
            : {}),
        splits: normalizeSplits(value.splits),
      }];
    })
    : undefined;
  return {
    id: typeof segment.id === 'string' || typeof segment.id === 'number' ? segment.id : undefined,
    sequence,
    type,
    planned_distance_m: toNumber(segment.planned_distance_m ?? segment.planned_distance ?? segment.rep_distance, 0) || undefined,
    completed_distance_m: toNumber(segment.completed_distance_m ?? segment.completed_distance ?? segment.distance_m, 0) || undefined,
    actual_time_s: toNumber(segment.actual_time_s ?? segment.time_s ?? segment.duration_s ?? segment.actual_time, 0) || undefined,
    actual_pace_s_per_km: toNumber(segment.actual_pace_s_per_km ?? segment.pace_s_per_km ?? segment.pace, 0) || undefined,
    splits: isRecovery(type) ? [] : normalizeSplits(segment.splits),
    laps,
    gps_points: gpsPoints,
    recovery: nestedRecovery ? { ...nestedRecovery, splits: [] } : undefined,
  };
};

export const normalizeActivitySplits = (activity: unknown): {
  segments: ActivitySegmentSplits[];
  extra: ActivityExtraSplits | null;
  laps: ActivityLapRecord[];
} => {
  const source = activity && typeof activity === 'object' && 'data' in activity
    ? (activity as { data?: unknown }).data
    : activity;
  const value = source && typeof source === 'object' ? source as Record<string, unknown> : {};
  const configuredSplitDistance = toNumber(value.split_distance_m, SPLIT_DISTANCE_METERS);
  const splitDistanceMeters = configuredSplitDistance > 0
    ? configuredSplitDistance
    : SPLIT_DISTANCE_METERS;
  const normalizedSegments = Array.isArray(value.segments)
    ? value.segments.map((segment, index) => normalizeSegment(segment, index)).filter((segment): segment is ActivitySegmentSplits => segment !== null)
    : [];
  const lapSplits = Array.isArray(value.laps)
    ? value.laps
      .map((lap, index) => {
        if (!lap || typeof lap !== 'object') return null;
        const lapValue = lap as Record<string, unknown>;
        return normalizeSplit({
          split_number: lapValue.repeat_number ?? index + 1,
          distance_m: lapValue.distance_meters ?? lapValue.distance_m,
          time_s: lapValue.duration_seconds ?? lapValue.time_s,
          pace_s_per_km: lapValue.pace_seconds_per_km ?? lapValue.pace_s_per_km,
        }, index);
      })
      .filter((split): split is ActivitySplit => split !== null)
    : [];
  const activityPoints = getActivityPoints(value);
  const manualLapSplits = Array.isArray(value.lap_events)
    ? value.lap_events
      .map((event, index) => {
        if (!event || typeof event !== 'object') return null;
        const lapEvent = event as Record<string, unknown>;
        if (isExtraManualLapEvent(lapEvent, activityPoints)) return null;
        return normalizeSplit({
          split_number: lapEvent.split_number ?? lapEvent.manual_lap_number ?? lapEvent.event_number ?? index + 1,
          distance_m: lapEvent.distance_m,
          time_s: lapEvent.time_s,
          pace_s_per_km: lapEvent.pace_s_per_km,
        }, index);
      })
      .filter((split): split is ActivitySplit => split !== null)
    : [];
  const activityDistanceMeters = optionalNumber(
    value.total_distance_meters,
    value.distance_meters,
    value.workout_distance_meters,
    value.distance,
  );
  const activityWorkoutDistanceMeters = optionalNumber(value.workout_distance_meters);
  const activityMovingTimeSeconds = optionalNumber(
    value.moving_time_s,
    value.moving_time,
    value.elapsed_time_s,
    value.elapsed_time,
  );
  const hasExtraDistancePoints = activityPoints.some((point) => isExtraDistanceFlag(point.is_extra_distance));
  const firstExtraPointIndex = activityPoints.findIndex((point) => isExtraDistanceFlag(point.is_extra_distance));
  const workoutPoints = hasExtraDistancePoints
    ? activityPoints.slice(0, firstExtraPointIndex)
    : activityPoints;
  const generatedActivitySplits = createSplitsFromGpsPoints(workoutPoints, splitDistanceMeters);
  const extraPointsWithBoundary = hasExtraDistancePoints
    ? activityPoints.slice(Math.max(0, firstExtraPointIndex - 1))
    : [];
  const generatedExtraSplits = createSplitsFromGpsPoints(extraPointsWithBoundary, splitDistanceMeters);
  const manualSegmentIndex = normalizedSegments.findIndex((segment) => (
    segment.type === 'RUN' || segment.type === 'WALK'
  )) >= 0
    ? normalizedSegments.findIndex((segment) => segment.type === 'RUN' || segment.type === 'WALK')
    : normalizedSegments.findIndex((segment) => !isRecovery(segment.type) && segment.type !== 'EXTRA');
  const segmentsWithGeneratedSplits = normalizedSegments.map((segment, index) => {
    if (isRecovery(segment.type)) {
      return {
        ...segment,
        splits: [],
      };
    }

    const targetDistance = (segment.completed_distance_m ?? 0) > 0
      ? segment.completed_distance_m!
      : (segment.planned_distance_m ?? 0) > 0
        ? segment.planned_distance_m!
        : undefined;
    const targetTime = (segment.actual_time_s ?? 0) > 0
      ? segment.actual_time_s!
      : undefined;

    const gpsSplits = segment.gps_points && segment.gps_points.length >= 2
      ? createSplitsFromGpsPoints(segment.gps_points, splitDistanceMeters, targetDistance, targetTime)
      : [];
    const manualDistance = index === manualSegmentIndex
      ? manualLapSplits.reduce((total, split) => total + split.distance_m, 0)
      : 0;
    const manualTime = index === manualSegmentIndex
      ? manualLapSplits.reduce((total, split) => total + split.time_s, 0)
      : 0;
    const segmentSplitsAreManual = index === manualSegmentIndex
      && manualLapSplits.length > 0
      && segment.splits.length === manualLapSplits.length
      && segment.splits.every((split, splitIndex) => {
        const manualSplit = manualLapSplits[splitIndex];
        return manualSplit
          && split.distance_m === manualSplit.distance_m
          && split.time_s === manualSplit.time_s
          && split.pace_s_per_km === manualSplit.pace_s_per_km;
      });

    let segmentSplits = segmentSplitsAreManual ? [] : segment.splits;
    if (segmentSplits.some((split) => split.distance_m > splitDistanceMeters)) {
      segmentSplits = repartitionSplits(segmentSplits, splitDistanceMeters);
    } else if (segmentSplits.length === 0) {
      if (gpsSplits.length > 0) {
        segmentSplits = gpsSplits;
      } else {
        const distance = (segment.completed_distance_m ?? 0) > 0
          ? segment.completed_distance_m!
          : (segment.planned_distance_m ?? 0) > 0
            ? segment.planned_distance_m!
            : manualDistance;
        const time = (segment.actual_time_s ?? 0) > 0
          ? segment.actual_time_s!
          : manualTime;
        if (distance > 0) {
          segmentSplits = createSplitsFromDistanceAndTime(distance, time, splitDistanceMeters);
        }
      }
    }

    if (targetDistance && targetDistance > 0 && segmentSplits.length > 0) {
      const completedBeforeLast = segmentSplits.slice(0, -1).reduce((total, split) => total + split.distance_m, 0);
      const remainingTargetDistance = targetDistance - completedBeforeLast;
      if (remainingTargetDistance > 0) {
        const lastSplit = segmentSplits[segmentSplits.length - 1];
        const lastSplitTime = targetTime && targetTime > 0
          ? Math.max(0, targetTime - segmentSplits.slice(0, -1).reduce((total, split) => total + split.time_s, 0))
          : lastSplit.time_s;
        segmentSplits[segmentSplits.length - 1] = {
          ...lastSplit,
          distance_m: remainingTargetDistance,
          time_s: lastSplitTime,
          pace_s_per_km: remainingTargetDistance > 0 ? lastSplitTime / (remainingTargetDistance / 1000) : lastSplit.pace_s_per_km,
        };
      }
    }

    const splitDistance = segmentSplits.reduce((total, split) => total + split.distance_m, 0);
    const splitTime = segmentSplits.reduce((total, split) => total + split.time_s, 0);

    return {
      ...segment,
      completed_distance_m: (segment.completed_distance_m ?? 0) > 0
        ? segment.completed_distance_m
        : splitDistance > 0
          ? splitDistance
          : manualDistance > 0
            ? manualDistance
            : segment.completed_distance_m,
      actual_time_s: (segment.actual_time_s ?? 0) > 0
        ? segment.actual_time_s
        : splitTime > 0
          ? splitTime
          : manualTime > 0
            ? manualTime
            : segment.actual_time_s,
      actual_pace_s_per_km: (segment.actual_pace_s_per_km ?? 0) > 0
        ? segment.actual_pace_s_per_km
        : splitDistance > 0
          ? splitTime / (splitDistance / 1000)
          : undefined,
      splits: segmentSplits,
    };
  });
  const extraSegment = segmentsWithGeneratedSplits.find((segment) => segment.type === 'EXTRA')
    ?? normalizeSegment(value.extra, normalizedSegments.length + 1);
  const segments = segmentsWithGeneratedSplits.filter((segment) => segment.type !== 'EXTRA');
  const defaultSegmentType = String(value.activity_type ?? '').toUpperCase() === 'WALK' ? 'WALK' : 'RUN';
  if (segments.length === 0) {
    const manualDistance = manualLapSplits.reduce((total, split) => total + split.distance_m, 0);
    const manualTime = manualLapSplits.reduce((total, split) => total + split.time_s, 0);
    const lapDistance = lapSplits.reduce((total, split) => total + split.distance_m, 0);
    const lapTime = lapSplits.reduce((total, split) => total + split.time_s, 0);
    const generatedDistance = generatedActivitySplits.reduce((total, split) => total + split.distance_m, 0);
    const generatedTime = generatedActivitySplits.reduce((total, split) => total + split.time_s, 0);
    const completedDistance = activityWorkoutDistanceMeters !== undefined
      ? activityWorkoutDistanceMeters
      : hasExtraDistancePoints
        ? generatedDistance || manualDistance || lapDistance
        : activityDistanceMeters && activityDistanceMeters > 0
          ? activityDistanceMeters
          : generatedDistance || manualDistance || lapDistance;
    const completedTime = activityMovingTimeSeconds && activityMovingTimeSeconds > 0
      ? activityMovingTimeSeconds
      : generatedTime || manualTime || lapTime;
    const splits = generatedActivitySplits.length > 0
      ? generatedActivitySplits
      : lapSplits.length > 0
        ? lapSplits
        : createSplitsFromDistanceAndTime(completedDistance, completedTime, splitDistanceMeters);
    if (completedDistance > 0 || splits.length > 0) {
    segments.push({
      sequence: 1,
      type: defaultSegmentType,
      completed_distance_m: completedDistance,
      actual_time_s: completedTime,
      actual_pace_s_per_km: completedDistance > 0 ? completedTime / (completedDistance / 1000) : undefined,
      splits,
    });
    }
  }
  const hasManualLapEvents = manualLapSplits.length > 0;
  const workoutLapCount = hasManualLapEvents ? 0 : normalizeLapRecords(value, false).length;
  const normalizedLaps = normalizeLapRecords(value, true, !hasManualLapEvents).map((lap, index) => {
    const isManualLap = index >= workoutLapCount;
    const segment = (lap.segment_sequence !== undefined
      ? segments.find((candidate) => candidate.sequence === lap.segment_sequence)
      : undefined)
      ?? (isManualLap
        ? segments.find((candidate) => candidate.type === 'RUN' || candidate.type === 'WALK')
        : segments[index])
      ?? segments.find((candidate) => candidate.type === 'RUN' || candidate.type === 'WALK')
      ?? segments[0];

    let lapSplits: ActivitySplit[] = [];
    if (isManualLap) {
      if (lap.distance_m !== undefined && lap.time_s !== undefined) {
        lapSplits = createSplitsFromDistanceAndTime(lap.distance_m, lap.time_s, splitDistanceMeters);
      }
    } else if (lap.segment_sequence !== undefined && segment?.splits.length) {
      lapSplits = segment.splits;
    } else if (lap.distance_m && lap.time_s !== undefined) {
      lapSplits = createSplitsFromDistanceAndTime(lap.distance_m, lap.time_s, splitDistanceMeters);
    } else if (segment) {
      lapSplits = segment.splits;
    }

    return {
      ...lap,
      ...(segment ? { segment_sequence: segment.sequence } : {}),
      splits: lapSplits,
    };
  });
  const manualLaps = normalizedLaps.slice(workoutLapCount);
  const hasExplicitSegments = Array.isArray(value.segments) && value.segments.length > 0;
  if ((!hasExplicitSegments || hasManualLapEvents) && normalizedLaps.length > 0) {
    const recordedLapDistance = normalizedLaps.reduce((total, lap) => total + (lap.distance_m ?? 0), 0);
    const recordedLapTime = normalizedLaps.reduce((total, lap) => total + (lap.time_s ?? 0), 0);
    const routeDistance = generatedActivitySplits.reduce((total, split) => total + split.distance_m, 0);
    // The total activity distance may include post-workout extra distance.
    // Use the workout-only total (or the untagged route) for the planned
    // activity remainder so extra distance cannot create another workout lap.
    const totalDistance = activityWorkoutDistanceMeters !== undefined
      ? activityWorkoutDistanceMeters
      : hasExtraDistancePoints
        ? routeDistance
        : activityDistanceMeters && activityDistanceMeters > 0
          ? activityDistanceMeters
          : routeDistance;
    const remainingDistance = Math.max(0, totalDistance - recordedLapDistance);
    const activityEnd = parseTimestamp(value.end_time ?? value.ended_at)
      ?? Date.now();
    const lastRecordedLap = manualLaps.at(-1) ?? normalizedLaps.at(-1);
    const remainderStart = lastRecordedLap?.timestamp
      ? parseTimestamp(lastRecordedLap.timestamp)
      : parseTimestamp(value.start_time ?? value.started_at);
    const remainderTime = activityMovingTimeSeconds !== undefined && activityMovingTimeSeconds > 0
      ? Math.max(0, activityMovingTimeSeconds - recordedLapTime)
      : remainderStart !== null && Number.isFinite(activityEnd)
        ? Math.max(0, (activityEnd - remainderStart) / 1000
          - pauseSecondsBetween(
            Array.isArray(value.pause_events) ? value.pause_events : [],
            remainderStart,
            activityEnd,
            activityEnd,
          ))
        : 0;
    const remainderSplits = createSplitsFromDistanceAndTime(
      remainingDistance,
      remainderTime,
      splitDistanceMeters,
    );

    if (remainingDistance > 0.5) {
      const segment = segments.find((candidate) => candidate.type === 'RUN' || candidate.type === 'WALK')
        ?? segments[0];
      const sequence = Math.max(...normalizedLaps.map((lap) => lap.sequence), 0) + 1;
      normalizedLaps.push({
        sequence,
        ...(segment ? { segment_sequence: segment.sequence } : {}),
        label: `Lap ${sequence}`,
        ...(Number.isFinite(activityEnd) ? { timestamp: new Date(activityEnd).toISOString() } : {}),
        distance_m: remainingDistance,
        time_s: remainderTime,
        pace_s_per_km: remainingDistance > 0 ? remainderTime / (remainingDistance / 1000) : undefined,
        splits: remainderSplits,
      });
    }
  }
  const laps = normalizedLaps.length > 0
    ? normalizedLaps
    : segments.flatMap((segment, index) => {
      if (isRecovery(segment.type) || segment.type === 'EXTRA') return [];
      const distance = segment.completed_distance_m ?? segment.splits.reduce((total, split) => total + split.distance_m, 0);
      const time = segment.actual_time_s ?? segment.splits.reduce((total, split) => total + split.time_s, 0);
      if (distance <= 0 && segment.splits.length === 0) return [];
      return [{
        sequence: index + 1,
        segment_sequence: segment.sequence,
        label: `Lap ${index + 1}`,
        distance_m: distance,
        time_s: time,
        pace_s_per_km: distance > 0 ? time / (distance / 1000) : undefined,
        splits: segment.splits,
      }];
    });
  const extraManualLaps = normalizeLapRecords(value, true, false, true).map((lap, index) => ({
    ...lap,
    sequence: index + 1,
    label: `Lap ${index + 1}`,
    splits: lap.distance_m !== undefined && lap.time_s !== undefined
      ? createSplitsFromDistanceAndTime(lap.distance_m, lap.time_s, splitDistanceMeters)
      : [],
  }));
  const normalizedExtraSplits = extraSegment?.splits.length
    ? repartitionSplits(extraSegment.splits, splitDistanceMeters)
      .map((split, index) => ({ ...split, split_number: index + 1 }))
    : generatedExtraSplits;
  const extraDistanceFromSplits = normalizedExtraSplits.reduce((total, split) => total + split.distance_m, 0);
  const extraManualDistance = extraManualLaps.reduce((total, lap) => total + (lap.distance_m ?? 0), 0);
  const extraManualTime = extraManualLaps.reduce((total, lap) => total + (lap.time_s ?? 0), 0);
  const extraDistanceTotal = extraDistanceFromSplits
    || extraManualDistance
    || extraSegment?.completed_distance_m
    || extraSegment?.planned_distance_m
    || 0;
  const extraTimeTotal = extraSegment?.actual_time_s ?? 0;
  const extraLapRemainderDistance = Math.max(0, extraDistanceTotal - extraManualDistance);
  const extraLapRemainderTime = Math.max(0, extraTimeTotal - extraManualTime);
  const calculatedExtraLaps = [
    ...extraManualLaps,
    ...(extraLapRemainderDistance > 0.5
      ? [{
        sequence: extraManualLaps.length + 1,
        label: `Lap ${extraManualLaps.length + 1}`,
        distance_m: extraLapRemainderDistance,
        time_s: extraLapRemainderTime,
        pace_s_per_km: extraLapRemainderDistance > 0
          ? extraLapRemainderTime / (extraLapRemainderDistance / 1000)
          : undefined,
        splits: createSplitsFromDistanceAndTime(extraLapRemainderDistance, extraLapRemainderTime, splitDistanceMeters),
      }]
      : []),
  ];
  const extraLaps = extraSegment?.laps?.length ? extraSegment.laps : calculatedExtraLaps;
  return {
    segments,
    laps,
    extra: (extraSegment && (extraSegment.splits.length > 0 || generatedExtraSplits.length > 0))
      || extraManualLaps.length > 0
      ? {
        id: extraSegment?.id,
        type: 'EXTRA',
        distance_m: extraDistanceFromSplits
          || extraSegment?.completed_distance_m
          || extraSegment?.planned_distance_m
          || extraManualDistance,
        actual_time_s: extraSegment?.actual_time_s,
        actual_pace_s_per_km: extraSegment?.actual_pace_s_per_km,
        splits: normalizedExtraSplits,
        laps: extraLaps,
      }
      : null,
  };
};

export interface CropActivityResult {
  activity_id: string | number;
  start_time: string;
  end_time: string;
  distance: number;
  planned_distance?: number | null;
  planned_distance_km?: number | null;
  extra_distance?: number | null;
  extra_distance_km?: number | null;
  distance_km: number;
  elapsed_time: number;
  moving_time: number;
  paused_time_s?: number;
  pause_count?: number;
  avg_speed: number;
  avg_pace: number;
  gps_points_count: number;
}

export interface CropTimingFallback {
  elapsed_time: number;
  moving_time: number;
}

export interface BackendActivity {
  id: string | number;
  activity_id?: string | number;
  source?: 'GARMIN' | 'ZYRUN' | string;
  activity_type: 'RUN' | 'WALK' | string;
  thumbnail_url?: string | null;
  start_time: string;
  end_time: string;
  moving_time: number;
  elapsed_time: number;
  distance: number;
  planned_distance?: number | null;
  planned_distance_km?: number | null;
  extra_distance?: number | null;
  extra_distance_km?: number | null;
  total_steps?: number | null;
  counted_steps?: number | null;
  step_tracking_source?: string | null;
  step_summary?: {
    total_steps?: number | null;
    counted_steps?: number | null;
    step_tracking_source?: string | null;
  } | null;
  avg_speed: number;
  max_speed: number;
  avg_pace: number;
  calories: number;
  elevation_gain?: number | null;
  elevation_loss?: number | null;
  gps_points_count: number;
  route_generated: boolean;
  encoded_polyline?: string | null;
  planned_encoded_polyline?: string | null;
  extra_encoded_polyline?: string | null;
  route?: {
    encoded_polyline?: string | null;
    planned_encoded_polyline?: string | null;
    extra_encoded_polyline?: string | null;
    gps_points?: BackendGpsPoint[];
    points?: BackendGpsPoint[];
    coordinates?: BackendGpsPoint[];
    planned_points?: BackendGpsPoint[];
    extra_points?: BackendGpsPoint[];
    pause_points?: BackendGpsPoint[];
    pause_events?: BackendPauseEvent[];
    pauses?: BackendPauseEvent[];
    running_routes?: BackendPolylineRoute[];
    pause_routes?: BackendPolylineRoute[];
  } | null;
  gps_points?: BackendGpsPoint[];
  points?: BackendGpsPoint[];
  coordinates?: BackendGpsPoint[];
  pause_events?: BackendPauseEvent[];
  pauses?: BackendPauseEvent[];
  processing_status: string;
  is_processed?: boolean;
  is_saved_to_my_routes?: boolean;
  saved_route_id?: number | null;
  saved_route_is_public?: boolean;
  share_audience?: "ALL" | "FOLLOWERS" | "ONLY_ME" | "NONE" | string;
  post_id?: number | null;
  segments?: ActivitySegmentSplits[];
  extra?: ActivityExtraSplits | null;
}

export interface SavedRunRouteVisibility {
  id: number;
  is_public: boolean;
}

const ACTIVITY_HISTORY_PATH = (
  process.env.EXPO_PUBLIC_ACTIVITY_HISTORY_PATH || '/rundata/activities/'
).trim();
const RUN_ROUTES_PATH = (
  process.env.EXPO_PUBLIC_RUN_ROUTES_PATH || '/rundata/run-routes/'
).replace(/\/+$/, '');
const GPX_ACTIVITY_IMPORT_PATH = (
  process.env.EXPO_PUBLIC_GPX_ACTIVITY_IMPORT_PATH || '/rundata/activities/import-gpx/'
).trim();
const ACTIVITY_HISTORY_CACHE_KEY = 'activity_history_first_page_v5';
export const ACTIVITY_HISTORY_FIELDS = 'id,activity_type,source,distance,moving_time,elapsed_time,start_time,end_time,avg_pace,elevation_gain,elevation_loss,processing_status,is_processed,thumbnail_url,is_saved_to_my_routes,saved_route_id';

const getActivityHistoryCacheKey = async (requestedUserId?: string | number | null) => {
  if (requestedUserId !== undefined) {
    return requestedUserId === null || String(requestedUserId).trim() === ''
      ? `${ACTIVITY_HISTORY_CACHE_KEY}_anonymous`
      : `${ACTIVITY_HISTORY_CACHE_KEY}_user_${encodeURIComponent(String(requestedUserId))}`;
  }
  try {
    const userJson = await storage.getItem(storage.KEYS.USER);
    const user = userJson ? JSON.parse(userJson) as { id?: string | number } : null;
    const userId = user?.id;
    return userId === undefined || userId === null || String(userId).trim() === ''
      ? `${ACTIVITY_HISTORY_CACHE_KEY}_anonymous`
      : `${ACTIVITY_HISTORY_CACHE_KEY}_user_${encodeURIComponent(String(userId))}`;
  } catch {
    return `${ACTIVITY_HISTORY_CACHE_KEY}_anonymous`;
  }
};

interface RecentSavedActivity {
  savedAt: number;
  activity: BackendActivity;
}

const RECENT_SAVED_ACTIVITY_TTL_MS = 24 * 60 * 60 * 1000;
const RECENT_SAVED_ACTIVITY_LIMIT = 20;

const recentSavedActivitiesKey = (historyCacheKey: string) => `${historyCacheKey}_recent_saved`;

const readRecentSavedActivities = async (historyCacheKey: string): Promise<RecentSavedActivity[]> => {
  try {
    const raw = await storage.getItem(recentSavedActivitiesKey(historyCacheKey));
    const items = raw ? JSON.parse(raw) as unknown : [];
    if (!Array.isArray(items)) return [];
    const now = Date.now();
    return items.filter((item): item is RecentSavedActivity => (
      item && typeof item === 'object'
      && typeof item.savedAt === 'number'
      && now - item.savedAt < RECENT_SAVED_ACTIVITY_TTL_MS
      && item.activity && typeof item.activity === 'object'
      && (typeof item.activity.id === 'string' || typeof item.activity.id === 'number')
    ));
  } catch {
    return [];
  }
};

const writeRecentSavedActivities = async (historyCacheKey: string, items: RecentSavedActivity[]) => {
  await storage.setItem(
    recentSavedActivitiesKey(historyCacheKey),
    JSON.stringify(items.slice(0, RECENT_SAVED_ACTIVITY_LIMIT).map(({ activity, savedAt }) => ({
      activity: toCachedActivity(activity),
      savedAt,
    }))),
  );
};

const removeRecentSavedActivity = async (historyCacheKey: string, activityId: BackendActivity['id']) => {
  const recent = await readRecentSavedActivities(historyCacheKey);
  await writeRecentSavedActivities(historyCacheKey, recent.filter(
    ({ activity }) => String(activity.id) !== String(activityId),
  ));
};

export interface ActivityHistoryPage {
  activities: BackendActivity[];
  hasMore: boolean;
  nextCursor: string | null;
  totalCount: number | null;
}

const getActivityDetailPath = (activityId: BackendActivity['id']) => {
  const basePath = ACTIVITY_HISTORY_PATH.replace(/\/+$/, '');
  return `${basePath}/${encodeURIComponent(String(activityId))}/`;
};

const getActivityDeletePath = (activityId: BackendActivity['id']) =>
  `${getActivityDetailPath(activityId)}delete/`;

const extractActivities = (payload: unknown): BackendActivity[] => {
  if (Array.isArray(payload)) return payload as BackendActivity[];

  if (payload && typeof payload === 'object') {
    const data = payload as { results?: unknown; activities?: unknown; data?: unknown };
    return extractActivities(data.results ?? data.activities ?? data.data);
  }

  return [];
};

const deduplicateActivitiesById = (activities: BackendActivity[]): BackendActivity[] => {
  const seenIds = new Set<string>();
  return activities.filter((activity) => {
    const id = String(activity.id ?? activity.activity_id ?? '').trim();
    if (!id || seenIds.has(id)) return false;
    seenIds.add(id);
    return true;
  });
};

const encodeRouteFallback = (activity: BackendActivity): string | null => {
  const candidates = [
    activity.gps_points,
    activity.points,
    activity.coordinates,
    activity.route?.gps_points,
    activity.route?.points,
    activity.route?.coordinates,
  ];
  const points = candidates.find((candidate): candidate is BackendGpsPoint[] =>
    Array.isArray(candidate) && candidate.length >= 2
  );

  if (!points) return null;

  const coordinates = points
    .filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude))
    .map((point) => [point.latitude, point.longitude] as [number, number]);

  return coordinates.length >= 2 ? polyline.encode(coordinates) : null;
};

const getBackendGpsPoints = (activity: BackendActivity): BackendGpsPoint[] | undefined =>
  activity.gps_points
  ?? activity.points
  ?? activity.coordinates
  ?? activity.route?.gps_points
  ?? activity.route?.points
  ?? activity.route?.coordinates;

const getActivityId = (activity: BackendActivity): string | number => {
  const id = activity.id ?? activity.activity_id;
  if ((typeof id !== 'string' && typeof id !== 'number') || String(id).trim() === '') {
    throw new Error('Activity response is missing its ID.');
  }
  return id;
};

const normalizeActivity = (activity: BackendActivity): BackendActivity => {
  const id = getActivityId(activity);
  const gpsPoints = getBackendGpsPoints(activity);
  const splitData = normalizeActivitySplits(activity);
  const hasBackendRouteGroups = Array.isArray(activity.route?.running_routes);
  return {
    ...activity,
    id,
    gps_points: activity.gps_points ?? gpsPoints,
    encoded_polyline: activity.encoded_polyline
      ?? activity.route?.encoded_polyline
      ?? (hasBackendRouteGroups ? null : encodeRouteFallback(activity)),
    planned_encoded_polyline: activity.planned_encoded_polyline
      ?? activity.route?.planned_encoded_polyline
      ?? null,
    extra_encoded_polyline: activity.extra_encoded_polyline
      ?? activity.route?.extra_encoded_polyline
      ?? null,
    segments: splitData.segments,
    extra: splitData.extra,
  };
};

const applySdkDistance = async (activity: BackendActivity): Promise<BackendActivity> => {
  const sdkDistance = await activityDistanceOverrides.get(activity.id);
  const timing = await activityTimingOverrides.get(activity.id);
  if (sdkDistance === null && !timing) return activity;

  return { ...activity, ...(sdkDistance !== null ? { distance: sdkDistance } : {}), ...(timing ?? {}) };
};

const applyCropTimingFallback = (
  result: CropActivityResult,
  fallback?: CropTimingFallback,
): CropActivityResult => {
  if (!fallback) return result;

  const fallbackElapsed = Number(fallback.elapsed_time);
  const fallbackMoving = Number(fallback.moving_time);
  const responseElapsed = Number(result.elapsed_time);
  const responseMoving = Number(result.moving_time);
  const elapsedTime = Number.isFinite(responseElapsed) && responseElapsed > 0
    ? responseElapsed
    : fallbackElapsed;
  const movingTime = Number.isFinite(responseMoving) && responseMoving > 0
    ? responseMoving
    : fallbackMoving;

  if (
    !Number.isFinite(elapsedTime)
    || elapsedTime < 0
    || !Number.isFinite(movingTime)
    || movingTime < 0
  ) {
    return result;
  }

  return {
    ...result,
    elapsed_time: elapsedTime,
    moving_time: Math.min(movingTime, elapsedTime),
  };
};

const getPaginationSource = (payload: unknown): Record<string, unknown> => {
  const source = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
  const nestedData = source.data && typeof source.data === 'object'
    ? source.data as Record<string, unknown>
    : null;
  return nestedData && (
    'has_more' in nestedData || 'hasMore' in nestedData || 'next_cursor' in nestedData
    || 'nextCursor' in nestedData || 'last_id' in nestedData || 'next' in nestedData
    || 'total_count' in nestedData || 'total' in nestedData || 'count' in nestedData
  ) ? nestedData : source;
};

const toCursor = (value: unknown): string | null => {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const cursor = String(value).trim();
  return cursor.length > 0 ? cursor : null;
};

export const normalizeHistoryPage = async (
  payload: unknown,
  limit: number,
  cursorSent: string | null = null,
): Promise<ActivityHistoryPage> => {
  const source = getPaginationSource(payload);
  const rawActivities = extractActivities(payload);
  const hasNextPageField = Object.prototype.hasOwnProperty.call(source, 'next');
  const explicitNextCursor = toCursor(source.next_cursor ?? source.nextCursor ?? source.last_id ?? source.next);
  const hasMoreValue = source.has_more ?? source.hasMore;
  const rawTotalCount = source.total_count ?? source.total ?? source.count;
  const parsedTotalCount = rawTotalCount == null ? Number.NaN : Number(rawTotalCount);
  const totalCount = Number.isFinite(parsedTotalCount) && parsedTotalCount >= 0
    ? parsedTotalCount
    : null;
  const isUnpaginatedResponse = rawActivities.length > limit && explicitNextCursor === null;
  const cursorIndex = cursorSent && isUnpaginatedResponse
    ? rawActivities.findIndex((activity) => String(activity.id) === cursorSent)
    : -1;
  const pageStart = cursorIndex >= 0 ? cursorIndex + 1 : 0;
  const rawSlice = rawActivities.slice(pageStart, pageStart + limit);
  const normalized = (await Promise.all(rawSlice.map(async (activity) => {
    try {
      return await applySdkDistance(normalizeActivity(activity));
    } catch (error) {
      console.warn('[ActivityHistory] Skipping an invalid history row.', error);
      return null;
    }
  }))).filter((activity): activity is BackendActivity => activity !== null);
  const activities = deduplicateActivitiesById(normalized.filter((activity) => {
    const activityType = String(activity.activity_type).trim().toUpperCase();
    const hasDistance = Number(activity.distance) > 0;
    const hasTime = Number(activity.moving_time) > 0 || Number(activity.elapsed_time) > 0;
    const processingStatus = String(activity.processing_status ?? '').trim().toUpperCase();
    const isCompleted = activity.is_processed === true || !processingStatus || processingStatus === 'COMPLETED';
    return (
      (activityType === 'RUN' || activityType === 'WALK') &&
      isCompleted &&
      (hasDistance || hasTime)
    );
  }));
  const parsedResponseLimit = Number(source.limit ?? limit);
  const responseLimit = Number.isFinite(parsedResponseLimit) && parsedResponseLimit > 0
    ? parsedResponseLimit
    : limit;
  const lastRawActivity = rawSlice.at(-1);
  const fallbackCursor = toCursor(lastRawActivity?.id ?? lastRawActivity?.activity_id);
  const rawPageHasMore = isUnpaginatedResponse
    ? pageStart + rawSlice.length < rawActivities.length && fallbackCursor !== null
    : rawActivities.length >= responseLimit && fallbackCursor !== null;
  const hasMore = typeof hasMoreValue === 'boolean'
    ? hasMoreValue || rawPageHasMore
    : hasNextPageField
      ? source.next !== null && source.next !== undefined
      : rawPageHasMore;
  const nextCursor = hasNextPageField
    ? toCursor(source.next)
    : explicitNextCursor ?? fallbackCursor;

  if (__DEV__) {
    if (hasMoreValue === false && rawPageHasMore) {
      console.warn('[ActivityHistory] Backend reported no more data for a full raw page; continuing with the raw cursor.', {
        cursorSent,
        fallbackCursor,
      });
    }
  }

  return {
    activities,
    nextCursor,
    hasMore,
    totalCount,
  };
};

const mergeRecentSavedActivities = (
  page: ActivityHistoryPage,
  recent: RecentSavedActivity[],
): ActivityHistoryPage => {
  const knownIds = new Set(page.activities.map((activity) => String(activity.id)));
  const newlyVisible = recent
    .map(({ activity }) => activity)
    .filter((activity) => !knownIds.has(String(activity.id)));
  const activities = deduplicateActivitiesById([...page.activities, ...newlyVisible])
    .sort((left, right) => Date.parse(right.start_time) - Date.parse(left.start_time));
  return {
    ...page,
    activities,
    totalCount: page.totalCount === null
      ? null
      : page.totalCount + newlyVisible.length,
  };
};

const toCachedActivity = (activity: BackendActivity): BackendActivity => ({
  id: activity.id,
  activity_type: activity.activity_type,
  source: activity.source,
  thumbnail_url: activity.thumbnail_url ?? null,
  start_time: activity.start_time,
  end_time: activity.end_time,
  moving_time: activity.moving_time,
  elapsed_time: activity.elapsed_time,
  distance: activity.distance,
  total_steps: activity.total_steps,
  counted_steps: activity.counted_steps,
  step_tracking_source: activity.step_tracking_source,
  step_summary: activity.step_summary,
  avg_speed: activity.avg_speed,
  max_speed: activity.max_speed,
  avg_pace: activity.avg_pace,
  calories: activity.calories,
  elevation_gain: activity.elevation_gain,
  elevation_loss: activity.elevation_loss,
  gps_points_count: activity.gps_points_count,
  route_generated: activity.route_generated,
  processing_status: activity.processing_status,
  is_processed: activity.is_processed,
  is_saved_to_my_routes: activity.is_saved_to_my_routes,
  saved_route_id: activity.saved_route_id,
});

export const activityAPI = {
  async listPage(cursor: string | null = null, limit = 10): Promise<ActivityHistoryPage> {
    const historyCacheKey = cursor === null ? await getActivityHistoryCacheKey() : null;
    const nextPageQuery = cursor?.includes('?') ? cursor.slice(cursor.indexOf('?') + 1) : null;
    let nextPageParams: Record<string, string> | null = null;
    if (nextPageQuery) {
      nextPageParams = {};
      new URLSearchParams(nextPageQuery).forEach((value, key) => {
        nextPageParams![key] = value;
      });
    }
    const response = await api.get(ACTIVITY_HISTORY_PATH, {
      params: nextPageParams
        ? { ...nextPageParams, fields: ACTIVITY_HISTORY_FIELDS }
        : {
            limit,
            ...(cursor ? { cursor, last_id: cursor } : {}),
            // Route geometry is fetched only for an individual activity, never in the list payload.
            fields: ACTIVITY_HISTORY_FIELDS,
          },
    });
    if (__DEV__ && cursor === null) {
      const rawSource = getPaginationSource(response.data);
      const rawActivities = extractActivities(response.data);
    }
    const result = await normalizeHistoryPage(response.data, limit, cursor);
    let visibleResult = result;
    if (cursor === null) {
      const recent = await readRecentSavedActivities(historyCacheKey!);
      const serverIds = new Set(result.activities.map((activity) => String(activity.id)));
      const pendingRecent = recent.filter(({ activity }) => !serverIds.has(String(activity.id)));
      await writeRecentSavedActivities(historyCacheKey!, pendingRecent);
      visibleResult = mergeRecentSavedActivities(result, pendingRecent);
    }
    if (historyCacheKey) {
      await storage.setItem(historyCacheKey, JSON.stringify({
        ...visibleResult,
        activities: visibleResult.activities.map(toCachedActivity),
      }));
    }
    return visibleResult;
  },

  async getCachedFirstPage(): Promise<ActivityHistoryPage | null> {
    try {
      const historyCacheKey = await getActivityHistoryCacheKey();
      const cached = await storage.getItem(historyCacheKey);
      const recent = await readRecentSavedActivities(historyCacheKey);
      if (!cached) {
        return recent.length > 0
          ? mergeRecentSavedActivities({ activities: [], hasMore: true, nextCursor: null, totalCount: 0 }, recent)
          : null;
      }
      const parsed = JSON.parse(cached) as ActivityHistoryPage;
      if (!Array.isArray(parsed.activities)) return null;
      const parsedCacheCount = parsed.totalCount == null ? Number.NaN : Number(parsed.totalCount);
      const cachedCount = Number.isFinite(parsedCacheCount) && parsedCacheCount >= 0
        ? parsedCacheCount
        : null;
      const cachedPage = parsed.hasMore && cachedCount !== null && cachedCount <= parsed.activities.length
        ? { ...parsed, totalCount: null }
        : { ...parsed, totalCount: cachedCount };
      return mergeRecentSavedActivities(
        { ...cachedPage, activities: deduplicateActivitiesById(cachedPage.activities) },
        recent,
      );
    } catch {
      return null;
    }
  },

  async cacheHistorySnapshot(activities: BackendActivity[], totalCount: number): Promise<void> {
    try {
      const historyCacheKey = await getActivityHistoryCacheKey();
      await storage.setItem(historyCacheKey, JSON.stringify({
        activities: deduplicateActivitiesById(activities).map(toCachedActivity),
        hasMore: false,
        nextCursor: null,
        totalCount,
      } satisfies ActivityHistoryPage));
    } catch (error) {
      console.warn('[ActivityHistory] Could not cache the complete history snapshot.', error);
    }
  },

  async cacheSavedWorkout(
    activityId: string | number,
    payload: ActivitySubmissionPayload,
    userId?: string | number | null,
  ): Promise<void> {
    const historyCacheKey = await getActivityHistoryCacheKey(userId);
    const distance = Number(payload.total_distance_meters ?? payload.distance ?? 0);
    const movingTime = Number(payload.moving_time_s ?? payload.moving_time ?? 0);
    const elapsedTime = Number(payload.elapsed_time_s ?? payload.elapsed_time ?? movingTime);
    const activity: BackendActivity = {
      id: activityId,
      activity_id: activityId,
      activity_type: payload.activity_type,
      start_time: payload.start_time,
      end_time: payload.end_time,
      moving_time: movingTime,
      elapsed_time: elapsedTime,
      distance,
      total_steps: payload.total_steps ?? null,
      step_summary: payload.step_summary ?? null,
      avg_speed: movingTime > 0 ? distance / movingTime : 0,
      max_speed: 0,
      avg_pace: Number(payload.avg_pace ?? 0),
      calories: 0,
      gps_points_count: payload.gps_points?.length ?? 0,
      route_generated: (payload.gps_points?.length ?? 0) > 1,
      processing_status: 'COMPLETED',
      is_processed: true,
    };
    const recent = await readRecentSavedActivities(historyCacheKey);
    await writeRecentSavedActivities(historyCacheKey, [
      { activity, savedAt: Date.now() },
      ...recent.filter((item) => String(item.activity.id) !== String(activityId)),
    ]);

    try {
      const rawCache = await storage.getItem(historyCacheKey);
      const cached = rawCache ? JSON.parse(rawCache) as ActivityHistoryPage : null;
      const page = cached && Array.isArray(cached.activities)
        ? cached
        : { activities: [], hasMore: true, nextCursor: null, totalCount: 0 };
      const nextPage = mergeRecentSavedActivities(page, [{ activity, savedAt: Date.now() }]);
      await storage.setItem(historyCacheKey, JSON.stringify({
        ...nextPage,
        activities: nextPage.activities.map(toCachedActivity),
      }));
    } catch (error) {
      console.warn('[ActivityHistory] Could not update saved workout cache', error);
    }
  },

  async listAll(pageSize = 100): Promise<BackendActivity[]> {
    const activities: BackendActivity[] = [];
    const knownIds = new Set<string>();
    const visitedCursors = new Set<string>();
    let cursor: string | null = null;

    try {
      while (true) {
        const page = await this.listPage(cursor, pageSize);
        page.activities.forEach((activity) => {
          const id = String(activity.id);
          if (knownIds.has(id)) return;
          knownIds.add(id);
          activities.push(activity);
        });

        const nextCursor = page.nextCursor;
        if (!page.hasMore || !nextCursor || visitedCursors.has(nextCursor)) break;
        visitedCursors.add(nextCursor);
        cursor = nextCursor;
      }
    } catch (err) {
      console.warn('[ActivityAPI] listAll network error:', err);
    }

    if (activities.length > 0) return activities;
    const cached = await this.getCachedFirstPage();
    return cached?.activities ?? [];
  },

  async list(pageSize = 100): Promise<BackendActivity[]> {
    return this.listAll(pageSize);
  },

  async get(activityId: BackendActivity['id']): Promise<BackendActivity> {
    const response = await api.get(getActivityDetailPath(activityId));
    const payload = response.data?.data ?? response.data;
    const manualLapEvents = await activityManualLapOverrides.get(activityId);
    const activityPayload = manualLapEvents
      ? { ...payload, lap_events: manualLapEvents }
      : payload;
    return applySdkDistance(normalizeActivity(activityPayload as BackendActivity));
  },

  async importGpxWorkout(preview: GpxWorkoutPreview): Promise<BackendActivity> {
    let activityId: string | number | null | undefined;
    try {
      let response;
      try {
        response = await api.post(
          GPX_ACTIVITY_IMPORT_PATH,
          toGpxActivityImportRequest(preview, 2000),
        );
      } catch (err: any) {
        if (err?.response?.status === 413) {
          response = await api.post(
            GPX_ACTIVITY_IMPORT_PATH,
            toGpxActivityImportRequest(preview, 800),
          );
        } else {
          throw err;
        }
      }
      const payload = response.data?.data ?? response.data;
      const activityPayload = payload?.activity ?? payload;
      activityId = activityPayload?.activity_id ?? activityPayload?.id;
    } catch (err: any) {
      if (err?.response?.status !== 404) {
        throw err;
      }
      // Fallback: /rundata/activities/import-gpx/ is not available on this backend,
      // so submit using the standard workout upload endpoint (/rundata/upload/).
      const importReq = toGpxActivityImportRequest(preview, 2000);
      const distanceMeters = Math.max(1, Math.round(preview.distanceMeters));
      const elapsedSeconds = Math.max(1, Math.round(preview.elapsedSeconds));
      const avgPace = Math.round((elapsedSeconds / distanceMeters) * 1000);
      const submissionPayload: ActivitySubmissionPayload = {
        gps_points: importReq.gps_points.map((pt) => ({
          latitude: pt.latitude,
          longitude: pt.longitude,
          altitude: pt.altitude ?? 0,
          accuracy: 5,
          speed: 0,
          heading: 0,
          timestamp: pt.timestamp,
          is_extra_distance: false,
          is_paused: false,
          pause_sequence: null,
        })),
        start_time: preview.startTime,
        end_time: preview.endTime,
        moving_time: elapsedSeconds,
        elapsed_time: elapsedSeconds,
        moving_time_s: elapsedSeconds,
        elapsed_time_s: elapsedSeconds,
        activity_type: preview.activityType,
        distance: distanceMeters,
        distance_meters: distanceMeters,
        workout_distance_meters: distanceMeters,
        additional_distance_meters: 0,
        total_distance_meters: distanceMeters,
        split_distance_m: distanceMeters,
        avg_pace: avgPace,
        pace_seconds_per_km: avgPace,
        pause_count: 0,
        paused_time_s: 0,
      };
      const uploadResult = await new RunningApiClient().submitActivity(submissionPayload);
      activityId = uploadResult.activityId;
    }

    if (
      (typeof activityId !== 'string' && typeof activityId !== 'number')
      || String(activityId).trim() === ''
    ) {
      throw new Error('The workout upload endpoint did not return the created workout ID.');
    }
    const historyCacheKey = await getActivityHistoryCacheKey();
    await storage.removeItem(historyCacheKey).catch(() => undefined);
    const importedActivity = await this.get(activityId);
    // The source is known from the import flow, including the standard-upload fallback.
    return { ...importedActivity, source: 'GPX' };
  },

  async saveRoute(activityId: BackendActivity['id']): Promise<{ routeId: number | null }> {
    const response = await api.post(`${getActivityDetailPath(activityId)}save-route/`, {});
    const historyCacheKey = await getActivityHistoryCacheKey();
    await storage.removeItem(historyCacheKey).catch(() => undefined);
    const payload = response.data?.data ?? response.data;
    const savedRoute = payload?.route ?? payload?.run_route ?? payload;
    const routeId = Number(savedRoute?.id ?? savedRoute?.run_route_id ?? savedRoute?.route_id ?? savedRoute?.saved_route_id);
    return { routeId: Number.isInteger(routeId) && routeId > 0 ? routeId : null };
  },

  async delete(activityId: BackendActivity['id']): Promise<string> {
    if (
      (typeof activityId !== 'string' && typeof activityId !== 'number')
      || String(activityId).trim() === ''
    ) {
      throw new Error('Cannot delete activity because its ID is missing.');
    }
    const response = await api.delete(getActivityDeletePath(activityId));
    const historyCacheKey = await getActivityHistoryCacheKey();
    await storage.removeItem(historyCacheKey).catch(() => undefined);
    await removeRecentSavedActivity(historyCacheKey, activityId).catch(() => undefined);
    return typeof response.data?.message === 'string'
      ? response.data.message
      : 'Activity deleted successfully.';
  },

  async cropPreview(
    activityId: BackendActivity['id'],
    startTime: string,
    endTime: string,
    timingFallback?: CropTimingFallback,
  ): Promise<CropActivityResult> {
    const startDate = new Date(startTime);
    const endDate = new Date(endTime);
    const startMilliseconds = startDate.getTime();
    const endMilliseconds = endDate.getTime();
    if (!Number.isFinite(startMilliseconds) || !Number.isFinite(endMilliseconds) || endMilliseconds <= startMilliseconds) {
      throw new Error('Crop interval must contain valid timestamps in chronological order.');
    }

    const payload = {
      start_time: startTime,
      end_time: endTime,
    };
    const endpoint = `${getActivityDetailPath(activityId)}crop/preview/`;


    let response;
    try {
      response = await api.post(endpoint, payload);
    } catch (error: any) {
      console.error('[CropActivity] Backend response:', {
        status: error?.response?.status,
        data: error?.response?.data,
        requestUrl: error?.config?.url,
        requestData: error?.config?.data,
      });
      throw error;
    }

    const result = response.data?.data ?? response.data;
    return applyCropTimingFallback(result as CropActivityResult, timingFallback);
  },

  async crop(
    activityId: BackendActivity['id'],
    startTime: string,
    endTime: string,
    timingFallback?: CropTimingFallback,
  ): Promise<CropActivityResult> {
    const startDate = new Date(startTime);
    const endDate = new Date(endTime);
    const startMilliseconds = startDate.getTime();
    const endMilliseconds = endDate.getTime();
    if (!Number.isFinite(startMilliseconds) || !Number.isFinite(endMilliseconds) || endMilliseconds <= startMilliseconds) {
      throw new Error('Crop interval must contain valid timestamps in chronological order.');
    }

    const payload = {
      start_time: startTime,
      end_time: endTime,
    };
    const endpoint = `${getActivityDetailPath(activityId)}crop/`;


    let response;
    try {
      response = await api.post(endpoint, payload);
    } catch (error: any) {
      console.error('[CropActivity] Backend response:', {
        status: error?.response?.status,
        data: error?.response?.data,
        requestUrl: error?.config?.url,
        requestData: error?.config?.data,
      });
      throw error;
    }

    const responseResult = response.data?.data ?? response.data;
    const result = applyCropTimingFallback(responseResult as CropActivityResult, timingFallback);
    const croppedDistance = Number(result.distance);
    if (Number.isFinite(croppedDistance)) {
      await activityDistanceOverrides.save(activityId, croppedDistance);
    }
    const croppedElapsedTime = Number(result.elapsed_time);
    const croppedMovingTime = Number(result.moving_time);
    if (
      Number.isFinite(croppedElapsedTime)
      && croppedElapsedTime >= 0
      && Number.isFinite(croppedMovingTime)
      && croppedMovingTime >= 0
    ) {
      const pausedTime = Number(result.paused_time_s);
      const pauseCount = Number(result.pause_count);
      await activityTimingOverrides.save(activityId, {
        moving_time: croppedMovingTime,
        elapsed_time: croppedElapsedTime,
        moving_time_s: croppedMovingTime,
        elapsed_time_s: croppedElapsedTime,
        paused_time_s: Number.isFinite(pausedTime) && pausedTime >= 0
          ? pausedTime
          : Math.max(0, croppedElapsedTime - croppedMovingTime),
        pause_count: Number.isFinite(pauseCount) && pauseCount >= 0
          ? pauseCount
          : 0,
      });
    } else {
      console.warn(
        `[ActivityTiming] Crop saved for activity ${activityId}, but its response did not contain valid elapsed_time and moving_time values`,
      );
    }
    return result as CropActivityResult;
  },

};

export const runRouteAPI = {
  async get(routeId: number): Promise<SavedRunRouteVisibility> {
    const response = await api.get(`${RUN_ROUTES_PATH}/${encodeURIComponent(String(routeId))}/`);
    return (response.data?.data ?? response.data) as SavedRunRouteVisibility;
  },

  async setVisibility(routeId: number, isPublic: boolean): Promise<void> {
    await api.patch(`${RUN_ROUTES_PATH}/${encodeURIComponent(String(routeId))}/visibility/`, {
      is_public: isPublic,
    });
  },

};
