import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, FlatList, ScrollView, StatusBar, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RunningLoader } from '../../../components/common/RunningLoader';
import { useQuestionnaire } from '../../../contexts/QuestionnaireContext';
import { useTheme } from '../../../contexts/ThemeContext';
import { useAuth } from '../../../service/auth';
import { workoutPlanService, type CurrentWorkout, type UserWorkoutResponse } from '../../../service/workoutPlan';
import {
    PlanBenchmarkStore,
    type PlanBenchmarkAssignment,
} from '../../../src/services/planBenchmarkStore';
import RunningPlanHeader from './components/RunningPlanHeader';
import Timeline from './components/Timeline';
import TrainingCalendarCard from './components/TrainingCalendarCard';
import { RunningPlanData, RunningPlanWeek, WorkoutDetail } from './components/types';
import WorkoutModal from './components/WorkoutModal';
import { formatDistanceMeters } from '../../../src/utils/distance';
import { formatPaceForUnit, type DistanceUnitType } from '../../../src/utils/workoutCalculations';
import { getDistanceUnitCode } from '../../../utils/distanceUnit';

const iconForWorkout = (workout: CurrentWorkout): WorkoutDetail['iconName'] => {
  const label = `${workout.workout_type} ${workout.title}`.toLowerCase();
  if (label.includes('rest')) return 'moon-outline';
  if (label.includes('interval')) return 'flash-outline';
  if (label.includes('tempo')) return 'speedometer-outline';
  if (label.includes('recovery')) return 'heart-outline';
  return 'walk-outline';
};
const formatDuration = (seconds: number | null) => seconds == null ? '' : `${Math.round(seconds / 60)} min`;
const formatDistance = (metres: number | null) => metres == null ? '' : formatDistanceMeters(metres);
const formatSegment = (segment: CurrentWorkout['segments'][number], distanceUnit: DistanceUnitType) => [
  segment.segment_type,
  segment.repeats > 1 ? `${segment.repeats}×` : '',
  segment.rep_distance != null ? formatDistanceMeters(segment.rep_distance) : '',
  segment.duration != null ? formatDuration(segment.duration) : '',
  formatPaceForUnit(segment.target_pace, segment.pace_unit, distanceUnit),
  segment.rest_duration != null ? `rest ${formatDuration(segment.rest_duration)}` : '',
  segment.notes,
].filter(Boolean).join(' · ');

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const formatDateKey = (date: Date) => {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const addDays = (dateKey: string, days: number) => {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return formatDateKey(date);
};

const mondayFor = (dateKey: string) => {
  const date = new Date(`${dateKey}T00:00:00Z`);
  const mondayOffset = (date.getUTCDay() + 6) % 7;
  return addDays(dateKey, -mondayOffset);
};

const createRestWorkout = (weekNumber: number, displayOrder: number, workoutDate: string): CurrentWorkout => ({
  week_number: weekNumber,
  display_order: displayOrder,
  workout_date: workoutDate,
  weekday: WEEKDAYS[displayOrder - 1],
  workout_type: 'Rest',
  title: 'Rest Day',
  duration: null,
  distance: null,
  target_pace: null,
  pace_unit: '',
  zone: '',
  warmup: null,
  cooldown: null,
  notes: 'Recovery',
  priority: 0,
  segments: [],
});

const completeWeek = (week: { week_number: number; workouts: CurrentWorkout[] }, planStartDate: string) => {
  const existingDates = week.workouts.map((workout) => workout.workout_date).filter(Boolean).sort();
  const weekStart = existingDates.length ? mondayFor(existingDates[0]) : addDays(mondayFor(planStartDate), (week.week_number - 1) * 7);
  const workoutsByDate = new Map(week.workouts.map((workout) => [workout.workout_date, workout]));

  return Array.from({ length: 7 }, (_, index) => {
    const workoutDate = addDays(weekStart, index);
    return workoutsByDate.get(workoutDate) ?? createRestWorkout(week.week_number, index + 1, workoutDate);
  });
};

const toWorkoutDetail = (
  workout: CurrentWorkout,
  benchmarkAssignments: Record<string, PlanBenchmarkAssignment> = {},
  dbPlanWorkouts: UserWorkoutResponse[] = [],
  distanceUnit: DistanceUnitType = 'km'
): WorkoutDetail => {
  const isRest = `${workout.workout_type} ${workout.title}`.toLowerCase().includes('rest');
  const date = workout.workout_date ? new Date(`${workout.workout_date}T00:00:00`) : null;
  const title = workout.title || workout.workout_type || 'Workout';
  const workoutId = `${workout.week_number}-${workout.display_order}-${workout.workout_date}`;
  const weekOrderKey = `${workout.week_number}-${workout.display_order}`;
  const normTitle = (s?: string | null) => (s || '').trim().toLowerCase();
  const normDate = (s?: string | null) => (s || '').trim().slice(0, 10);

  // Match against plan workouts in database table where is_custom === false
  const dbMatch = !isRest
    ? dbPlanWorkouts.find((w) => {
        if (w.workout_date && workout.workout_date && normDate(w.workout_date) === normDate(workout.workout_date)) return true;
        if (w.week_number === workout.week_number && w.display_order === workout.display_order) return true;
        if (w.week_number === workout.week_number && w.weekday && workout.weekday && w.weekday.toLowerCase() === workout.weekday.toLowerCase()) return true;
        if (w.week_number === workout.week_number && normTitle(w.title) === normTitle(title)) return true;
        return false;
      })
    : undefined;

  const assignment = isRest
    ? undefined
    : (workout.workout_date && benchmarkAssignments[normDate(workout.workout_date)]) ||
      (workout.workout_date && benchmarkAssignments[workout.workout_date]) ||
      benchmarkAssignments[workoutId] ||
      benchmarkAssignments[weekOrderKey] ||
      (dbMatch?.id ? benchmarkAssignments[String(dbMatch.id)] : undefined) ||
      undefined;

  const isBenchmark = assignment !== undefined
    ? Boolean(assignment.isBenchmark)
    : dbMatch !== undefined
    ? Boolean(dbMatch.is_benchmark)
    : Boolean(workout.is_benchmark);
  const workoutDbId = dbMatch?.id || (workout as any).id || (workout as any).workout_id || assignment?.workoutDbId;
  const warmupMeters = workout.warmup ?? dbMatch?.warmup ?? null;
  const cooldownMeters = workout.cooldown ?? dbMatch?.cooldown ?? null;
  const warmupCooldownPace = [
    workout.warmup_cooldown_pace,
    dbMatch?.warmup_cooldown_pace,
  ].find((pace) => typeof pace === 'string' && pace.trim().length > 0) || null;
  const warmupCooldownPaceUnit = dbMatch?.pace_unit || workout.pace_unit;
  const normalizedSegments = workout.segments.map((segment) => {
    const dbSegment = dbMatch?.segments?.find((candidate) =>
      candidate.segment_order === segment.segment_order
      && candidate.segment_type.toLowerCase() === segment.segment_type.toLowerCase()
    ) || dbMatch?.segments?.find((candidate) =>
      candidate.segment_type.toLowerCase() === segment.segment_type.toLowerCase()
    );
    return {
      ...segment,
      rep_distance: segment.rep_distance ?? dbSegment?.rep_distance ?? dbSegment?.distance ?? null,
      target_pace: segment.target_pace || segment.pace || dbSegment?.target_pace || dbSegment?.pace || null,
      pace_unit: segment.pace_unit || dbSegment?.pace_unit || dbMatch?.pace_unit || workout.pace_unit,
    };
  });
  const applyWarmupCooldownValues = (type: 'warmup' | 'cooldown', distanceMeters: number | null) => {
    const index = normalizedSegments.findIndex((segment) => segment.segment_type.toLowerCase().includes(type));
    if (index >= 0) {
      const segment = normalizedSegments[index];
      normalizedSegments[index] = {
        ...segment,
        rep_distance: segment.rep_distance ?? distanceMeters,
        target_pace: segment.target_pace || warmupCooldownPace,
        pace_unit: segment.pace_unit || warmupCooldownPaceUnit,
      };
      return;
    }
    if (distanceMeters == null && !warmupCooldownPace) return;
    const newSegment: CurrentWorkout['segments'][number] = {
      segment_order: type === 'warmup' ? 0 : normalizedSegments.length + 1,
      segment_type: type === 'warmup' ? 'Warmup' : 'Cooldown',
      repeats: 1,
      rep_distance: distanceMeters,
      duration: null,
      target_pace: warmupCooldownPace,
      pace_unit: warmupCooldownPaceUnit,
      rest_duration: null,
      notes: '',
    };
    if (type === 'warmup') normalizedSegments.unshift(newSegment);
    else normalizedSegments.push(newSegment);
  };
  applyWarmupCooldownValues('warmup', warmupMeters);
  applyWarmupCooldownValues('cooldown', cooldownMeters);
  const warmUpPace = formatPaceForUnit(warmupCooldownPace, warmupCooldownPaceUnit, distanceUnit);
  const coolDownPace = formatPaceForUnit(warmupCooldownPace, warmupCooldownPaceUnit, distanceUnit);

  return {
    id: workoutId,
    workoutDbId,
    rawDate: workout.workout_date,
    weekNumber: workout.week_number,
    displayOrder: workout.display_order,
    day: workout.weekday ? `${workout.weekday.slice(0, 1)}${workout.weekday.slice(1).toLowerCase()}` : '',
    date: date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '',
    title,
    workoutType: isRest ? 'Recovery' : workout.workout_type,
    iconName: iconForWorkout(workout),
    accentColor: isRest ? '#8A8F94' : isBenchmark ? '#F59E0B' : '#63C72B',
    isRest,
    isBenchmark,
    benchmarkTitle: assignment?.benchmarkTitle || (isBenchmark ? title : undefined),
    benchmarkType: assignment?.benchmarkType || (isBenchmark ? 'plan' : undefined),
    customWorkoutId: assignment?.customWorkoutId,
    description: workout.notes,
    instructions: '',
    warmUp: [formatDistance(warmupMeters), warmUpPace ? `@ ${warmUpPace}` : ''].filter(Boolean).join(' · '),
    steps: normalizedSegments.map((segment) => formatSegment(segment, distanceUnit)).filter(Boolean),
    coolDown: [formatDistance(cooldownMeters), coolDownPace ? `@ ${coolDownPace}` : ''].filter(Boolean).join(' · '),
    estimatedDuration: formatDuration(workout.duration),
    estimatedCalories: '',
    targetPace: workout.target_pace ? `${workout.target_pace} ${workout.pace_unit}`.trim() : '',
    heartRateZone: workout.zone,
    distance: formatDistance(workout.distance),
    notes: workout.notes,
    segments: normalizedSegments.map((segment) => ({
      order: segment.segment_order,
      type: segment.segment_type,
      repeats: segment.repeats,
      distance: segment.rep_distance != null ? formatDistanceMeters(segment.rep_distance) : '',
      duration: formatDuration(segment.duration),
      pace: segment.target_pace ? `${segment.target_pace} ${segment.pace_unit}`.trim() : '',
      rest: segment.rest_duration != null ? formatDuration(segment.rest_duration) : '',
      notes: segment.notes,
    })),
  };
};

export default function CalendarScreen() {
  const { colors, isDark } = useTheme();
  const reduceMotion = useReducedMotion();
  const { user } = useAuth();
  const distanceUnit: DistanceUnitType = getDistanceUnitCode(user?.profile?.distance_unit) === 'mile' ? 'mi' : 'km';
  const { workoutPlan, workoutPlanError, isWorkoutPlanLoading, fetchWorkoutPlan } = useQuestionnaire();
  const [selectedWeekIndex, setSelectedWeekIndex] = useState(0);
  const [selectedWorkout, setSelectedWorkout] = useState<WorkoutDetail | null>(null);
  const [benchmarkAssignments, setBenchmarkAssignments] = useState<Record<string, PlanBenchmarkAssignment>>({});
  const [dbPlanWorkouts, setDbPlanWorkouts] = useState<UserWorkoutResponse[]>([]);
  const pagerRef = useRef<FlatList<RunningPlanWeek>>(null);
  const previousWeekIndex = useRef(selectedWeekIndex);
  const [weekHeaderOpacity] = useState(() => new Animated.Value(1));
  const [weekHeaderTranslateY] = useState(() => new Animated.Value(0));
  const { width: windowWidth } = useWindowDimensions();
  const pageWidth = Math.max(0, windowWidth - 36);
  const userName = user?.username?.trim() || user?.email?.split('@')[0]?.trim() || 'Runner';
  useEffect(() => {
    if (previousWeekIndex.current === selectedWeekIndex) return;
    previousWeekIndex.current = selectedWeekIndex;
    if (reduceMotion) {
      weekHeaderOpacity.setValue(1);
      weekHeaderTranslateY.setValue(0);
      return;
    }
    weekHeaderOpacity.setValue(0);
    weekHeaderTranslateY.setValue(5);
    Animated.parallel([
      Animated.timing(weekHeaderOpacity, {
        toValue: 1,
        duration: 170,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(weekHeaderTranslateY, {
        toValue: 0,
        duration: 170,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [reduceMotion, selectedWeekIndex, weekHeaderOpacity, weekHeaderTranslateY]);
  useEffect(() => {
    // Refresh the current-plan endpoint so recently added serializer fields
    // aren't hidden by cached plan data.
    fetchWorkoutPlan(true);
    PlanBenchmarkStore.getAssignments().then(setBenchmarkAssignments);
    const unsub = PlanBenchmarkStore.subscribe(setBenchmarkAssignments);

    // Sync plan benchmarks directly from database workouts table (where is_custom === false and is_benchmark === true)
    workoutPlanService
      .getPlanWorkouts()
      .then((planWorkouts) => {
        setDbPlanWorkouts(planWorkouts);
        const serverBenchMap: Record<string, PlanBenchmarkAssignment> = {};

        planWorkouts.forEach((w) => {
          if (w.is_benchmark) {
            const dateKey = w.workout_date ? w.workout_date.slice(0, 10) : '';
            const orderKey = `${w.week_number}-${w.display_order}-${w.workout_date || ''}`;
            const weekOrderKey = `${w.week_number}-${w.display_order}`;
            const assignment: PlanBenchmarkAssignment = {
              workoutKey: dateKey || orderKey,
              isBenchmark: true,
              benchmarkType: 'plan',
              benchmarkTitle: w.title || 'Plan Benchmark',
              workoutDbId: w.id,
              planWorkoutTitle: w.title,
              planWorkoutDate: w.workout_date || undefined,
              planWorkoutDay: w.weekday || undefined,
              planWorkoutType: w.workout_type,
              planWorkoutSegments: w.segments,
              notes: w.notes,
            };
            if (dateKey) serverBenchMap[dateKey] = assignment;
            serverBenchMap[orderKey] = assignment;
            serverBenchMap[weekOrderKey] = assignment;
            serverBenchMap[String(w.id)] = assignment;
          }
        });

        if (Object.keys(serverBenchMap).length > 0) {
          setBenchmarkAssignments((prev) => ({
            ...serverBenchMap,
            ...prev,
          }));
        }
      })
      .catch(() => {});

    return () => unsub();
  }, [fetchWorkoutPlan]);
  useEffect(() => {
    if (!workoutPlan) return;
    const today = new Date().toISOString().slice(0, 10);
    const currentWeek = workoutPlan.weeks.findIndex((week) => {
      const dates = completeWeek(week, workoutPlan.start_date).map((workout) => workout.workout_date);
      return dates[0] <= today && today <= dates[dates.length - 1];
    });
    const nextIndex = currentWeek >= 0 ? currentWeek : 0;
    const updateTimer = setTimeout(() => setSelectedWeekIndex(nextIndex), 0);
    return () => clearTimeout(updateTimer);
  }, [workoutPlan]);

  const plan = useMemo<RunningPlanData | null>(() => {
    if (!workoutPlan) return null;
    return { name: workoutPlan.training_plan || workoutPlan.template_name, focus: '', totalWeeks: workoutPlan.weeks.length, weeks: workoutPlan.weeks.map((week) => {
      const completedWorkouts = completeWeek(week, workoutPlan.start_date);
      const dates = completedWorkouts.map((workout) => workout.workout_date);
      const range = `${new Date(`${dates[0]}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${new Date(`${dates[dates.length - 1]}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
      return { id: String(week.week_number), label: `Week ${week.week_number} of ${workoutPlan.weeks.length}`, dateRange: range, statusText: '', workouts: completedWorkouts.map((w) => toWorkoutDetail(w, benchmarkAssignments, dbPlanWorkouts, distanceUnit)) };
    }) };
  }, [workoutPlan, benchmarkAssignments, dbPlanWorkouts, distanceUnit]);
  const selectedWeek = plan?.weeks[selectedWeekIndex];
  const changeWeek = (direction: -1 | 1) => {
    const nextIndex = Math.max(0, Math.min((plan?.weeks.length ?? 1) - 1, selectedWeekIndex + direction));
    if (nextIndex === selectedWeekIndex) return;
    setSelectedWeekIndex(nextIndex);
    pagerRef.current?.scrollToIndex({ index: nextIndex, animated: true });
  };
  const renderWeekPage = ({ item }: { item: RunningPlanWeek }) => (
    <View style={[styles.weekPage, { width: pageWidth }]}>
      <View style={styles.timelineWrapper}>
        <Timeline workouts={item.workouts} onSelectWorkout={setSelectedWorkout} />
      </View>
    </View>
  );
  const handlePagerSettled = (event: any) => {
    if (!pageWidth || !plan?.weeks.length) return;
    const nextIndex = Math.round(event.nativeEvent.contentOffset.x / pageWidth);
    const boundedIndex = Math.max(0, Math.min(plan.weeks.length - 1, nextIndex));
    if (boundedIndex !== selectedWeekIndex) setSelectedWeekIndex(boundedIndex);
  };

  if (isWorkoutPlanLoading && !plan) {
    return (
      <SafeAreaView edges={['top', 'left', 'right']} style={[styles.container, { backgroundColor: colors.background }]}>
        <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} backgroundColor={colors.background} />
        <View style={styles.center}>
          <RunningLoader size={64} label="Loading your training plan..." />
        </View>
      </SafeAreaView>
    );
  }
  if (!plan) return <SafeAreaView edges={['top', 'left', 'right']} style={[styles.container, { backgroundColor: colors.background }]}><StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} backgroundColor={colors.background} /><View style={styles.center}><Text style={[styles.error, { color: colors.text }]}>{workoutPlanError || 'No training plan is available.'}</Text><TouchableOpacity onPress={() => fetchWorkoutPlan(true)} style={[styles.retry, { backgroundColor: colors.primary }]}><Text style={[styles.retryText, { color: colors.primaryText }]}>Retry</Text></TouchableOpacity></View></SafeAreaView>;

  return <SafeAreaView edges={['top', 'left', 'right']} style={[styles.container, { backgroundColor: colors.background }]}><StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} backgroundColor={colors.background} /><ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
    <RunningPlanHeader planName={plan.name} focusLabel={plan.focus} userName={userName} />
    <Animated.View style={{ opacity: weekHeaderOpacity, transform: [{ translateY: weekHeaderTranslateY }] }}>
      <TrainingCalendarCard weekLabel={selectedWeek?.label ?? ''} rangeLabel={selectedWeek?.dateRange ?? ''} statusText={selectedWeek?.statusText ?? ''} totalWeeks={plan.totalWeeks} currentWeekIndex={selectedWeekIndex + 1} onPrevious={() => changeWeek(-1)} onNext={() => changeWeek(1)} previousDisabled={selectedWeekIndex <= 0} nextDisabled={selectedWeekIndex >= plan.weeks.length - 1} />
    </Animated.View>
    <FlatList
      ref={pagerRef}
      data={plan.weeks}
      keyExtractor={(week) => week.id}
      renderItem={renderWeekPage}
      horizontal
      pagingEnabled
      showsHorizontalScrollIndicator={false}
      initialNumToRender={1}
      maxToRenderPerBatch={1}
      windowSize={3}
      removeClippedSubviews
      updateCellsBatchingPeriod={50}
      initialScrollIndex={selectedWeekIndex}
      onMomentumScrollEnd={handlePagerSettled}
      getItemLayout={(_, index) => ({ length: pageWidth, offset: pageWidth * index, index })}
      onScrollToIndexFailed={({ index }) => setTimeout(() => pagerRef.current?.scrollToIndex({ index, animated: true }), 50)}
      style={styles.pager}
    />
  </ScrollView><WorkoutModal
    visible={selectedWorkout !== null}
    workout={selectedWorkout}
    onClose={() => setSelectedWorkout(null)}
    onUpdateBenchmark={(workoutId, isBenchmark, assignment, workoutDbId) => {
      const effectiveDbId = workoutDbId || assignment?.workoutDbId || selectedWorkout?.workoutDbId;
      const rawDate = selectedWorkout?.rawDate;
      const weekNumber = selectedWorkout?.weekNumber;
      const displayOrder = selectedWorkout?.displayOrder;
      const weekOrderKey = weekNumber != null && displayOrder != null ? `${weekNumber}-${displayOrder}` : null;

      if (isBenchmark && assignment) {
        setBenchmarkAssignments((prev) => ({
          ...prev,
          [workoutId]: assignment,
          ...(assignment.planWorkoutDate ? { [assignment.planWorkoutDate]: assignment } : {}),
          ...(rawDate ? { [rawDate]: assignment } : {}),
          ...(rawDate ? { [rawDate.slice(0, 10)]: assignment } : {}),
          ...(effectiveDbId ? { [String(effectiveDbId)]: assignment } : {}),
          ...(weekOrderKey ? { [weekOrderKey]: assignment } : {}),
        }));
      } else {
        setBenchmarkAssignments((prev) => {
          const copy = { ...prev };
          delete copy[workoutId];
          if (rawDate) {
            delete copy[rawDate];
            delete copy[rawDate.slice(0, 10)];
          }
          if (effectiveDbId) delete copy[String(effectiveDbId)];
          if (weekOrderKey) delete copy[weekOrderKey];
          Object.keys(copy).forEach((k) => {
            if (effectiveDbId && copy[k]?.workoutDbId === effectiveDbId) {
              delete copy[k];
            }
          });
          return copy;
        });
      }
      if (selectedWorkout) {
        setSelectedWorkout({
          ...selectedWorkout,
          isBenchmark,
          benchmarkTitle: isBenchmark ? assignment?.benchmarkTitle || selectedWorkout.title : undefined,
          benchmarkType: isBenchmark ? assignment?.benchmarkType || 'plan' : undefined,
          workoutDbId: effectiveDbId || selectedWorkout.workoutDbId,
        });
      }
      setDbPlanWorkouts((prev) =>
        prev.map((w) => {
          const isTarget =
            (effectiveDbId && w.id === effectiveDbId) ||
            (rawDate && w.workout_date && w.workout_date.slice(0, 10) === rawDate.slice(0, 10)) ||
            (weekNumber != null &&
              displayOrder != null &&
              w.week_number === weekNumber &&
              w.display_order === displayOrder);
          return isTarget ? { ...w, is_benchmark: isBenchmark } : w;
        })
      );
    }}
  /></SafeAreaView>;
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: 18, paddingTop: 18, paddingBottom: 118 },
  pager: { marginHorizontal: -18 },
  weekPage: { paddingHorizontal: 18 },
  timelineWrapper: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  message: { marginTop: 12 },
  error: { fontSize: 16, marginBottom: 12, textAlign: 'center' },
  retry: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: 8 },
  retryText: { fontWeight: '700' },
});
