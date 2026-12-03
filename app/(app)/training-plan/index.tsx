import { Alert } from '@/components/ThemedAlert';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PanResponder, ScrollView, StatusBar, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RunningLoader } from '../../../components/common/RunningLoader';
import EndActivePlanModal from '../../../components/EndActivePlanModal';
import { useQuestionnaire } from '../../../contexts/QuestionnaireContext';
import { useTheme } from '../../../contexts/ThemeContext';
import { useAuth } from '../../../service/auth';
import { workoutPlanService, type CurrentWorkout, type UserWorkoutResponse } from '../../../service/workoutPlan';
import {
  PlanBenchmarkStore,
  type PlanBenchmarkAssignment,
} from '../../../src/services/planBenchmarkStore';
import { formatDistanceFromMeters } from '../../../src/utils/activityUnitFormatters';
import { formatDistanceMeters } from '../../../src/utils/distance';
import { resolvePlanWeekSelection } from '../../../src/utils/trainingPlanSelection';
import { formatPaceForUnit, type DistanceUnitType } from '../../../src/utils/workoutCalculations';
import { getDistanceUnitCode } from '../../../utils/distanceUnit';
import Timeline from '../calendar/components/Timeline';
import TrainingCalendarCard from '../calendar/components/TrainingCalendarCard';
import type { RunningPlanData, WorkoutDetail } from '../calendar/components/types';

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const formatDateKey = (date: Date) => {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const normalizeDateKey = (value: string) => value.slice(0, 10);

const localDateKey = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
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
  notes: 'Active recovery',
  priority: 0,
  segments: [],
});

const completeWeek = (week: { week_number: number; workouts: CurrentWorkout[] }, planStartDate: string) => {
  const existingDates = week.workouts.map((workout) => normalizeDateKey(workout.workout_date)).filter(Boolean).sort();
  const weekStart = existingDates.length
    ? mondayFor(existingDates[0])
    : addDays(mondayFor(normalizeDateKey(planStartDate)), (week.week_number - 1) * 7);
  const workoutsByDate = new Map(week.workouts.map((workout) => [
    normalizeDateKey(workout.workout_date),
    { ...workout, workout_date: normalizeDateKey(workout.workout_date) },
  ]));

  return Array.from({ length: 7 }, (_, index) => {
    const workoutDate = addDays(weekStart, index);
    return workoutsByDate.get(workoutDate) ?? createRestWorkout(week.week_number, index + 1, workoutDate);
  });
};

const iconForWorkout = (workout: CurrentWorkout): WorkoutDetail['iconName'] => {
  const label = `${workout.workout_type} ${workout.title}`.toLowerCase();
  if (label.includes('rest')) return 'moon-outline';
  if (label.includes('interval')) return 'flash-outline';
  if (label.includes('tempo')) return 'speedometer-outline';
  if (label.includes('recovery')) return 'bicycle-outline';
  if (label.includes('long')) return 'flame';
  return 'walk-outline';
};

const accentForWorkout = (workout: CurrentWorkout, isRest: boolean, isBenchmark: boolean) => {
  if (isRest) return '#8A8F94';
  if (isBenchmark) return '#F59E0B';
  const label = `${workout.workout_type} ${workout.title}`.toLowerCase();
  if (label.includes('long')) return '#F28C28';
  if (label.includes('tempo') || label.includes('interval')) return '#1596E8';
  return '#54B735';
};

const formatDuration = (seconds: number | null) => seconds == null ? '' : `${Math.round(seconds / 60)} min`;
const formatDistance = (metres: number | null, unit: DistanceUnitType) => {
  if (metres == null) return '';
  return unit === 'mi' ? formatDistanceFromMeters(metres, unit) : formatDistanceMeters(metres);
};
const formatPlanDistance = (metres: number | null) => {
  if (metres == null || !Number.isFinite(metres) || metres < 0) return '';
  return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(2)} km`;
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
  const description = workout.notes || (isRest ? 'Active recovery' : 'Easy aerobic run');
  const workoutType = isRest ? 'Recovery' : workout.workout_type;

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
  const repDistanceTotal = workout.segments.reduce((total, segment) => (
    segment.rep_distance != null && Number.isFinite(segment.rep_distance)
      ? total + segment.rep_distance * Math.max(1, segment.repeats || 1)
      : total
  ), 0);
  const hasRepDistance = workout.segments.some((segment) => segment.rep_distance != null);
  const planDistanceMeters = hasRepDistance ? repDistanceTotal : workout.distance;
  const warmupMeters = workout.warmup ?? dbMatch?.warmup ?? null;
  const cooldownMeters = workout.cooldown ?? dbMatch?.cooldown ?? null;
  const warmupSegment = workout.segments.find((segment) => segment.segment_type.toLowerCase().includes('warmup'));
  const cooldownSegment = workout.segments.find((segment) => segment.segment_type.toLowerCase().includes('cooldown'));
  const dbWarmupSegment = dbMatch?.segments?.find((segment) => segment.segment_type.toLowerCase().includes('warmup'));
  const dbCooldownSegment = dbMatch?.segments?.find((segment) => segment.segment_type.toLowerCase().includes('cooldown'));
  const firstPace = (...values: Array<string | null | undefined>) =>
    values.find((value) => typeof value === 'string' && value.trim().length > 0) || null;
  const warmupCooldownPace = firstPace(
    workout.warmup_cooldown_pace,
    dbMatch?.warmup_cooldown_pace,
    dbWarmupSegment?.target_pace,
    dbWarmupSegment?.pace,
    warmupSegment?.target_pace,
    warmupSegment?.pace,
  );
  const warmupCooldownPaceUnit = dbMatch?.pace_unit || workout.pace_unit;
  const warmupPaceValue = firstPace(
    dbWarmupSegment?.target_pace,
    dbWarmupSegment?.pace,
    warmupSegment?.target_pace,
    warmupSegment?.pace,
    warmupCooldownPace,
  );
  const cooldownPaceValue = firstPace(
    dbCooldownSegment?.target_pace,
    dbCooldownSegment?.pace,
    cooldownSegment?.target_pace,
    cooldownSegment?.pace,
    warmupCooldownPace,
  );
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

  const applyWarmupCooldownValues = (
    type: 'warmup' | 'cooldown',
    distanceMeters: number | null,
  ) => {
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
  const warmUpPace = formatPaceForUnit(
    warmupPaceValue,
    dbWarmupSegment?.pace_unit || warmupSegment?.pace_unit || warmupCooldownPaceUnit,
    distanceUnit,
  );
  const coolDownPace = formatPaceForUnit(
    cooldownPaceValue,
    dbCooldownSegment?.pace_unit || cooldownSegment?.pace_unit || warmupCooldownPaceUnit,
    distanceUnit,
  );
  const warmUpDistance = formatDistance(warmupMeters, distanceUnit);
  const coolDownDistance = formatDistance(cooldownMeters, distanceUnit);

  return {
    id: workoutId,
    workoutDbId,
    rawDate: workout.workout_date,
    weekNumber: workout.week_number,
    displayOrder: workout.display_order,
    day: workout.weekday ? workout.weekday.slice(0, 3) : '',
    date: date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '',
    title,
    workoutType,
    iconName: iconForWorkout(workout),
    accentColor: accentForWorkout(workout, isRest, isBenchmark),
    isRest,
    isBenchmark,
    benchmarkTitle: assignment?.benchmarkTitle || (isBenchmark ? title : undefined),
    benchmarkType: assignment?.benchmarkType || (isBenchmark ? 'plan' : undefined),
    description,
    instructions: '',
    warmUp: [warmUpDistance, warmUpPace ? `@ ${warmUpPace}` : ''].filter(Boolean).join(' · '),
    steps: normalizedSegments.map((segment: CurrentWorkout['segments'][number]) => [
      segment.segment_type,
      segment.repeats > 1 ? `${segment.repeats}×` : '',
      segment.rep_distance != null ? formatDistance(segment.rep_distance, distanceUnit) : '',
      segment.duration != null ? formatDuration(segment.duration) : '',
      formatPaceForUnit(segment.target_pace, segment.pace_unit, distanceUnit),
      segment.rest_duration != null ? `rest ${formatDuration(segment.rest_duration)}` : '',
      segment.notes,
    ].filter(Boolean).join(' · ')).filter(Boolean),
    coolDown: [coolDownDistance, coolDownPace ? `@ ${coolDownPace}` : ''].filter(Boolean).join(' · '),
    estimatedDuration: formatDuration(workout.duration),
    estimatedCalories: '',
    targetPace: formatPaceForUnit(workout.target_pace, workout.pace_unit, distanceUnit),
    heartRateZone: workout.zone,
    distance: formatPlanDistance(planDistanceMeters),
    distanceMeters: planDistanceMeters,
    notes: workout.notes,
    segments: normalizedSegments.map((segment) => ({
      order: segment.segment_order,
      type: segment.segment_type,
      repeats: segment.repeats,
      distance: formatDistance(segment.rep_distance, distanceUnit),
      rep_distance: segment.rep_distance,
      duration: formatDuration(segment.duration),
      pace: formatPaceForUnit(segment.target_pace, segment.pace_unit, distanceUnit),
      rest: segment.rest_duration != null ? formatDuration(segment.rest_duration) : '',
      notes: segment.notes,
    })),
  };
};

export default function TrainingPlanScreen() {
  const { colors, isDark } = useTheme();
  const { user } = useAuth();
  const distanceUnit: DistanceUnitType =
    getDistanceUnitCode(user?.profile?.distance_unit) === 'mile' ? 'mi' : 'km';
  const params = useLocalSearchParams<{ selectedWeek?: string; selectedDate?: string }>();
  const { workoutPlan, workoutPlanError, isWorkoutPlanLoading, fetchWorkoutPlan, endWorkoutPlan } = useQuestionnaire();
  const [savedSelection, setSavedSelection] = useState<{
    key: string;
    weekIndex: number;
    dateKey: string | null;
  } | null>(null);
  const [isEndPlanModalVisible, setIsEndPlanModalVisible] = useState(false);
  const [benchmarkAssignments, setBenchmarkAssignments] = useState<Record<string, PlanBenchmarkAssignment>>({});
  const [dbPlanWorkouts, setDbPlanWorkouts] = useState<UserWorkoutResponse[]>([]);

  useFocusEffect(
    useCallback(() => {
      // Refresh the current-plan endpoint so recently added serializer fields
      // aren't hidden by cached plan data.
      void fetchWorkoutPlan(true);
    }, [fetchWorkoutPlan]),
  );

  useEffect(() => {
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
      .catch((err) => {
        console.warn('[TrainingPlan] Error syncing plan workouts from backend:', err);
      });

    return () => unsub();
  }, []);

  const plan = useMemo<RunningPlanData | null>(() => {
    if (!workoutPlan) return null;

    return {
      name: workoutPlan.training_plan || workoutPlan.template_name || 'Advanced 5K',
      focus: 'Intensity Timeline',
      totalWeeks: workoutPlan.weeks.length,
      weeks: workoutPlan.weeks.map((week: { week_number: number; workouts: CurrentWorkout[] }) => {
        const completedWorkouts = completeWeek(week, workoutPlan.start_date);
        const dateKeys = completedWorkouts.map((workout) => workout.workout_date);
        const range = `${new Date(`${dateKeys[0]}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} - ${new Date(`${dateKeys[dateKeys.length - 1]}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
        const scheduleNote = completedWorkouts.some((workout) => `${workout.title} ${workout.workout_type}`.toLowerCase().includes('tempo'))
          ? 'Tempo Run moved to the current week for a stronger block.'
          : '';

        return {
          id: String(week.week_number),
          label: `Week ${week.week_number} of ${workoutPlan.weeks.length}`,
          dateRange: range,
          statusText: scheduleNote,
          workouts: completedWorkouts.map((w) => toWorkoutDetail(w, benchmarkAssignments, dbPlanWorkouts, distanceUnit)),
        };
      }),
    };
  }, [workoutPlan, benchmarkAssignments, dbPlanWorkouts, distanceUnit]);

  const selectionKey = plan && workoutPlan
    ? `${workoutPlan.id}:${String(params.selectedWeek ?? '')}:${String(params.selectedDate ?? '')}`
    : null;
  const defaultSelection = useMemo(() => {
    if (!plan) return null;
    return resolvePlanWeekSelection(plan.weeks, {
      selectedWeek: params.selectedWeek,
      selectedDate: params.selectedDate,
      today: localDateKey(new Date()),
    });
  }, [params.selectedDate, params.selectedWeek, plan]);
  const currentSelection = selectionKey !== null && savedSelection?.key === selectionKey
    ? savedSelection
    : defaultSelection;
  const weekIndexForRender = currentSelection?.weekIndex ?? 0;
  const dateKeyForRender = currentSelection?.dateKey ?? null;
  const safeWeekIndex = plan ? Math.min(weekIndexForRender, Math.max(0, plan.weeks.length - 1)) : 0;
  const selectedWeek = plan?.weeks[safeWeekIndex] ?? null;
  const selectedWorkoutIndex = selectedWeek?.workouts.findIndex((workout) => workout.rawDate === dateKeyForRender) ?? -1;
  const selectedDayIndex = selectedWorkoutIndex >= 0 ? selectedWorkoutIndex : 0;
  const selectedDay = selectedWeek?.workouts[selectedDayIndex] ?? selectedWeek?.workouts[0] ?? null;

  const changeWeek = (direction: -1 | 1) => {
    if (!plan || !selectionKey) return;
    const nextIndex = Math.max(0, Math.min(plan.weeks.length - 1, safeWeekIndex + direction));
    const nextWeek = plan.weeks[nextIndex];
    const today = localDateKey(new Date());
    const nextSelection = nextWeek?.workouts.find((workout) => workout.rawDate === today) ?? nextWeek?.workouts[0];
    setSavedSelection({
      key: selectionKey,
      weekIndex: nextIndex,
      dateKey: nextSelection?.rawDate ?? null,
    });
  };

  const changeDay = (direction: -1 | 1) => {
    if (!selectionKey) return;
    const nextIndex = Math.max(0, Math.min(6, selectedDayIndex + direction));
    setSavedSelection({
      key: selectionKey,
      weekIndex: safeWeekIndex,
      dateKey: selectedWeek?.workouts[nextIndex]?.rawDate ?? null,
    });
  };

  const handleConfirmEndPlan = async (reason: string) => {
    await endWorkoutPlan(reason);
    router.replace('/(app)/dashboard');
  };

  const weekSwipeResponder = PanResponder.create({
    onMoveShouldSetPanResponder: (_, gestureState) => (
      Math.abs(gestureState.dx) > 12 && Math.abs(gestureState.dx) > Math.abs(gestureState.dy) * 1.2
    ),
    onPanResponderRelease: (_, gestureState) => {
      if (Math.abs(gestureState.dx) < 48) return;
      changeWeek(gestureState.dx < 0 ? 1 : -1);
    },
  });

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

  if (!plan) {
    return (
        <SafeAreaView edges={['top', 'left', 'right']} style={[styles.container, { backgroundColor: colors.background }]}>
          <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} backgroundColor={colors.background} />
        <View style={styles.center}>
          <Text style={[styles.error, { color: colors.text }]}>{workoutPlanError || 'No training plan is available.'}</Text>
          <TouchableOpacity onPress={() => void fetchWorkoutPlan(true)} style={[styles.retry, { backgroundColor: '#4ADE80' }]}>
            <Text style={[styles.retryText, { color: colors.background }]}>Retry</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} backgroundColor={colors.background} />
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View {...weekSwipeResponder.panHandlers}>
          <TrainingCalendarCard
            weekLabel={selectedWeek?.label ?? `Week ${safeWeekIndex + 1}`}
            rangeLabel={selectedWeek?.dateRange ?? ''}
            statusText={selectedWeek?.statusText ?? ''}
            totalWeeks={plan.totalWeeks}
            currentWeekIndex={safeWeekIndex + 1}
            onPrevious={() => changeWeek(-1)}
            onNext={() => changeWeek(1)}
            previousDisabled={safeWeekIndex <= 0}
            nextDisabled={safeWeekIndex >= plan.weeks.length - 1}
            selectedDayLabel={selectedDay ? `Day: ${selectedDay.day}, ${selectedDay.date}` : undefined}
            onPreviousDay={() => changeDay(-1)}
            onNextDay={() => changeDay(1)}
            previousDayDisabled={selectedDayIndex <= 0}
            nextDayDisabled={selectedDayIndex >= 6}
          />

          <View style={styles.timelineWrapper}>
            <Timeline
              workouts={selectedWeek?.workouts ?? []}
              selectedWorkoutId={selectedDay?.id}
              animateItems={false}
              onSelectWorkout={(workout) => {
                if (selectionKey) {
                  setSavedSelection({
                    key: selectionKey,
                    weekIndex: safeWeekIndex,
                    dateKey: workout.rawDate ?? null,
                  });
                }
                router.push({
                  pathname: '/(app)/training-plan/workout-details',
                  params: { workout: JSON.stringify(workout) },
                });
              }}
              onSwapWorkout={(workout: WorkoutDetail) => {
                Alert.alert('Swap Session', `Swap ${workout.title} to a different day.`);
              }}
            />
          </View>
        </View>
        <View style={styles.legend}>
          <LegendItem label="Long Run" color="#F28C28" />
          <LegendItem label="Tempo Run" color="#1596E8" />
          <LegendItem label="Slow Run" color="#54B735" />
          <LegendItem label="Rest Day" color={colors.textTertiary} />
        </View>
        <View style={[styles.endPlanSection, { borderTopColor: colors.border }]}>
          <TouchableOpacity
            style={styles.endPlanButton}
            onPress={() => setIsEndPlanModalVisible(true)}
            accessibilityRole="button"
          >
            <Text style={styles.endPlanButtonText}>End Active Plan</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      <EndActivePlanModal
        visible={isEndPlanModalVisible}
        planName={plan.name}
        onClose={() => setIsEndPlanModalVisible(false)}
        onConfirm={handleConfirmEndPlan}
      />

    </SafeAreaView>
  );
}

function LegendItem({ label, color }: { label: string; color: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendDot, { backgroundColor: color }]} />
      <Text style={[styles.legendLabel, { color }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 118 },
  timelineWrapper: { marginTop: 8 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12, paddingHorizontal: 4, paddingTop: 8, paddingBottom: 10 },
  endPlanSection: { marginTop: 10, paddingTop: 12, paddingBottom: 8, borderTopWidth: StyleSheet.hairlineWidth },
  endPlanButton: { minHeight: 46, justifyContent: 'center', alignItems: 'center', borderRadius: 10, backgroundColor: '#D32F2F' },
  endPlanButtonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 7, height: 7, borderRadius: 4 },
  legendLabel: { fontSize: 10 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  message: { color: '#fff', marginTop: 12 },
  error: { color: '#fff', fontSize: 16, marginBottom: 12, textAlign: 'center' },
  retry: { backgroundColor: '#63C72B', paddingHorizontal: 18, paddingVertical: 10, borderRadius: 8 },
  retryText: { color: '#091200', fontWeight: '700' },
});
