import { Feather, Ionicons } from '@expo/vector-icons';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Animated,
    Easing,
    InteractionManager,
    Modal,
    Pressable,
    RefreshControl,
    ScrollView,
    StatusBar,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import Reanimated, {
    cancelAnimation,
    interpolateColor,
    Easing as ReanimatedEasing,
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withTiming
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import BenchmarkBadgeIcon from '../../components/BenchmarkBadgeIcon';
import { RunningLoader } from '../../components/common/RunningLoader';
import MotionEntrance from '../../components/MotionEntrance';
import { useQuestionnaire } from '../../contexts/QuestionnaireContext';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../service/auth';
import { storage } from '../../service/storage';
import { customWorkoutAPI, type UserWorkoutResponse } from '../../service/customWorkout';
import { workoutPlanAPI } from '../../service/api';
import { type CurrentWorkout } from '../../service/workoutPlan';
import { activityAPI, BackendActivity } from '../../src/services/activityApi';
import ActivityStore from '../../src/services/activityStore';
import { BenchmarkStore } from '../../src/services/benchmarkStore';
import {
    PlanBenchmarkStore,
    type PlanBenchmarkAssignment,
} from '../../src/services/planBenchmarkStore';
import {
    AggregatedStats,
    calculatePeriodStats,
    calculateYearStats,
    ChartBarPoint,
    formatKm,
    formatPaceMinutes,
    formatTimeHoursMins,
    getMonthName,
    normalizeActivities,
    PeriodFilter,
    UnifiedActivity
} from '../../src/utils/statsCalculations';
import {
    buildPlanFromPlanSegments,
    buildWorkoutExecutionPlan,
    type WorkoutExecutionStep
} from '../../src/utils/workoutPlanBuilder';

const CHART_BAR_MAX_HEIGHT = 160;
const RANGE_SELECTION_DURATION_MS = 240;
const PERIOD_TAB_SHIFT_DURATION_MS = 400;
const CHART_REFLOW_DURATION_MS = 420;

interface PeriodStatsCache {
  activities: UnifiedActivity[];
  period: PeriodFilter;
  year: number;
  month: number;
  weekDate: number;
  stats: AggregatedStats;
}

interface AnimatedPeriodTabProps {
  styles: ReturnType<typeof getThemeStyles>;
  label: string;
  active: boolean;
  reduceMotion: boolean;
  onPress: () => void;
}

function AnimatedPeriodTab({ styles, label, active, reduceMotion, onPress }: AnimatedPeriodTabProps) {
  const selectionProgress = useSharedValue(active ? 1 : 0);

  useEffect(() => {
    cancelAnimation(selectionProgress);
    if (reduceMotion) {
      selectionProgress.value = active ? 1 : 0;
      return;
    }
    selectionProgress.value = withTiming(active ? 1 : 0, {
      duration: PERIOD_TAB_SHIFT_DURATION_MS,
      easing: ReanimatedEasing.inOut(ReanimatedEasing.ease),
    });
  }, [active, reduceMotion, selectionProgress]);

  const backgroundStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      selectionProgress.value,
      [0, 1],
      ['rgba(48, 209, 88, 0)', '#30D158'],
    ),
  }));
  const labelStyle = useAnimatedStyle(() => ({
    color: interpolateColor(selectionProgress.value, [0, 1], ['#8E8E93', '#000000']),
  }));

  return (
    <TouchableOpacity
      style={styles.periodTab}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      activeOpacity={0.8}
    >
      <Reanimated.View
        pointerEvents="none"
        style={[styles.periodTabBackground, backgroundStyle]}
      />
      <Reanimated.Text style={[styles.periodTabText, labelStyle]}>
        {label}
      </Reanimated.Text>
    </TouchableOpacity>
  );
}

interface AnimatedStatsBarProps {
  styles: ReturnType<typeof getThemeStyles>;
  pointKey: string;
  label: string;
  fullLabel: string;
  value: number;
  isCurrent: boolean;
  height: number;
  selected: boolean;
  reduceMotion: boolean;
  onPress: (pointKey: string) => void;
}

function StatsRecordList({
  rows,
  loading,
  activityType,
  onPress,
  styles,
}: {
  rows: StatsRecord[];
  loading: boolean;
  activityType: 'RUN' | 'WALK';
  onPress: (id: string | number) => void;
  styles: ReturnType<typeof getThemeStyles>;
}) {
  if (rows.length === 0) {
    return (
      <Text style={styles.recordEmptyText}>
        {loading && activityType === 'RUN'
          ? 'Calculating fastest distances…'
          : `No qualifying ${activityType.toLowerCase()} activities in this period.`}
      </Text>
    );
  }

  return (
    <View>
      {rows.map((row) => (
        <TouchableOpacity key={`${row.title}-${row.activityId}`} style={styles.recordRow} onPress={() => onPress(row.activityId)} activeOpacity={0.75}>
          <Feather name={row.icon as any} size={18} color="#30D158" />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.benchmarkTitle}>{row.title}</Text>
            <Text style={styles.benchmarkSubtitle}>{row.date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</Text>
          </View>
          <Text style={styles.bestValue}>{row.value}</Text>
          <Feather name="chevron-right" size={18} color="#8E8E93" />
        </TouchableOpacity>
      ))}
    </View>
  );
}

function AnimatedStatsBar({
  styles,
  pointKey,
  label,
  fullLabel,
  value,
  isCurrent,
  height,
  selected,
  reduceMotion,
  onPress,
}: AnimatedStatsBarProps) {
  const animatedHeight = useSharedValue(height);
  const selectionProgress = useSharedValue(selected ? 1 : 0);

  useEffect(() => {
    cancelAnimation(animatedHeight);
    if (reduceMotion) {
      animatedHeight.value = height;
      return;
    }
    animatedHeight.value = withTiming(height, {
      duration: CHART_REFLOW_DURATION_MS,
      easing: ReanimatedEasing.inOut(ReanimatedEasing.ease),
    });
  }, [animatedHeight, height, reduceMotion]);

  useEffect(() => {
    cancelAnimation(selectionProgress);
    if (reduceMotion) {
      selectionProgress.value = selected ? 1 : 0;
      return;
    }
    selectionProgress.value = withTiming(selected ? 1 : 0, {
      duration: RANGE_SELECTION_DURATION_MS,
      easing: ReanimatedEasing.inOut(ReanimatedEasing.ease),
    });
  }, [reduceMotion, selected, selectionProgress]);

  const fillStyle = useAnimatedStyle(() => ({
    height: animatedHeight.value,
    backgroundColor: value > 0
      ? interpolateColor(selectionProgress.value, [0, 1], ['#0A84FF', '#30D158'])
      : '#2A2A2E',
    opacity: value === 0 ? 0.35 : 1,
  }), [value]);

  return (
    <TouchableOpacity
      style={styles.barColumn}
      onPress={() => onPress(pointKey)}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={`${fullLabel}, ${value.toFixed(2)} kilometers`}
    >
      <View style={styles.barTrack}>
        <Reanimated.View style={[styles.barFill, fillStyle]} />
      </View>
      <Text
        style={[
          styles.barLabel,
          isCurrent && styles.barLabelCurrent,
          selected && styles.barLabelSelected,
        ]}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}

const FASTEST_DISTANCE_TARGETS = [
  { title: 'Fastest 1K', meters: 1000 },
  { title: 'Fastest 1 Mile', meters: 1609.344 },
  { title: 'Fastest 5K', meters: 5000 },
  { title: 'Fastest 10K', meters: 10000 },
  { title: 'Fastest Half Marathon', meters: 21097.5 },
  { title: 'Fastest Full Marathon', meters: 42195 },
];

type StatsRecord = { title: string; value: string; icon: string; activityId: string | number; date: Date };

const getFastestRouteTime = (activity: BackendActivity, targetMeters: number): number | null => {
  const points = activity.route?.points ?? activity.route?.gps_points ?? activity.gps_points ?? activity.points ?? [];
  let samples: Array<{ distance: number; time: number }> = [];
  const tracks: Array<Array<{ distance: number; time: number }>> = [];
  let distance = 0;
  let previous: { latitude: number; longitude: number; timestamp: number } | null = null;
  const earthRadiusMeters = 6371000;
  const flush = () => {
    if (samples.length > 1) tracks.push(samples);
    samples = [];
    distance = 0;
    previous = null;
  };

  for (const point of points) {
    const time = point.timestamp ? Date.parse(point.timestamp) / 1000 : Number.NaN;
    const valid = !point.is_paused && !point.is_extra_distance
      && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90
      && Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180
      && Number.isFinite(time)
      && (point.accuracy == null || (point.accuracy >= 0 && point.accuracy <= 50));
    if (!valid) { flush(); continue; }
    if (previous) {
      const delta = time - previous.timestamp;
      const lat1 = previous.latitude * Math.PI / 180;
      const lat2 = point.latitude * Math.PI / 180;
      const dLat = lat2 - lat1;
      const dLon = (point.longitude - previous.longitude) * Math.PI / 180;
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
      const meters = earthRadiusMeters * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      if (delta <= 0 || delta > 30 || !Number.isFinite(meters) || meters / delta > 12) {
        flush();
      } else {
        distance += meters;
      }
    }
    samples.push({ distance, time });
    previous = { latitude: point.latitude, longitude: point.longitude, timestamp: time };
  }
  flush();

  let best = Number.POSITIVE_INFINITY;
  for (const track of tracks) {
    let end = 1;
    for (let start = 0; start < track.length; start += 1) {
      const target = track[start].distance + targetMeters;
      if (target > track[track.length - 1].distance) break;
      end = Math.max(end, start + 1);
      while (end < track.length && track[end].distance < target) end += 1;
      if (end >= track.length) break;
      const left = track[end - 1];
      const right = track[end];
      const span = right.distance - left.distance;
      if (span <= 0) continue;
      const crossingTime = left.time + ((target - left.distance) / span) * (right.time - left.time);
      const elapsed = crossingTime - track[start].time;
      if (elapsed > 0) best = Math.min(best, elapsed);
    }

    let start = 0;
    for (end = 0; end < track.length; end += 1) {
      const target = track[end].distance - targetMeters;
      if (target < 0) continue;
      while (start + 1 < end && track[start + 1].distance <= target) start += 1;
      if (start + 1 >= track.length) continue;
      const left = track[start];
      const right = track[start + 1];
      const span = right.distance - left.distance;
      if (span <= 0) continue;
      const crossingTime = left.time + ((target - left.distance) / span) * (right.time - left.time);
      const elapsed = track[end].time - crossingTime;
      if (elapsed > 0) best = Math.min(best, elapsed);
    }
  }
  return Number.isFinite(best) ? best : null;
};

const buildStatsRecords = (items: BackendActivity[], activityType: 'RUN' | 'WALK'): StatsRecord[] => {
  const records = items.filter((item) => String(item.activity_type).toUpperCase() === activityType);
  const rows: StatsRecord[] = [];
  const addBest = (title: string, icon: string, valueFor: (item: BackendActivity) => number, format: (value: number) => string) => {
    const candidate = records.reduce<BackendActivity | null>((best, item) => {
      const value = valueFor(item);
      return value > 0 && (!best || value > valueFor(best)) ? item : best;
    }, null);
    if (candidate) rows.push({
      title,
      value: format(valueFor(candidate)),
      icon,
      activityId: candidate.id,
      date: new Date(candidate.start_time),
    });
  };
  addBest(activityType === 'RUN' ? 'Longest Run' : 'Longest Walk', 'navigation', (item) => Number(item.distance || 0), (value) => formatKm(value / 1000));
  addBest('Longest Time', 'clock', (item) => Number(item.elapsed_time || item.moving_time || 0), (value) => {
    const seconds = Math.round(value);
    return `${String(Math.floor(seconds / 3600)).padStart(2, '0')}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  });
  if (activityType === 'RUN') {
    FASTEST_DISTANCE_TARGETS.forEach((target) => {
      let fastest: { activity: BackendActivity; seconds: number } | null = null;
      records.forEach((item) => {
        const seconds = getFastestRouteTime(item, target.meters);
        if (seconds && (!fastest || seconds < fastest.seconds)) fastest = { activity: item, seconds };
      });
      if (fastest) {
        const best = fastest as { activity: BackendActivity; seconds: number };
        const seconds = Math.ceil(best.seconds);
        rows.push({
          title: target.title,
          value: `${String(Math.floor(seconds / 3600)).padStart(2, '0')}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`,
          icon: 'zap',
          activityId: best.activity.id,
          date: new Date(best.activity.start_time),
        });
      }
    });
  }
  return rows;
};

export default function StatsScreen() {
  const { workoutPlan, fetchWorkoutPlan } = useQuestionnaire();
  const { user } = useAuth();
  const [customWorkouts, setCustomWorkouts] = useState<UserWorkoutResponse[]>([]);
  const [benchmarkIds, setBenchmarkIds] = useState<number[]>([]);
  const [planBenchmarks, setPlanBenchmarks] = useState<PlanBenchmarkAssignment[]>([]);

  const userCustomWorkouts = useMemo(() => {
    return customWorkouts.filter((w) => w.is_custom !== false && w.plan == null);
  }, [customWorkouts]);

  const hasCustomWorkouts = userCustomWorkouts.length > 0;

  const hasPlanWorkouts = Boolean(
    (workoutPlan?.weeks && workoutPlan.weeks.some((wk) => wk.workouts?.length > 0)) ||
    customWorkouts.some((w) => w.is_custom === false || w.plan != null)
  );

  const hasActivePlan = Boolean(
    hasPlanWorkouts || planBenchmarks.length > 0
  );

  const { isDark } = useTheme();
  const reduceMotion = useReducedMotion();
  const styles = getThemeStyles(isDark);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [period, setPeriod] = useState<PeriodFilter>('week');
  const [statsView, setStatsView] = useState<'record' | 'stats'>('stats');
  const [recordType, setRecordType] = useState<'RUN' | 'WALK'>('RUN');
  const [activities, setActivities] = useState<UnifiedActivity[]>([]);
  const [backendActivities, setBackendActivities] = useState<BackendActivity[]>([]);
  const [recordActivityData, setRecordActivityData] = useState<Record<string, BackendActivity>>({});
  const [isCalculatingRecords, setIsCalculatingRecords] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const requestedRouteIds = useMemo(() => new Set<string>(), []);
  const [selectedPointKey, setSelectedPointKey] = useState<string | null>(null);
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(new Date().getMonth());
  const [selectedWeekDate, setSelectedWeekDate] = useState<Date>(new Date());
  const chartValueHighlight = useMemo(() => new Animated.Value(1), []);
  const [periodStatsCache, setPeriodStatsCache] = useState<PeriodStatsCache | null>(null);
  const distributionAnim = useMemo(() => new Animated.Value(0), []);
  const [showYearModal, setShowYearModal] = useState(false);
  const [showBenchmarkModal, setShowBenchmarkModal] = useState(false);
  const [startingWorkoutId, setStartingWorkoutId] = useState<number | null>(null);
  const [startingPlanKey, setStartingPlanKey] = useState<string | null>(null);
  const [chartReady, setChartReady] = useState(false);
  const [savedStats, setSavedStats] = useState<AggregatedStats | null>(null);

  useEffect(() => {
    const task = InteractionManager.runAfterInteractions(() => setChartReady(true));
    return () => task.cancel();
  }, []);

  useEffect(() => {
    fetchWorkoutPlan().catch(() => {});
  }, [fetchWorkoutPlan]);

  const loadActivities = useCallback(async () => {
    try {
      const localList = ActivityStore.list();
      let backendList: BackendActivity[] = [];
      try {
        const cached = await activityAPI.getCachedFirstPage();
        if (cached?.activities && cached.activities.length > 0) {
          backendList = cached.activities;
          // Publish the saved snapshot before any network requests so the screen
          // can render useful stats while the complete history is refreshed.
          setBackendActivities(backendList);
          const cachedPlanWorkouts = (workoutPlan?.weeks ?? []).flatMap((wk) => wk.workouts ?? []);
          setActivities(normalizeActivities(backendList, localList, [], cachedPlanWorkouts));
          setLoading(false);
        }
      } catch {
        // continue
      }

      const historyRequest = (async () => {
        const freshList: BackendActivity[] = [];
        let cursor: string | null = null;
        let hasMore = true;
        let pages = 0;
        do {
          const previousCursor = cursor;
          const page = await activityAPI.listPage(cursor, 200);
          if (page.activities.length === 0) break;
          freshList.push(...page.activities);
          cursor = page.nextCursor;
          hasMore = page.hasMore && Boolean(cursor) && cursor !== previousCursor;
          pages += 1;
        } while (hasMore && pages < 100);
        if (freshList.length > 0 || pages > 0) {
          backendList = Array.from(new Map(freshList.map((activity) => [String(activity.id), activity])).values());
          setHistoryError(null);
        }
      })().catch((err) => {
        setHistoryError('Unable to refresh workout history. Showing available saved activities.');
        console.warn('Could not fetch backend activities for stats:', err);
      });

      const benchmarkRequest = (async () => {
        try {
          const [customRes, benchIds, planBenchList] = await Promise.all([
          customWorkoutAPI.list(),
          BenchmarkStore.getBenchmarkIds(),
          PlanBenchmarkStore.getActiveBenchmarkList(),
          ]);
          const customList = Array.isArray(customRes.data)
            ? customRes.data
            : ((customRes.data as any)?.results || []);
          setCustomWorkouts(customList);
          const serverBenchIds = customList
            .filter((w: UserWorkoutResponse) => w.is_custom !== false && w.plan == null && Boolean(w.is_benchmark))
            .map((w: UserWorkoutResponse) => w.id);
          setBenchmarkIds(Array.from(new Set([...serverBenchIds, ...benchIds])));
          setPlanBenchmarks(planBenchList);
          return customList;
        } catch (err) {
          console.warn('Error loading custom workouts for stats benchmarks:', err);
          console.warn('Error loading plan benchmarks for stats:', err);
          return [] as UserWorkoutResponse[];
        }
      })();

      // Collect plan workouts from training plan
      let currentPlan = workoutPlan;
      if (!currentPlan) {
        try {
          const planRes = await workoutPlanAPI.getCurrent();
          if (planRes?.data?.weeks) {
            currentPlan = planRes.data;
          }
        } catch {
          // No current plan
        }
      }
      const planWorkoutsList: CurrentWorkout[] = [];
      if (currentPlan?.weeks) {
        for (const wk of currentPlan.weeks) {
          if (Array.isArray(wk.workouts)) {
            planWorkoutsList.push(...wk.workouts);
          }
        }
      }

      // Unify workouts from ALL sides:
      // 1. Backend activities (free runs, quick runs, walks, completed runs)
      // 2. Local activities
      // 3. Custom workouts
      // 4. Training plan workouts
      const [customList] = await Promise.all([benchmarkRequest, historyRequest]);
      setBackendActivities(backendList);
      const unified = normalizeActivities(backendList, localList, customList, planWorkoutsList);
      setActivities(unified);
    } catch (e) {
      setHistoryError('Unable to refresh workout history. Showing available saved activities.');
      console.warn('Error loading stats activities:', e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [workoutPlan]);

  /* eslint-disable react-hooks/immutability */
  useFocusEffect(
    useCallback(() => {
      const task = InteractionManager.runAfterInteractions(() => loadActivities());
      BenchmarkStore.getBenchmarkIds().then((ids) => {
        setBenchmarkIds((prev) => Array.from(new Set([...prev, ...ids])));
      });
      PlanBenchmarkStore.getActiveBenchmarkList().then(setPlanBenchmarks);
      const unsub = BenchmarkStore.subscribe((ids) => {
        setBenchmarkIds((prev) => Array.from(new Set([...prev, ...ids])));
      });
      const unsubPlan = PlanBenchmarkStore.subscribe((assignments) => {
        setPlanBenchmarks(Object.values(assignments).filter((a) => a && a.isBenchmark));
      });
      return () => {
        task.cancel();
        unsub();
        unsubPlan();
      };
    }, [loadActivities])
  );
  /* eslint-enable react-hooks/immutability */

  const benchmarkWorkouts = useMemo(() => {
    return customWorkouts.filter(
      (w) => w.is_custom !== false && w.plan == null && Boolean(w.is_benchmark || benchmarkIds.includes(w.id))
    );
  }, [customWorkouts, benchmarkIds]);

  const activePlanBenchmarks = useMemo(() => {
    const map = new Map<string, PlanBenchmarkAssignment>();

    // 1. Add plan benchmark assignments from local store
    for (const pb of planBenchmarks) {
      if (pb && pb.isBenchmark) {
        const key = pb.workoutKey || pb.planWorkoutTitle || 'plan';
        map.set(key, pb);
      }
    }

    // 2. Add / merge plan workouts directly from database workouts table (where is_custom === false or plan != null, and is_benchmark === true)
    const dbPlanBenchmarks = customWorkouts.filter(
      (w) => (w.is_custom === false || w.plan != null) && Boolean(w.is_benchmark)
    );
    for (const w of dbPlanBenchmarks) {
      const key = String(w.id);
      const dateKey = w.workout_date || '';
      const existing = (dateKey && map.get(dateKey)) || map.get(key);
      if (existing) {
        existing.workoutDbId = w.id;
      } else {
        map.set(key, {
          workoutKey: key,
          isBenchmark: true,
          benchmarkType: 'plan',
          benchmarkTitle: w.title || 'Plan Benchmark',
          workoutDbId: w.id,
          planWorkoutTitle: w.title,
          planWorkoutDate: w.workout_date || undefined,
          planWorkoutDay: w.weekday || undefined,
          planWorkoutType: w.workout_type,
          planWorkoutDistance: w.display_distance
            ? `${w.display_distance} ${w.distance_unit || 'km'}`
            : w.distance
            ? `${(w.distance / 1000).toFixed(1)} km`
            : undefined,
          planWorkoutDuration: w.duration ? `${Math.round(w.duration / 60)} min` : undefined,
          planWorkoutPace: w.target_pace || w.pace || undefined,
          planWorkoutSegments: w.segments,
          notes: w.notes,
        });
      }
    }

    return Array.from(map.values());
  }, [planBenchmarks, customWorkouts]);

  const totalBenchmarksCount = hasActivePlan
    ? activePlanBenchmarks.length
    : benchmarkWorkouts.length;

  const handleStartBenchmarkWorkout = (workout: UserWorkoutResponse) => {
    setStartingWorkoutId(workout.id);
    const plan = buildWorkoutExecutionPlan(workout);
    setShowBenchmarkModal(false);
    router.push({
      pathname: '/(app)/screens/map',
      params: {
        workoutTitle: workout.title || 'Benchmark Workout',
        workoutPlan: JSON.stringify(plan),
      },
    });
    setTimeout(() => setStartingWorkoutId(null), 1000);
  };

  const handleStartPlanBenchmark = (pb: PlanBenchmarkAssignment) => {
    setStartingPlanKey(pb.workoutKey);
    setShowBenchmarkModal(false);

    let planSteps: WorkoutExecutionStep[] = [];
    if (pb.benchmarkType === '1k') {
      planSteps = [
        { id: 'bench-1k-warmup', title: 'Warm Up (Easy Jog)', stepType: 'Warmup', targetType: 'DURATION', targetDurationSeconds: 300 },
        { id: 'bench-1k-run', title: '1 km Benchmark (Max Effort)', stepType: 'Run', targetType: 'DISTANCE', targetDistanceMeters: 1000 },
        { id: 'bench-1k-cooldown', title: 'Cool Down', stepType: 'Cooldown', targetType: 'DURATION', targetDurationSeconds: 300 },
      ];
    } else if (pb.benchmarkType === '5k') {
      planSteps = [
        { id: 'bench-5k-warmup', title: 'Warm Up (Easy Jog)', stepType: 'Warmup', targetType: 'DURATION', targetDurationSeconds: 300 },
        { id: 'bench-5k-run', title: '5 km Benchmark (Paced Effort)', stepType: 'Run', targetType: 'DISTANCE', targetDistanceMeters: 5000 },
        { id: 'bench-5k-cooldown', title: 'Cool Down', stepType: 'Cooldown', targetType: 'DURATION', targetDurationSeconds: 300 },
      ];
    } else if (pb.benchmarkType === 'cooper') {
      planSteps = [
        { id: 'bench-cooper-warmup', title: 'Warm Up (Easy Jog)', stepType: 'Warmup', targetType: 'DURATION', targetDurationSeconds: 300 },
        { id: 'bench-cooper-run', title: '12-Minute Cooper Test (Max Distance)', stepType: 'Run', targetType: 'DURATION', targetDurationSeconds: 720 },
        { id: 'bench-cooper-cooldown', title: 'Cool Down', stepType: 'Cooldown', targetType: 'DURATION', targetDurationSeconds: 300 },
      ];
    } else if (Array.isArray(pb.planWorkoutSegments) && pb.planWorkoutSegments.length > 0) {
      planSteps = buildPlanFromPlanSegments(pb.planWorkoutSegments, pb.planWorkoutTitle || pb.benchmarkTitle);
    }

    if (planSteps.length > 0) {
      router.push({
        pathname: '/(app)/screens/map',
        params: {
          workoutTitle: pb.benchmarkTitle || pb.planWorkoutTitle || 'Benchmark Workout',
          workoutPlan: JSON.stringify(planSteps),
        },
      });
    } else {
      router.push({
        pathname: '/(app)/run',
        params: {
          workoutId: pb.workoutKey,
          workoutTitle: `${pb.planWorkoutTitle || pb.benchmarkTitle} (Benchmark)`,
          workoutType: 'Benchmark',
          workoutDuration: pb.planWorkoutDuration,
          workoutDistance: pb.planWorkoutDistance,
          workoutPace: pb.planWorkoutPace,
        },
      });
    }
    setTimeout(() => setStartingPlanKey(null), 1000);
  };

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    loadActivities();
  }, [loadActivities]);

  const animateChartValue = useCallback(() => {
    chartValueHighlight.stopAnimation();

    if (reduceMotion) {
      chartValueHighlight.setValue(1);
      return;
    }

    chartValueHighlight.setValue(0);
    Animated.timing(chartValueHighlight, {
      toValue: 1,
      duration: RANGE_SELECTION_DURATION_MS,
      easing: Easing.inOut(Easing.ease),
      useNativeDriver: true,
    }).start();
  }, [chartValueHighlight, reduceMotion]);

  const triggerTransition = useCallback((updateFn: () => void) => {
    updateFn();
    animateChartValue();
  }, [animateChartValue]);

  const selectedWeekMonday = useMemo(() => {
    const base = new Date(selectedWeekDate);
    const day = (base.getDay() + 6) % 7;
    const monday = new Date(base.getFullYear(), base.getMonth(), base.getDate() - day);
    monday.setHours(0, 0, 0, 0);
    return monday;
  }, [selectedWeekDate]);

  useEffect(() => {
    if (statsView !== 'record' || backendActivities.length === 0) return;
    const candidates = backendActivities.filter((activity) => (
      String(activity.activity_type).toUpperCase() === 'RUN'
      && Number(activity.distance) >= FASTEST_DISTANCE_TARGETS[0].meters
      && !(activity.route?.points?.length || activity.route?.gps_points?.length || activity.gps_points?.length || activity.points?.length)
    ));
    const pending = candidates.filter((activity) => {
      const id = String(activity.id);
      if (requestedRouteIds.has(id)) return false;
      requestedRouteIds.add(id);
      return true;
    });
    if (pending.length === 0) return;
    let cancelled = false;
    setIsCalculatingRecords(true);
    const loaded: Record<string, BackendActivity> = {};
    let cursor = 0;
    const worker = async () => {
      while (cursor < pending.length) {
        const activity = pending[cursor++];
        try {
          loaded[String(activity.id)] = await activityAPI.get(activity.id);
        } catch {
          requestedRouteIds.delete(String(activity.id));
        }
      }
    };
    void Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker)).then(() => {
      if (!cancelled) setRecordActivityData((previous) => ({ ...previous, ...loaded }));
      setIsCalculatingRecords(false);
    });
    return () => { cancelled = true; };
  }, [backendActivities, requestedRouteIds, statsView]);

  const recordActivities = useMemo(() => backendActivities.map((activity) => (
    recordActivityData[String(activity.id)]
      ? { ...activity, ...recordActivityData[String(activity.id)] }
      : activity
  )), [backendActivities, recordActivityData]);
  const periodRecordActivities = useMemo(() => {
    if (period === 'all') return recordActivities;
    let start: Date;
    let end: Date;
    if (period === 'week') {
      start = selectedWeekMonday;
      end = new Date(selectedWeekMonday.getTime() + 7 * 86400000);
    } else if (period === 'month') {
      start = new Date(selectedYear, selectedMonth, 1);
      end = new Date(selectedYear, selectedMonth + 1, 1);
    } else {
      start = new Date(selectedYear, 0, 1);
      end = new Date(selectedYear + 1, 0, 1);
    }
    return recordActivities.filter((activity) => {
      const date = new Date(activity.start_time);
      return Number.isFinite(date.getTime()) && date >= start && date < end;
    });
  }, [period, recordActivities, selectedMonth, selectedWeekMonday, selectedYear]);
  const selectedPeriodBenchmarkCount = useMemo(() => {
    if (period === 'all') return totalBenchmarksCount;
    let start: Date;
    let end: Date;
    if (period === 'week') {
      start = selectedWeekMonday;
      end = new Date(selectedWeekMonday.getTime() + 7 * 86400000);
    } else if (period === 'month') {
      start = new Date(selectedYear, selectedMonth, 1);
      end = new Date(selectedYear, selectedMonth + 1, 1);
    } else {
      start = new Date(selectedYear, 0, 1);
      end = new Date(selectedYear + 1, 0, 1);
    }
    if (hasActivePlan) {
      return activePlanBenchmarks.filter((item) => {
        if (!item.planWorkoutDate) return true;
        const date = new Date(item.planWorkoutDate);
        return date >= start && date < end;
      }).length;
    }
    return benchmarkWorkouts.filter((workout) => {
      if (!workout.workout_date) return true;
      const date = new Date(workout.workout_date);
      return date >= start && date < end;
    }).length;
  }, [activePlanBenchmarks, benchmarkWorkouts, hasActivePlan, period, selectedMonth, selectedWeekMonday, selectedYear, totalBenchmarksCount]);
  const selectedPeriodPlanBenchmarks = useMemo(() => activePlanBenchmarks.filter((item) => {
    if (period === 'all' || !item.planWorkoutDate) return true;
    const date = new Date(item.planWorkoutDate);
    if (period === 'week') return date >= selectedWeekMonday && date < new Date(selectedWeekMonday.getTime() + 7 * 86400000);
    if (period === 'month') return date.getFullYear() === selectedYear && date.getMonth() === selectedMonth;
    return date.getFullYear() === selectedYear;
  }), [activePlanBenchmarks, period, selectedMonth, selectedWeekMonday, selectedYear]);
  const selectedPeriodCustomBenchmarks = useMemo(() => benchmarkWorkouts.filter((item) => {
    if (period === 'all' || !item.workout_date) return true;
    const date = new Date(item.workout_date);
    if (period === 'week') return date >= selectedWeekMonday && date < new Date(selectedWeekMonday.getTime() + 7 * 86400000);
    if (period === 'month') return date.getFullYear() === selectedYear && date.getMonth() === selectedMonth;
    return date.getFullYear() === selectedYear;
  }), [benchmarkWorkouts, period, selectedMonth, selectedWeekMonday, selectedYear]);
  const periodRecords = useMemo(() => buildStatsRecords(periodRecordActivities, recordType), [periodRecordActivities, recordType]);
  const allTimeRecords = useMemo(() => buildStatsRecords(recordActivities, recordType), [recordActivities, recordType]);

  // Aggregate stats based on active period, year, month, and week
  const stats: AggregatedStats = useMemo(() => {
    const cached = periodStatsCache;
    if (
      cached &&
      cached.activities === activities &&
      cached.period === period &&
      cached.year === selectedYear &&
      cached.month === selectedMonth &&
      cached.weekDate === selectedWeekMonday.getTime()
    ) {
      return cached.stats;
    }
    if (activities.length === 0 && savedStats) return savedStats;
    return calculatePeriodStats(activities, period, selectedYear, selectedMonth, selectedWeekMonday);
  }, [activities, period, selectedYear, selectedMonth, selectedWeekMonday, periodStatsCache, savedStats]);

  const statsCacheKey = useMemo(() => {
    const userKey = user?.id == null ? 'anonymous' : String(user.id);
    return `stats_summary_v1_${userKey}_${period}_${selectedYear}_${selectedMonth}_${selectedWeekMonday.toISOString().slice(0, 10)}`;
  }, [period, selectedMonth, selectedWeekMonday, selectedYear, user?.id]);

  useEffect(() => {
    let cancelled = false;
    setSavedStats(null);
    storage.getItem(statsCacheKey).then((raw) => {
      if (!raw || cancelled) return;
      const parsed = JSON.parse(raw) as AggregatedStats;
      parsed.chartData = parsed.chartData.map((point) => ({
        ...point,
        targetDate: point.targetDate ? new Date(point.targetDate) : undefined,
      }));
      if (!cancelled) setSavedStats(parsed);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [statsCacheKey]);

  useEffect(() => {
    if (activities.length === 0) return;
    storage.setItem(statsCacheKey, JSON.stringify(stats)).catch(() => {});
  }, [activities.length, stats, statsCacheKey]);

  useEffect(() => {
    if (reduceMotion) {
      distributionAnim.setValue(1);
      return;
    }

    distributionAnim.setValue(0);
    Animated.timing(distributionAnim, {
      toValue: 1,
      duration: 420,
      useNativeDriver: false,
    }).start();
  }, [distributionAnim, reduceMotion, stats.runCount, stats.walkCount]);

  const weekCompletion = useMemo(() => {
    const weeklyStats = calculatePeriodStats(activities, 'week', selectedYear, selectedMonth, selectedWeekMonday);
    return {
      workouts: weeklyStats.totalWorkouts,
      distanceKm: weeklyStats.totalDistanceKm,
    };
  }, [activities, selectedYear, selectedMonth, selectedWeekMonday]);

  // Available years from recorded activities
  const availableYears = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const activityYears = activities.map((activity) => activity.date.getFullYear());
    const registeredAt = user?.created_at ? new Date(user.created_at) : null;
    const registrationYear = registeredAt && Number.isFinite(registeredAt.getTime())
      ? registeredAt.getFullYear()
      : undefined;
    const firstYear = Math.min(
      currentYear,
      ...activityYears,
      ...(registrationYear === undefined ? [] : [registrationYear]),
    );
    return Array.from({ length: currentYear - firstYear + 1 }, (_, index) => currentYear - index);
  }, [activities, user?.created_at]);

  // Stats for the selected calendar year (Summary List Card)
  const yearStats = useMemo(() => {
    return calculateYearStats(activities, selectedYear);
  }, [activities, selectedYear]);

  // Active selected chart point (or current/latest active point by default)
  const activePoint: ChartBarPoint | null = useMemo(() => {
    if (!stats.chartData.length) return null;
    if (selectedPointKey) {
      const found = stats.chartData.find((p) => p.key === selectedPointKey);
      if (found) return found;
    }
    const current = stats.chartData.find((p) => p.isCurrent && p.value > 0);
    if (current) return current;
    const lastActive = [...stats.chartData].reverse().find((p) => p.value > 0);
    return lastActive || stats.chartData[0];
  }, [stats.chartData, selectedPointKey]);
  // Dynamic distance and label for the hero card (bold KM updates dynamically on selection)
  const displayedDistance = useMemo(() => {
    if (selectedPointKey && activePoint) {
      return activePoint.value.toFixed(1);
    }
    return stats.totalDistanceKm.toFixed(1);
  }, [selectedPointKey, activePoint, stats.totalDistanceKm]);

  const displayedLabel = useMemo(() => {
    if (selectedPointKey && activePoint) {
      if (period === 'all') {
        return `YEAR ${activePoint.label}`;
      }
      return (activePoint.fullLabel || activePoint.label).toUpperCase();
    }
    return period === 'week'
      ? 'DISTANCE THIS WEEK'
      : period === 'month'
      ? 'DISTANCE THIS MONTH'
      : period === 'year'
      ? 'DISTANCE THIS YEAR'
      : 'ALL-TIME DISTANCE';
  }, [selectedPointKey, activePoint, period]);

  // Dynamic Overview Metrics reflecting active selection or current period
  const activeMetrics = useMemo(() => {
    if (selectedPointKey && activePoint) {
      const pointActs = activities.filter((a) => {
        if (period === 'week' && activePoint.targetDate) {
          return a.date.toDateString() === activePoint.targetDate.toDateString();
        }
        if (period === 'month' && activePoint.targetDate) {
          const d = a.date.getDate();
          const startDay = activePoint.targetDate.getDate();
          return (
            a.date.getFullYear() === selectedYear &&
            a.date.getMonth() === selectedMonth &&
            d >= startDay &&
            d <= startDay + 6
          );
        }
        if (period === 'year' && activePoint.monthIndex !== undefined) {
          return (
            a.date.getFullYear() === selectedYear &&
            a.date.getMonth() === activePoint.monthIndex
          );
        }
        if (period === 'all') {
          const targetY = activePoint.targetYear ?? activePoint.targetDate?.getFullYear() ?? parseInt(activePoint.label, 10);
          return a.date.getFullYear() === targetY;
        }
        return false;
      });

      const runs = pointActs.filter((a) => a.activityType === 'RUN').length;
      return {
        title: `Overview Metrics (${activePoint.label})`,
        runs,
        distanceKm: activePoint.value,
        calories: pointActs.reduce((acc, a) => acc + a.calories, 0),
        avgPaceSeconds: activePoint.paceSecondsPerKm,
        totalDurationSeconds: activePoint.durationSeconds,
        totalWorkouts: activePoint.workoutCount,
        totalHistoryWorkouts: activities.length,
      };
    }

    const periodLabel =
      period === 'week'
        ? 'Selected Week'
        : period === 'month'
        ? `${getMonthName(selectedMonth, false)} ${selectedYear}`
        : period === 'year'
        ? `${selectedYear}`
        : 'All Time';

    const totalHistoryRuns = activities.filter((a) => a.activityType === 'RUN').length;

    return {
      title: `Overview Metrics (${periodLabel})`,
      runs: period === 'all' ? stats.runCount : (stats.runCount > 0 ? stats.runCount : totalHistoryRuns),
      distanceKm: stats.totalDistanceKm,
      calories: stats.totalCalories,
      avgPaceSeconds: stats.averagePaceSeconds,
      totalDurationSeconds: stats.totalDurationSeconds,
      totalWorkouts: period === 'all' ? stats.totalWorkouts : activities.length,
      totalHistoryWorkouts: activities.length,
    };
  }, [selectedPointKey, activePoint, activities, period, selectedYear, selectedMonth, stats]);

  // Sub-Navigation actions with smooth fading transitions
  const navigatePrevWeek = () => {
    triggerTransition(() => {
      setSelectedWeekDate((prev) => {
        const next = new Date(prev);
        next.setDate(next.getDate() - 7);
        setSelectedYear(next.getFullYear());
        setSelectedMonth(next.getMonth());
        return next;
      });
      setSelectedPointKey(null);
    });
  };

  const navigateNextWeek = () => {
    triggerTransition(() => {
      setSelectedWeekDate((prev) => {
        const next = new Date(prev);
        next.setDate(next.getDate() + 7);
        setSelectedYear(next.getFullYear());
        setSelectedMonth(next.getMonth());
        return next;
      });
      setSelectedPointKey(null);
    });
  };

  const jumpToCurrentWeek = () => {
    triggerTransition(() => {
      const today = new Date();
      setSelectedWeekDate(today);
      setSelectedYear(today.getFullYear());
      setSelectedMonth(today.getMonth());
      setSelectedPointKey(null);
    });
  };

  const navigatePrevMonth = () => {
    triggerTransition(() => {
      if (selectedMonth === 0) {
        setSelectedMonth(11);
        setSelectedYear((y) => y - 1);
      } else {
        setSelectedMonth((m) => m - 1);
      }
      setSelectedPointKey(null);
    });
  };

  const navigateNextMonth = () => {
    triggerTransition(() => {
      if (selectedMonth === 11) {
        setSelectedMonth(0);
        setSelectedYear((y) => y + 1);
      } else {
        setSelectedMonth((m) => m + 1);
      }
      setSelectedPointKey(null);
    });
  };

  const jumpToCurrentMonth = () => {
    triggerTransition(() => {
      const today = new Date();
      setSelectedMonth(today.getMonth());
      setSelectedYear(today.getFullYear());
      setSelectedPointKey(null);
    });
  };

  const navigatePrevYear = () => {
    triggerTransition(() => {
      setSelectedYear((y) => y - 1);
      setSelectedPointKey(null);
    });
  };

  const navigateNextYear = () => {
    triggerTransition(() => {
      setSelectedYear((y) => y + 1);
      setSelectedPointKey(null);
    });
  };

  const jumpToCurrentYear = () => {
    triggerTransition(() => {
      setSelectedYear(new Date().getFullYear());
      setSelectedPointKey(null);
    });
  };

  // Bidirectional drill-down / drill-up handlers
  const drillDownToMonth = (monthIdx: number) => {
    triggerTransition(() => {
      setSelectedMonth(monthIdx);
      setPeriod('month');
      setSelectedPointKey(null);
    });
  };

  const drillDownToWeek = (targetDate: Date) => {
    triggerTransition(() => {
      setSelectedWeekDate(new Date(targetDate));
      setSelectedMonth(targetDate.getMonth());
      setSelectedYear(targetDate.getFullYear());
      setPeriod('week');
      setSelectedPointKey(null);
    });
  };

  const drillUpToMonth = () => {
    triggerTransition(() => {
      setPeriod('month');
      setSelectedPointKey(null);
    });
  };

  const drillUpToYear = () => {
    triggerTransition(() => {
      setPeriod('year');
      setSelectedPointKey(null);
    });
  };

  const handleBarPress = (pointKey: string) => {
    setSelectedPointKey((prev) => (prev === pointKey ? null : pointKey));
    animateChartValue();
  };

  const periodLabels: { id: PeriodFilter; label: string }[] = [
    { id: 'week', label: 'Week' },
    { id: 'month', label: 'Month' },
    { id: 'year', label: 'Year' },
    { id: 'all', label: 'All Time' },
  ];
  const handlePeriodChange = (nextPeriod: PeriodFilter) => {
    if (nextPeriod === period) return;

    const nextStats = calculatePeriodStats(
      activities,
      nextPeriod,
      selectedYear,
      selectedMonth,
      selectedWeekMonday
    );
    setPeriodStatsCache({
      activities,
      period: nextPeriod,
      year: selectedYear,
      month: selectedMonth,
      weekDate: selectedWeekMonday.getTime(),
      stats: nextStats,
    });
    animateChartValue();
    setPeriod(nextPeriod);
    setSelectedPointKey(null);
  };

  const openPeriodDatePicker = () => {
    if (period === 'year' || period === 'all') {
      setShowYearModal(true);
      return;
    }
    const value = period === 'week' ? selectedWeekDate : new Date(selectedYear, selectedMonth, 1);
    const earliestActivityDate = activities.reduce<Date | null>((earliest, activity) => (
      !earliest || activity.date < earliest ? activity.date : earliest
    ), null) ?? value;
    DateTimePickerAndroid.open({
      value,
      mode: 'date',
      display: 'default',
      maximumDate: new Date(),
      minimumDate: earliestActivityDate,
      onChange: (event, date) => {
        if (event.type !== 'set' || !date) return;
        if (period === 'week') {
          setSelectedWeekDate(date);
          setSelectedYear(date.getFullYear());
          setSelectedMonth(date.getMonth());
        } else {
          setSelectedYear(date.getFullYear());
          setSelectedMonth(date.getMonth());
        }
        setSelectedPointKey(null);
      },
    });
  };

  return (
    <View style={{ flex: 1 }}>
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} backgroundColor={isDark ? '#0A0A0C' : '#F8FAFC'} />

      {/* Screen Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>Statistics</Text>
          <Text style={styles.headerSubtitle}>
            Track your progress
          </Text>
        </View>

        <TouchableOpacity
          style={styles.refreshBtn}
          onPress={onRefresh}
          disabled={loading || refreshing}
          accessibilityLabel="Refresh Statistics"
        >
          {loading || refreshing ? (
            <RunningLoader size={18} fillColor="#30D158" />
          ) : (
            <Feather name="rotate-cw" size={18} color="#8E8E93" />
          )}
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor="#30D158"
            colors={['#30D158']}
          />
        }
      >
        {/* Reporting period */}
        <MotionEntrance delay={40}>
        <View style={styles.periodTabsContainer}>
          {periodLabels.map((tab) => (
            <AnimatedPeriodTab key={tab.id} styles={styles} label={tab.label} active={period === tab.id}
              reduceMotion={reduceMotion} onPress={() => handlePeriodChange(tab.id)} />
          ))}
        </View>
        </MotionEntrance>

        {period !== 'all' && <TouchableOpacity
          style={styles.yearPill}
          onPress={openPeriodDatePicker}
          activeOpacity={0.8}
          accessibilityLabel={period === 'week' ? 'Select week' : period === 'month' ? 'Select month' : `Select year, currently ${selectedYear}`}
        >
          <View>
            <Text style={styles.yearPillLabel}>{period === 'week' ? 'Select week' : period === 'month' ? 'Select month' : 'Select year'}</Text>
            {period === 'week' && <Text style={styles.weekRangeText}>{`${selectedWeekMonday.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${new Date(selectedWeekMonday.getTime() + 6 * 86400000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`}</Text>}
          </View>
          <View style={styles.yearPillValueRow}>
            <Text style={styles.yearPillValue}>{period === 'week'
              ? selectedWeekDate.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
              : period === 'month'
                ? new Date(selectedYear, selectedMonth, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
                : selectedYear}</Text>
            <Feather name="chevron-down" size={16} color="#8E8E93" style={{ marginLeft: 6 }} />
          </View>
        </TouchableOpacity>}
        {historyError && <Text style={styles.historyErrorText}>{historyError}</Text>}
        {loading && <Text style={styles.loadingHistoryText}>Loading activities…</Text>}

        {/* 2. Benchmark Workouts Card */}
        <TouchableOpacity
          style={styles.benchmarkCard}
          onPress={() => setShowBenchmarkModal(true)}
          activeOpacity={0.8}
          accessibilityLabel="Benchmark workouts"
        >
          <View style={styles.benchmarkLeft}>
            <View
              style={[
                styles.benchmarkIconWrapper,
                hasActivePlan && { backgroundColor: 'rgba(245, 158, 11, 0.15)' },
              ]}
            >
              <BenchmarkBadgeIcon size={24} color={hasActivePlan ? '#30D158' : '#30D158'} />
            </View>
            <View style={styles.benchmarkTextCol}>
              <Text style={styles.benchmarkTitle}>Benchmark workouts</Text>
              <Text style={styles.benchmarkSubtitle}>{selectedPeriodBenchmarkCount} saved</Text>
            </View>
          </View>
          <Feather name="chevron-right" size={20} color="#8E8E93" />
        </TouchableOpacity>



        <View style={styles.viewToggle}>
          {(['record', 'stats'] as const).map((view) => (
            <TouchableOpacity key={view} onPress={() => setStatsView(view)} style={[styles.viewToggleItem, statsView === view && styles.viewToggleActive]}>
              <Text style={[styles.viewToggleText, statsView === view && styles.viewToggleTextActive]}>{view === 'record' ? 'Record' : 'Stats'}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {statsView === 'stats' ? <>
        {/* Section Header: Trends & Detailed Visualizations */}
        <MotionEntrance delay={70}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>Performance Trends & Charts</Text>
          </View>
        </MotionEntrance>

        {/* Sub-Navigation Bar for Week / Month / Year navigation & drill up */}


        {/* Hero interactive distance and chart card; data changes in place. */}
        <MotionEntrance delay={160}>
        <View style={styles.heroCard}>
          <View style={styles.heroHeader}>
            <View>
              <Text style={styles.heroLabel}>{displayedLabel}</Text>
              <View style={styles.heroValueRow}>
                <Animated.Text style={[styles.heroValue, { opacity: chartValueHighlight }]}>
                  {displayedDistance}
                </Animated.Text>
                <Text style={styles.heroUnit}>km</Text>
              </View>
              {selectedPointKey && (
                <TouchableOpacity
                  style={styles.clearSelectionBtn}
                  onPress={() => {
                    setSelectedPointKey(null);
                    animateChartValue();
                  }}
                  activeOpacity={0.7}
                >
                  <Text style={styles.clearSelectionText}>✕ Reset to total</Text>
                </TouchableOpacity>
              )}
            </View>
            <View style={styles.streakBadge}>
              <Feather name="zap" size={14} color="#30D158" />
              <Text style={styles.streakText}>
                {stats.streakDays > 0 ? `${stats.streakDays} Day Streak` : `${stats.activeDaysCount} Days Active`}
              </Text>
            </View>
          </View>

          {activePoint && activePoint.value > 0 ? (
            <View style={styles.tooltipBox}>
              <View style={styles.tooltipLeft}>
                <Text style={styles.tooltipTitle}>{activePoint.fullLabel}</Text>
                <Text style={styles.tooltipSub}>
                  {activePoint.workoutCount} {activePoint.workoutCount === 1 ? 'workout' : 'workouts'}
                </Text>
              </View>
              <View style={styles.tooltipRight}>
                <Text style={styles.tooltipValue}>{activePoint.value.toFixed(2)} km</Text>
                <Text style={styles.tooltipPace}>
                  {formatPaceMinutes(activePoint.paceSecondsPerKm)}
                </Text>
              </View>
            </View>
          ) : (
            <View style={styles.tooltipBoxPlaceholder}>
              <Text style={styles.tooltipHint}>
                {stats.totalDistanceKm > 0
                  ? 'Tap any bar below to view details'
                  : 'No activities recorded in this period'}
              </Text>
            </View>
          )}

          <View style={styles.chartArea}>
            {!chartReady ? <View style={styles.barsRow} /> : null}
            {chartReady && <View style={styles.barsRow}>
              {stats.chartData.map((bar, index) => {
                const isSelected = activePoint?.key === bar.key;
                const ratio = stats.chartMax > 0 ? bar.value / stats.chartMax : 0;
                const barHeight = bar.value > 0
                  ? Math.max(10, Math.round(ratio * CHART_BAR_MAX_HEIGHT))
                  : 4;

                return (
                  <AnimatedStatsBar
                    key={index}
                    styles={styles}
                    pointKey={bar.key}
                    label={bar.label}
                    fullLabel={bar.fullLabel}
                    value={bar.value}
                    isCurrent={bar.isCurrent}
                    height={barHeight}
                    selected={isSelected}
                    reduceMotion={reduceMotion}
                    onPress={handleBarPress}
                  />
                );
              })}
            </View>}
          </View>
        </View>
        </MotionEntrance>

        {/* Dynamic Key Running Metrics Grid (2 x 3) */}
        <MotionEntrance delay={210}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>{activeMetrics.title}</Text>
            <Text style={styles.sectionSubBadge}>
              {activeMetrics.totalWorkouts > 0
                ? `${activeMetrics.totalWorkouts} in history`
                : '0 workouts'}
            </Text>
          </View>
        </MotionEntrance>

        <MotionEntrance delay={250}>
        <View style={styles.metricsGrid}>
          {/* 1. Runs */}
          <View style={styles.metricCard}>
            <View style={[styles.metricIconCircle, { backgroundColor: 'rgba(48, 209, 88, 0.15)' }]}>
              <Feather name="activity" size={20} color="#30D158" />
            </View>
            <Text style={styles.metricCardValue}>{activeMetrics.runs}</Text>
            <Text style={styles.metricCardLabel}>Runs</Text>
          </View>

          {/* 2. Distance */}
          <View style={styles.metricCard}>
            <View style={[styles.metricIconCircle, { backgroundColor: 'rgba(48, 209, 88, 0.15)' }]}>
              <Feather name="navigation" size={18} color="#30D158" />
            </View>
            <Text style={styles.metricCardValue}>{activeMetrics.distanceKm.toFixed(1)} km</Text>
            <Text style={styles.metricCardLabel}>Distance</Text>
          </View>

          {/* 3. Calories */}
          <View style={styles.metricCard}>
            <View style={[styles.metricIconCircle, { backgroundColor: 'rgba(255, 159, 10, 0.15)' }]}>
              <Ionicons name="flame" size={20} color="#FF9F0A" />
            </View>
            <Text style={styles.metricCardValue}>
              {activeMetrics.calories > 0 ? `${activeMetrics.calories.toLocaleString()} kcal` : '0 kcal'}
            </Text>
            <Text style={styles.metricCardLabel}>Calories</Text>
          </View>

          {/* 4. Average Pace */}
          <View style={styles.metricCard}>
            <View style={[styles.metricIconCircle, { backgroundColor: 'rgba(48, 209, 88, 0.15)' }]}>
              <Ionicons name="speedometer-outline" size={19} color="#30D158" />
            </View>
            <Text style={styles.metricCardValue}>
              {formatPaceMinutes(activeMetrics.avgPaceSeconds)}
            </Text>
            <Text style={styles.metricCardLabel}>Avg Pace</Text>
          </View>

          {/* 5. Active Time */}
          <View style={styles.metricCard}>
            <View style={[styles.metricIconCircle, { backgroundColor: 'rgba(10, 132, 255, 0.15)' }]}>
              <Feather name="clock" size={18} color="#0A84FF" />
            </View>
            <Text style={styles.metricCardValue}>
              {formatTimeHoursMins(activeMetrics.totalDurationSeconds)}
            </Text>
            <Text style={styles.metricCardLabel}>Active Time</Text>
          </View>

          {/* 6. Total Workouts */}
          <View style={styles.metricCard}>
            <View style={[styles.metricIconCircle, { backgroundColor: 'rgba(191, 90, 242, 0.15)' }]}>
              <Feather name="award" size={18} color="#BF5AF2" />
            </View>
            <Text style={styles.metricCardValue}>
              {activeMetrics.totalWorkouts}
            </Text>
            <Text style={styles.metricCardLabel}>Workouts</Text>
          </View>
        </View>
        </MotionEntrance>

        {/* Activity Distribution: Runs vs Walks */}
        {stats.totalWorkouts > 0 && (
          <MotionEntrance delay={300}>
          <View style={styles.cardContainer}>
            <View style={styles.splitHeader}>
              <Text style={styles.cardTitle}>Activity Breakdown</Text>
              <Text style={styles.splitSubtext}>
                {stats.runCount} Runs · {stats.walkCount} Walks
              </Text>
            </View>

            <View style={styles.splitBarTrack}>
              <Animated.View
                style={[
                  styles.splitBarFill,
                  {
                    flex: distributionAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0, Math.max(stats.runCount, 0.05)],
                    }),
                    backgroundColor: '#0A84FF',
                  },
                ]}
              />
              <Animated.View
                style={[
                  styles.splitBarFill,
                  {
                    flex: distributionAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0, Math.max(stats.walkCount, 0.05)],
                    }),
                    backgroundColor: '#30D158',
                  },
                ]}
              />
            </View>

            <View style={styles.splitLegendRow}>
              <View style={styles.splitLegendItem}>
                <View style={[styles.legendDot, { backgroundColor: '#0A84FF' }]} />
                <Text style={styles.legendText}>
                  Runs ({stats.totalWorkouts > 0 ? Math.round((stats.runCount / stats.totalWorkouts) * 100) : 0}%)
                </Text>
              </View>

              <View style={styles.splitLegendItem}>
                <View style={[styles.legendDot, { backgroundColor: '#30D158' }]} />
                <Text style={styles.legendText}>
                  Walks ({stats.totalWorkouts > 0 ? Math.round((stats.walkCount / stats.totalWorkouts) * 100) : 0}%)
                </Text>
              </View>
            </View>
          </View>
          </MotionEntrance>
        )}

        {/* Empty State */}
        {activities.length === 0 && !loading && (
          <View style={styles.emptyStateCard}>
            <View style={styles.emptyIconCircle}>
              <Feather name="bar-chart-2" size={32} color="#30D158" />
            </View>
            <Text style={styles.emptyStateTitle}>Start Your Running Journey</Text>
            <Text style={styles.emptyStateSubtext}>
              Once you start recording workouts or outdoor runs, detailed pace trends and weekly graphs will appear here. Personal records are available in the Record tab.
            </Text>
            <TouchableOpacity
              style={styles.emptyStateButton}
              onPress={() => router.replace('/(app)/dashboard')}
              activeOpacity={0.85}
            >
              <Feather name="play" size={16} color="#000000" />
              <Text style={styles.emptyStateButtonText}>Start a Run</Text>
            </TouchableOpacity>
          </View>
        )}
        </> : <>
          <View style={styles.recordTypeToggle}>
            {(['RUN', 'WALK'] as const).map((type) => (
              <TouchableOpacity key={type} onPress={() => setRecordType(type)} style={[styles.recordTypeItem, recordType === type && styles.recordTypeActive]}>
                <Text style={[styles.recordTypeText, recordType === type && styles.recordTypeTextActive]}>{type === 'RUN' ? 'Run' : 'Walk'}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {period !== 'all' && <>
            <Text style={styles.sectionTitle}>{`${period === 'week' ? 'Week' : period === 'month' ? 'Month' : 'Year'} ${recordType === 'RUN' ? 'Run' : 'Walk'} Personal Bests`}</Text>
            <Text style={styles.recordDateText}>{period === 'week'
              ? `${selectedWeekMonday.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} – ${new Date(selectedWeekMonday.getTime() + 6 * 86400000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
              : period === 'month'
                ? `${new Date(selectedYear, selectedMonth, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}`
                : String(selectedYear)}</Text>
            <StatsRecordList rows={periodRecords} loading={isCalculatingRecords} activityType={recordType} onPress={(id) => router.push({ pathname: '/(app)/activity/[id]', params: { id: String(id) } })} styles={styles} />
          </>}
          <Text style={[styles.sectionTitle, { marginTop: 20 }]}>{`All-Time ${recordType === 'RUN' ? 'Run' : 'Walk'} Personal Records`}</Text>
          <StatsRecordList rows={allTimeRecords} loading={isCalculatingRecords} activityType={recordType} onPress={(id) => router.push({ pathname: '/(app)/activity/[id]', params: { id: String(id) } })} styles={styles} />
          <Text style={styles.recordFootnote}>{recordType === 'RUN'
            ? 'Fastest distances use recorded GPS timestamps. Activities without enough continuous route data are omitted. Longest Time uses elapsed time.'
            : 'Longest Time uses elapsed time.'}</Text>
        </>}

        {/* Bottom padding for floating navigation */}
        <View style={{ height: 110 }} />
      </ScrollView>

      {/* Year Picker Modal */}
      <Modal
        visible={showYearModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowYearModal(false)}
      >
        <Pressable style={styles.modalOverlay} onPress={() => setShowYearModal(false)}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Select Year</Text>
              <TouchableOpacity
                onPress={() => setShowYearModal(false)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Feather name="x" size={20} color="#8E8E93" />
              </TouchableOpacity>
            </View>

            {availableYears.map((yr) => (
              <TouchableOpacity
                key={yr}
                style={[styles.modalItemRow, selectedYear === yr && styles.modalItemRowActive]}
                onPress={() => {
                  triggerTransition(() => {
                    setSelectedYear(yr);
                    setSelectedPointKey(null);
                  });
                  setShowYearModal(false);
                }}
                activeOpacity={0.7}
              >
                <Text style={[styles.modalItemText, selectedYear === yr && styles.modalItemTextActive]}>
                  {yr}
                </Text>
                {selectedYear === yr && <Feather name="check" size={18} color="#30D158" />}
              </TouchableOpacity>
            ))}
          </View>
        </Pressable>
      </Modal>

      {/* Benchmark Workouts Modal */}
      <Modal
        visible={showBenchmarkModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowBenchmarkModal(false)}
      >
        <Pressable style={styles.modalOverlay} onPress={() => setShowBenchmarkModal(false)}>
          <View style={styles.benchmarkSheet}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>Benchmark Workouts</Text>
                <Text style={styles.modalSubtitle}>
                  {hasActivePlan
                    ? 'Measure your progress against training plan baselines'
                    : 'Measure your progress against custom workout baselines'}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setShowBenchmarkModal(false)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Feather name="x" size={20} color="#8E8E93" />
              </TouchableOpacity>
            </View>

            {/* Benchmark items */}
            <ScrollView
              style={styles.benchmarkList}
              contentContainerStyle={{ flexGrow: 1 }}
              showsVerticalScrollIndicator={false}
            >
              {hasActivePlan ? (
                // PLANNED WORKOUT USER: Only show Training Plan Benchmarks (custom workouts option suppressed)
                selectedPeriodPlanBenchmarks.length > 0 ? (
                  <View style={{ marginBottom: 16 }}>
                    <View style={styles.benchmarkSectionHeader}>
                      <BenchmarkBadgeIcon size={14} color="#30D158" />
                      <Text style={styles.benchmarkSectionTitle}>
                        TRAINING PLAN BENCHMARKS ({selectedPeriodPlanBenchmarks.length})
                      </Text>
                    </View>
                    {selectedPeriodPlanBenchmarks.map((pb, idx) => {
                      const isStarting = startingPlanKey === pb.workoutKey;
                      const metaParts = [
                        pb.planWorkoutDay || pb.planWorkoutDate,
                        pb.planWorkoutDistance,
                        pb.planWorkoutPace ? `@ ${pb.planWorkoutPace}` : null,
                        pb.planWorkoutDuration,
                      ].filter(Boolean);
                      const isLast = idx === selectedPeriodPlanBenchmarks.length - 1;

                      return (
                        <View
                          key={pb.workoutKey}
                          style={[styles.benchmarkItem, isLast && { borderBottomWidth: 0 }]}
                        >
                          <View
                            style={[
                              styles.benchmarkItemIcon,
                              { backgroundColor: 'rgba(245, 158, 11, 0.15)' },
                            ]}
                          >
                            <BenchmarkBadgeIcon size={20} color="#30D158" />
                          </View>
                          <View style={{ flex: 1, marginLeft: 12, marginRight: 8 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <Text style={styles.benchmarkItemTitle} numberOfLines={1}>
                                {pb.planWorkoutTitle || pb.benchmarkTitle || 'Plan Benchmark'}
                              </Text>
                              <View style={styles.planBadge}>
                                <Text style={styles.planBadgeText}>PLAN</Text>
                              </View>
                            </View>
                            <Text style={styles.benchmarkItemDesc} numberOfLines={1}>
                              {metaParts.length > 0
                                ? metaParts.join(' · ')
                                : 'Scheduled Benchmark Run'}
                            </Text>
                          </View>
                          <TouchableOpacity
                            style={[styles.benchmarkStartBtn, { backgroundColor: '#F59E0B' }]}
                            onPress={() => handleStartPlanBenchmark(pb)}
                            disabled={isStarting}
                            activeOpacity={0.8}
                            accessibilityLabel={`Start ${pb.planWorkoutTitle || pb.benchmarkTitle}`}
                          >
                            {isStarting ? (
                              <RunningLoader size={16} fillColor="#000000" />
                            ) : (
                              <>
                                <Feather
                                  name="play"
                                  size={13}
                                  color="#000000"
                                  style={{ marginRight: 4 }}
                                />
                                <Text style={styles.benchmarkStartBtnText}>START</Text>
                              </>
                            )}
                          </TouchableOpacity>
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  <View style={styles.benchmarkEmptyState}>
                    <View style={[styles.benchmarkEmptyIcon, { backgroundColor: 'rgba(245, 158, 11, 0.12)' }]}>
                      <BenchmarkBadgeIcon size={32} color="#30D158" />
                    </View>
                    <Text style={styles.benchmarkEmptyTitle}>No Benchmark Workouts Yet</Text>
                    <Text style={styles.benchmarkEmptySubtitle}>
                      Choose a workout from your Training Plan to track your baseline performance.
                    </Text>
                  </View>
                )
              ) : (
                // UNPLAN USER: Only show Custom Workout Benchmarks (training plan option suppressed)
                selectedPeriodCustomBenchmarks.length > 0 ? (
                  <View style={{ marginBottom: 16 }}>
                    <View style={styles.benchmarkSectionHeader}>
                      <BenchmarkBadgeIcon size={14} color="#30D158" />
                      <Text style={[styles.benchmarkSectionTitle, { color: '#30D158' }]}>
                        CUSTOM WORKOUT BENCHMARKS ({selectedPeriodCustomBenchmarks.length})
                      </Text>
                    </View>
                    {selectedPeriodCustomBenchmarks.map((workout, idx) => {
                      const isStarting = startingWorkoutId === workout.id;
                      const metaParts = [
                        workout.workout_type,
                        workout.distance ? `${workout.distance} km` : null,
                        workout.duration ? `${workout.duration} min` : null,
                        workout.target_pace ? `@ ${workout.target_pace}` : null,
                      ].filter(Boolean);
                      const isLast = idx === selectedPeriodCustomBenchmarks.length - 1;

                      return (
                        <View
                          key={`custom-${workout.id}`}
                          style={[styles.benchmarkItem, isLast && { borderBottomWidth: 0 }]}
                        >
                          <View
                            style={[
                              styles.benchmarkItemIcon,
                              { backgroundColor: 'rgba(48, 209, 88, 0.15)' },
                            ]}
                          >
                            <BenchmarkBadgeIcon size={20} color="#30D158" />
                          </View>
                          <View style={{ flex: 1, marginLeft: 12, marginRight: 8 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <Text style={styles.benchmarkItemTitle} numberOfLines={1}>
                                {workout.title || 'Custom Benchmark'}
                              </Text>
                              <View style={styles.customBadge}>
                                <Text style={styles.customBadgeText}>CUSTOM</Text>
                              </View>
                            </View>
                            <Text style={styles.benchmarkItemDesc} numberOfLines={1}>
                              {metaParts.length > 0
                                ? metaParts.join(' · ')
                                : 'Custom Benchmark Run'}
                            </Text>
                          </View>
                          <TouchableOpacity
                            style={[styles.benchmarkStartBtn, { backgroundColor: '#30D158' }]}
                            onPress={() => handleStartBenchmarkWorkout(workout)}
                            disabled={isStarting}
                            activeOpacity={0.8}
                            accessibilityLabel={`Start ${workout.title}`}
                          >
                            {isStarting ? (
                              <RunningLoader size={16} fillColor="#000000" />
                            ) : (
                              <>
                                <Feather
                                  name="play"
                                  size={13}
                                  color="#000000"
                                  style={{ marginRight: 4 }}
                                />
                                <Text style={styles.benchmarkStartBtnText}>START</Text>
                              </>
                            )}
                          </TouchableOpacity>
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  <View style={styles.benchmarkEmptyState}>
                    <View style={styles.benchmarkEmptyIcon}>
                      <BenchmarkBadgeIcon size={32} color="#30D158" />
                    </View>
                    <Text style={styles.benchmarkEmptyTitle}>No Benchmark Workouts Yet</Text>
                    <Text style={styles.benchmarkEmptySubtitle}>
                      Create a custom workout and tap the benchmark icon to track your baseline performance.
                    </Text>
                  </View>
                )
              )}
            </ScrollView>

            {/* Quick action button: ONLY Training Plan for plan users, ONLY Custom Workouts for unplan users */}
            <View style={styles.benchmarkModalActionsRow}>
              {hasActivePlan ? (
                <TouchableOpacity
                  style={[
                    styles.benchmarkActionBtn,
                    {
                      flex: 1,
                      backgroundColor: '#30D158',
                    },
                  ]}
                  onPress={() => {
                    setShowBenchmarkModal(false);
                    router.push('/(app)/training-plan');
                  }}
                  activeOpacity={0.85}
                >
                  <Feather name="calendar" size={16} color="#000000" style={{ marginRight: 8 }} />
                  <Text style={styles.benchmarkActionBtnText}>Choose from Training Plan</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={[
                    styles.benchmarkActionBtn,
                    {
                      flex: 1,
                      backgroundColor: '#30D158',
                    },
                  ]}
                  onPress={() => {
                    setShowBenchmarkModal(false);
                    router.push('/(app)/custom-workout/cards');
                  }}
                  activeOpacity={0.85}
                >
                  <Feather name="list" size={16} color="#000000" style={{ marginRight: 8 }} />
                  <Text style={styles.benchmarkActionBtnText}>Choose from Custom Workouts</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        </Pressable>
      </Modal>
    </SafeAreaView>
    </View>
  );
}

const baseStyles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#0A0A0C',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1A1A1E',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  headerSubtitle: {
    color: '#8E8E93',
    fontSize: 13,
    marginTop: 2,
  },
  refreshBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#1C1C1E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 16,
  },
  periodTabsContainer: {
    flexDirection: 'row',
    backgroundColor: '#161618',
    borderRadius: 16,
    padding: 4,
    marginBottom: 16,
  },
  weekRangeText: {
    color: '#30D158',
    fontSize: 12,
    marginTop: 8,
  },
  historyErrorText: { color: '#FF6B6B', fontSize: 12, marginBottom: 8 },
  loadingHistoryText: { color: '#8E8E93', fontSize: 12, marginBottom: 8 },
  viewToggle: {
    flexDirection: 'row',
    backgroundColor: '#1C1C1E',
    borderRadius: 13,
    padding: 3,
    marginBottom: 16,
  },
  viewToggleItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: 10,
  },
  viewToggleActive: { backgroundColor: '#58B638' },
  viewToggleText: { color: '#A8A8AD', fontSize: 13, fontWeight: '600' },
  viewToggleTextActive: { color: '#071004', fontWeight: '700' },
  recordTypeToggle: {
    flexDirection: 'row',
    backgroundColor: '#27272B',
    borderRadius: 14,
    padding: 3,
    marginBottom: 18,
  },
  recordTypeItem: { flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 11 },
  recordTypeActive: { backgroundColor: '#626267' },
  recordTypeText: { color: '#A8A8AD', fontSize: 12, fontWeight: '600' },
  recordTypeTextActive: { color: '#FFFFFF' },
  recordDateText: { color: '#8E8E93', fontSize: 11, marginTop: 10, marginBottom: 12 },
  recordEmptyWrap: { minHeight: 95, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  recordEmptyText: { color: '#A8A8AD', fontSize: 13, textAlign: 'center' },
  recordFootnote: { color: '#8E8E93', fontSize: 11, lineHeight: 16, marginTop: 12 },
  recordRow: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#141416', borderRadius: 16,
    paddingVertical: 13, paddingHorizontal: 14, marginTop: 10, borderWidth: 1, borderColor: '#242428',
  },
  periodTab: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    zIndex: 1,
  },
  periodTabBackground: {
    ...StyleSheet.absoluteFill,
    borderRadius: 12,
  },
  periodTabText: {
    color: '#8E8E93',
    fontSize: 14,
    fontWeight: '600',
  },
  periodTabTextActive: {
    color: '#000000',
    fontWeight: '700',
  },
  navRangeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#141416',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#242428',
  },
  navArrowBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#1E1E22',
    alignItems: 'center',
    justifyContent: 'center',
  },
  navRangeCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  navRangeText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  navChipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  navTodayChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: 'rgba(48, 209, 88, 0.15)',
  },
  navTodayChipText: {
    color: '#30D158',
    fontSize: 11,
    fontWeight: '700',
  },
  drillNavChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: 'rgba(10, 132, 255, 0.15)',
  },
  drillNavChipText: {
    color: '#0A84FF',
    fontSize: 11,
    fontWeight: '700',
  },
  drillBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: 'rgba(48, 209, 88, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(48, 209, 88, 0.25)',
    marginBottom: 12,
  },
  drillBannerText: {
    color: '#30D158',
    fontSize: 12,
    fontWeight: '700',
  },
  clearSelectionBtn: {
    alignSelf: 'flex-start',
    marginTop: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  clearSelectionText: {
    color: '#8E8E93',
    fontSize: 10,
    fontWeight: '600',
  },
  heroCard: {
    backgroundColor: '#141416',
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: '#26262B',
    marginBottom: 20,
  },
  heroHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  heroLabel: {
    color: '#8E8E93',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  heroValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginTop: 4,
    gap: 6,
  },
  heroValue: {
    color: '#FFFFFF',
    fontSize: 36,
    fontWeight: '800',
    letterSpacing: -1,
  },
  heroUnit: {
    color: '#30D158',
    fontSize: 18,
    fontWeight: '700',
  },
  streakBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(48, 209, 88, 0.12)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(48, 209, 88, 0.3)',
  },
  streakText: {
    color: '#30D158',
    fontSize: 12,
    fontWeight: '700',
  },
  tooltipBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#1E1E22',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#2A2A30',
  },
  tooltipLeft: {
    flex: 1,
  },
  tooltipTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  tooltipSub: {
    color: '#8E8E93',
    fontSize: 11,
    marginTop: 1,
  },
  tooltipRight: {
    alignItems: 'flex-end',
  },
  tooltipValue: {
    color: '#30D158',
    fontSize: 14,
    fontWeight: '700',
  },
  tooltipPace: {
    color: '#8E8E93',
    fontSize: 11,
  },
  tooltipBoxPlaceholder: {
    paddingVertical: 8,
    marginBottom: 16,
    alignItems: 'center',
  },
  tooltipHint: {
    color: '#636366',
    fontSize: 12,
    fontStyle: 'italic',
  },
  chartArea: {
    height: 195,
    justifyContent: 'flex-end',
    paddingTop: 8,
  },
  barsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 185,
    position: 'relative',
  },
  barColumn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
    height: '100%',
  },
  barTrack: {
    width: '55%',
    maxWidth: 24,
    height: 160,
    backgroundColor: '#1E1E22',
    borderRadius: 6,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  barFill: {
    width: '100%',
    borderRadius: 6,
    overflow: 'hidden',
  },
  barLabel: {
    color: '#636366',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 8,
  },
  barLabelCurrent: {
    color: '#8E8E93',
    fontWeight: '700',
  },
  barLabelSelected: {
    color: '#30D158',
    fontWeight: '800',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    marginBottom: 12,
  },
  sectionTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  seeAllText: {
    color: '#30D158',
    fontSize: 13,
    fontWeight: '600',
  },
  sectionSubBadge: {
    color: '#30D158',
    fontSize: 13,
    fontWeight: '600',
  },
  metricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 16,
  },
  metricCard: {
    width: '47%',
    minWidth: 0,
    backgroundColor: '#141416',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#242428',
  },
  metricIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  metricCardValue: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  metricCardLabel: {
    color: '#8E8E93',
    fontSize: 12,
    fontWeight: '500',
    marginTop: 4,
  },
  cardContainer: {
    backgroundColor: '#141416',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#242428',
    marginBottom: 16,
  },
  splitHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  cardTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  splitSubtext: {
    color: '#8E8E93',
    fontSize: 12,
  },
  splitBarTrack: {
    height: 10,
    borderRadius: 5,
    backgroundColor: '#1E1E22',
    flexDirection: 'row',
    overflow: 'hidden',
    marginBottom: 12,
  },
  splitBarFill: {
    height: '100%',
  },
  splitLegendRow: {
    flexDirection: 'row',
    gap: 20,
  },
  splitLegendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendText: {
    color: '#8E8E93',
    fontSize: 12,
    fontWeight: '500',
  },
  bestsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 16,
  },
  bestItemCard: {
    width: '47%',
    minWidth: 0,
    backgroundColor: '#141416',
    borderRadius: 14,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: '#242428',
  },
  bestIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#1E1E22',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bestContent: {
    flex: 1,
  },
  bestTitle: {
    color: '#8E8E93',
    fontSize: 11,
    fontWeight: '600',
  },
  bestValue: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    marginTop: 2,
  },
  recentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#141416',
    borderRadius: 14,
    marginBottom: 10,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#242428',
  },
  recentBar: {
    width: 5,
    height: '100%',
  },
  recentContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  recentTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  recentDate: {
    color: '#8E8E93',
    fontSize: 12,
    marginTop: 2,
  },
  recentMetrics: {
    alignItems: 'flex-end',
  },
  recentDist: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  recentMeta: {
    color: '#8E8E93',
    fontSize: 11,
    marginTop: 2,
  },
  emptyStateCard: {
    backgroundColor: '#141416',
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#242428',
    marginTop: 10,
  },
  emptyIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(48, 209, 88, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  emptyStateTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 8,
  },
  emptyStateSubtext: {
    color: '#8E8E93',
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
    marginBottom: 20,
  },
  emptyStateButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#30D158',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 12,
  },
  emptyStateButtonText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '700',
  },

  /* New Mockup Elements Styles */
  yearPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#1C1E24',
    borderRadius: 25,
    paddingHorizontal: 20,
    paddingVertical: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#262930',
  },
  yearPillLabel: {
    fontSize: 15,
    color: '#FFFFFF',
    fontWeight: '500',
  },
  yearPillValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  yearPillValue: {
    fontSize: 16,
    color: '#30D158',
    fontWeight: '700',
  },

  benchmarkCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#1C1E24',
    borderRadius: 20,
    paddingHorizontal: 18,
    paddingVertical: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#262930',
  },
  benchmarkLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  benchmarkIconWrapper: {
    marginRight: 14,
  },
  benchmarkTextCol: {
    flex: 1,
  },
  benchmarkTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  benchmarkSubtitle: {
    fontSize: 13,
    color: '#8E8E93',
    marginTop: 2,
  },

  summaryListCard: {
    backgroundColor: '#1C1E24',
    borderRadius: 24,
    paddingHorizontal: 20,
    paddingVertical: 4,
    marginBottom: 18,
    borderWidth: 1,
    borderColor: '#262930',
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
  },
  summaryLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  summaryIcon: {
    width: 24,
    textAlign: 'center',
    marginRight: 12,
  },
  summaryLabel: {
    fontSize: 16,
    color: '#FFFFFF',
    fontWeight: '500',
  },
  summaryValue: {
    fontSize: 16,
    color: '#FFFFFF',
    fontWeight: '700',
  },
  summaryDivider: {
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
  },

  weekCompletionWrapper: {
    alignItems: 'center',
    marginBottom: 24,
  },
  weekCompletionCard: {
    backgroundColor: '#1C1E24',
    borderRadius: 24,
    paddingHorizontal: 32,
    paddingVertical: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#262930',
    minWidth: 260,
  },
  weekCompletionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
    textAlign: 'center',
  },
  weekCompletionCount: {
    fontSize: 15,
    fontWeight: '500',
    color: '#E5E7EB',
    marginTop: 8,
    textAlign: 'center',
  },
  weekCompletionDistance: {
    fontSize: 13,
    color: '#8E8E93',
    marginTop: 4,
    textAlign: 'center',
  },

  /* Modal Styles */
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalSheet: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#1C1E24',
    borderRadius: 24,
    padding: 20,
    borderWidth: 1,
    borderColor: '#2D313A',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.08)',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  modalSubtitle: {
    fontSize: 13,
    color: '#8E8E93',
    marginTop: 2,
  },
  modalItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  modalItemRowActive: {
    backgroundColor: 'rgba(48, 209, 88, 0.12)',
  },
  modalItemText: {
    fontSize: 16,
    fontWeight: '500',
    color: '#FFFFFF',
  },
  modalItemTextActive: {
    color: '#30D158',
    fontWeight: '700',
  },

  benchmarkSheet: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '80%',
    backgroundColor: '#1C1E24',
    borderRadius: 24,
    padding: 22,
    borderWidth: 1,
    borderColor: '#2D313A',
  },
  benchmarkList: {
    marginTop: 6,
    marginBottom: 20,
    maxHeight: 320,
  },
  benchmarkItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
  },
  benchmarkItemIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  benchmarkItemTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  benchmarkItemDesc: {
    fontSize: 12,
    color: '#8E8E93',
    marginTop: 2,
    lineHeight: 16,
  },
  benchmarkStartBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#30D158',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  benchmarkStartBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#000000',
    letterSpacing: 0.5,
  },
  benchmarkEmptyState: {
    alignItems: 'center',
    paddingVertical: 28,
    paddingHorizontal: 16,
  },
  benchmarkEmptyIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  benchmarkEmptyTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 6,
    textAlign: 'center',
  },
  benchmarkEmptySubtitle: {
    color: '#8E8E93',
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  benchmarkActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#30D158',
    borderRadius: 16,
    paddingVertical: 14,
  },
  benchmarkActionBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#000000',
    marginRight: 8,
  },
  benchmarkSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
    marginTop: 4,
    paddingHorizontal: 4,
  },
  benchmarkSectionTitle: {
    color: '#8E8E93',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  planBadge: {
    backgroundColor: 'rgba(245, 158, 11, 0.2)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  planBadgeText: {
    color: '#F59E0B',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  customBadge: {
    backgroundColor: 'rgba(48, 209, 88, 0.15)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  customBadgeText: {
    color: '#30D158',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  benchmarkModalActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
  },
});

const lightStyles = StyleSheet.create({
  safeArea: {
    backgroundColor: '#F8FAFC',
  },
  header: {
    borderBottomColor: '#E5E7EB',
  },
  headerTitle: {
    color: '#111111',
  },
  headerSubtitle: {
    color: '#111111',
  },
  viewToggle: {
    backgroundColor: '#D7D8DA',
  },
  viewToggleText: {
    color: '#55575B',
  },
  recordTypeToggle: {
    backgroundColor: '#E9EAEC',
  },
  recordTypeActive: {
    backgroundColor: '#DCFCE7',
  },
  recordTypeText: {
    color: '#55575B',
  },
  recordTypeTextActive: {
    color: '#166534',
  },
  recordRow: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E3E6',
  },
  refreshBtn: {
    backgroundColor: '#E9EAEC',
    shadowColor: '#000000',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  scrollContent: {
    paddingBottom: 112,
  },
  periodTabsContainer: {
    backgroundColor: '#D7D8DA',
    borderColor: '#D7D8DA',
    shadowColor: '#000000',
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  periodTabText: {
    color: '#55575B',
  },
  periodTabTextActive: {
    color: '#000000',
  },
  navRangeRow: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E3E6',
  },
  navArrowBtn: {
    backgroundColor: '#E9EAEC',
  },
  navRangeText: {
    color: '#111111',
  },
  navTodayChip: {
    backgroundColor: 'rgba(48, 209, 88, 0.14)',
  },
  navTodayChipText: {
    color: '#1F8E3B',
  },
  drillNavChip: {
    backgroundColor: 'rgba(10, 132, 255, 0.14)',
  },
  drillNavChipText: {
    color: '#0066CC',
  },
  drillBanner: {
    backgroundColor: 'rgba(48, 209, 88, 0.10)',
    borderColor: 'rgba(48, 160, 78, 0.25)',
  },
  drillBannerText: {
    color: '#1F8E3B',
  },
  clearSelectionBtn: {
    backgroundColor: 'rgba(0, 0, 0, 0.05)',
  },
  clearSelectionText: {
    color: '#55575B',
  },
  barLabelSelected: {
    color: '#1F8E3B',
  },
  heroCard: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E3E6',
    shadowColor: '#000000',
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  heroLabel: {
    color: '#202124',
  },
  heroValue: {
    color: '#050505',
  },
  streakBadge: {
    backgroundColor: 'rgba(48, 209, 88, 0.10)',
    borderColor: 'rgba(48, 160, 78, 0.20)',
  },
  tooltipBox: {
    backgroundColor: '#E8EAED',
    borderColor: '#D8DADD',
  },
  tooltipTitle: {
    color: '#111111',
  },
  tooltipSub: {
    color: '#6B7280',
  },
  tooltipPace: {
    color: '#6B7280',
  },
  tooltipHint: {
    color: '#202124',
  },
  barTrack: {
    backgroundColor: '#D9DADD',
    
  },
  barLabel: {
    color: '#171717',
  },
  barLabelCurrent: {
    color: '#171717',
  },
  sectionTitle: {
    color: '#171717',
  },
  sectionSubBadge: {
    color: '#202124',
  },
  metricCard: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E3E6',
    shadowColor: '#000000',
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  metricCardValue: {
    color: '#111111',
  },
  metricCardLabel: {
    color: '#6B7280',
  },
  cardContainer: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E3E6',
  },
  cardTitle: {
    color: '#111111',
  },
  splitSubtext: {
    color: '#6B7280',
  },
  splitBarTrack: {
    backgroundColor: '#E5E7EB',
  },
  legendText: {
    color: '#6B7280',
  },
  bestItemCard: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E3E6',
  },
  bestIconBadge: {
    backgroundColor: '#F1F5F9',
  },
  bestTitle: {
    color: '#6B7280',
  },
  bestValue: {
    color: '#111111',
  },
  recentCard: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E3E6',
  },
  recentTitle: {
    color: '#111111',
  },
  recentDate: {
    color: '#6B7280',
  },
  recentDist: {
    color: '#111111',
  },
  recentMeta: {
    color: '#6B7280',
  },
  emptyStateCard: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E3E6',
  },
  emptyStateTitle: {
    color: '#111111',
  },
  emptyStateSubtext: {
    color: '#6B7280',
  },
  yearPill: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E3E6',
    shadowColor: '#000000',
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  yearPillLabel: {
    color: '#111111',
  },
  yearPillValue: {
    color: '#30D158',
  },
  benchmarkCard: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E3E6',
    shadowColor: '#000000',
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 3,
  },
  benchmarkTitle: {
    color: '#111111',
  },
  benchmarkSubtitle: {
    color: '#6B7280',
  },
  summaryListCard: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E3E6',
  },
  summaryLabel: {
    color: '#111111',
  },
  summaryValue: {
    color: '#111111',
  },
  summaryDivider: {
    backgroundColor: '#E5E7EB',
  },
  weekCompletionCard: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E3E6',
  },
  weekCompletionTitle: {
    color: '#111111',
  },
  weekCompletionCount: {
    color: '#334155',
  },
  weekCompletionDistance: {
    color: '#6B7280',
  },
  modalOverlay: {
    backgroundColor: 'rgba(15, 23, 42, 0.32)',
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E3E6',
  },
  benchmarkSheet: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E3E6',
  },
  modalHeader: {
    borderBottomColor: '#E5E7EB',
  },
  modalTitle: {
    color: '#111111',
  },
  modalSubtitle: {
    color: '#6B7280',
  },
  modalItemText: {
    color: '#111111',
  },
  benchmarkItem: {
    borderBottomColor: '#E5E7EB',
  },
  benchmarkItemTitle: {
    color: '#111111',
  },
  benchmarkItemDesc: {
    color: '#6B7280',
  },
  benchmarkEmptyIcon: {
    backgroundColor: '#F1F5F9',
  },
  benchmarkEmptyTitle: {
    color: '#111111',
  },
  benchmarkEmptySubtitle: {
    color: '#6B7280',
  },
});

function getThemeStyles(isDark: boolean) {
  if (isDark) return baseStyles;

  const themedStyles = { ...baseStyles } as Record<string, unknown>;
  Object.keys(lightStyles).forEach((key) => {
    themedStyles[key] = [
      baseStyles[key as keyof typeof baseStyles],
      lightStyles[key as keyof typeof lightStyles],
    ];
  });

  return themedStyles as typeof baseStyles;
}
