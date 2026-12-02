import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useRef } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import DashboardText from '../../components/common/DashboardText';
import {
  getDashboardLaunchParams,
  launchFromView,
  type DashboardLaunchOrigin,
} from '../../components/navigation/dashboardLaunchTransition';
import { BRAND_GREEN, useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../service/auth';
import type { UserWorkoutResponse } from '../../service/customWorkout';
import type { CurrentWorkout, CurrentWorkoutPlan } from '../../service/workoutPlan';
import { formatDistanceFromMeters } from '../../src/utils/activityUnitFormatters';
import {
  DistanceUnitType,
  formatPaceForUnit,
  formatWorkoutDistance,
  formatWorkoutDuration,
  getPaceUnitLabel,
  getTargetPace,
} from '../../src/utils/workoutCalculations';
import { buildWorkoutExecutionPlan } from '../../src/utils/workoutPlanBuilder';
import { getDistanceUnitCode } from '../../utils/distanceUnit';
import type { WorkoutDetail } from './calendar/components/types';

type DashboardActivePlanProps = {
  plan: CurrentWorkoutPlan;
  todayWorkout: CurrentWorkout | null;
  nextWorkout: CurrentWorkout | null;
  scheduledCustomWorkout?: UserWorkoutResponse | null;
  scheduledCustomWorkouts?: UserWorkoutResponse[];
};

const popularWorkouts = [
  { title: '30 MIN', subtitle: 'Easy Run', color: '#30D158', icon: 'activity' as const },
  { title: '70 MIN', subtitle: 'Long Run', color: '#0A84FF', icon: 'clock' as const },
  { title: '10 x 400m', subtitle: 'Interval Run', color: '#FF9500', icon: 'target' as const },
  { title: '20 MIN', subtitle: 'Tempo Run', color: '#AF52DE', icon: 'trending-up' as const },
];

const detailsFor = (workout: CurrentWorkout | null, unit: DistanceUnitType) => {
  if (!workout) return '';
  return [
    workout.distance != null ? formatDistanceFromMeters(workout.distance, unit) : '',
    workout.duration != null ? `${Math.round(workout.duration / 60)} min` : '',
    formatPaceForUnit(workout.target_pace, workout.pace_unit, unit),
  ].filter(Boolean).join('  ·  ');
};

const workoutVisuals = (label: string, isRest: boolean, isBenchmark: boolean) => {
  const normalizedLabel = label.toLowerCase();
  const iconName: WorkoutDetail['iconName'] = isRest
    ? 'moon-outline'
    : normalizedLabel.includes('interval')
      ? 'flash-outline'
      : normalizedLabel.includes('tempo')
        ? 'speedometer-outline'
        : normalizedLabel.includes('recovery')
          ? 'bicycle-outline'
          : normalizedLabel.includes('long')
            ? 'flame'
            : 'walk-outline';
  const accentColor = isRest
    ? '#8A8F94'
    : isBenchmark
      ? '#F59E0B'
      : normalizedLabel.includes('long')
        ? '#F28C28'
        : normalizedLabel.includes('tempo') || normalizedLabel.includes('interval')
          ? '#1596E8'
          : '#54B735';
  return { iconName, accentColor };
};

const formatWorkoutDate = (value?: string | null) => {
  const date = value ? new Date(`${value.slice(0, 10)}T00:00:00`) : new Date();
  return {
    rawDate: value?.slice(0, 10)
      ?? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`,
    day: date.toLocaleDateString(undefined, { weekday: 'short' }),
    date: Number.isNaN(date.getTime())
      ? ''
      : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
  };
};

const toPlannedWorkoutDetail = (
  workout: CurrentWorkout | null,
  unit: DistanceUnitType,
): WorkoutDetail => {
  const isRest = !workout || isRestWorkout(workout);
  const { rawDate, day: dateDay, date } = formatWorkoutDate(workout?.workout_date);
  const day = workout?.weekday ? workout.weekday.slice(0, 3) : dateDay;
  const title = workout?.title || workout?.workout_type || 'Rest Day';
  const label = `${workout?.workout_type ?? 'Rest'} ${title}`;
  const isBenchmark = Boolean(workout?.is_benchmark);
  const visuals = workoutVisuals(label, isRest, isBenchmark);
  const segments = workout?.segments.map((segment) => {
    const distance = segment.rep_distance == null
      ? ''
      : formatDistanceFromMeters(segment.rep_distance, unit);
    const duration = segment.duration == null ? '' : `${Math.round(segment.duration / 60)} min`;
    const pace = segment.target_pace
      ? formatPaceForUnit(segment.target_pace, segment.pace_unit, unit)
      : '';
    const rest = segment.rest_duration == null
      ? ''
      : `rest ${Math.round(segment.rest_duration / 60)} min`;
    return {
      order: segment.segment_order,
      type: segment.segment_type,
      repeats: segment.repeats,
      distance,
      rep_distance: segment.rep_distance,
      duration,
      pace,
      rest,
      notes: segment.notes,
      summary: [
        segment.segment_type,
        segment.repeats > 1 ? `${segment.repeats}x` : '',
        distance,
        duration,
        pace,
        rest,
        segment.notes,
      ].filter(Boolean).join(' · '),
    };
  }) ?? [];
  const distance = workout?.distance == null ? '' : formatDistanceFromMeters(workout.distance, unit);
  const estimatedDuration = workout?.duration == null ? '' : `${Math.round(workout.duration / 60)} min`;
  const targetPace = workout?.target_pace
    ? formatPaceForUnit(workout.target_pace, workout.pace_unit, unit)
    : '';
  const warmUp = workout?.warmup == null ? '' : formatDistanceFromMeters(workout.warmup, unit);
  const coolDown = workout?.cooldown == null ? '' : formatDistanceFromMeters(workout.cooldown, unit);

  return {
    id: workout?.id != null
      ? String(workout.id)
      : `${workout?.week_number ?? 'rest'}-${workout?.display_order ?? rawDate}-${rawDate}`,
    workoutDbId: workout?.id,
    rawDate,
    weekNumber: workout?.week_number,
    displayOrder: workout?.display_order,
    day,
    date,
    title,
    workoutType: isRest ? 'Recovery' : workout.workout_type,
    ...visuals,
    isRest,
    isBenchmark,
    benchmarkTitle: isBenchmark ? title : undefined,
    benchmarkType: isBenchmark ? 'plan' : undefined,
    description: workout?.notes || (isRest ? 'Active recovery' : 'Easy aerobic run'),
    instructions: '',
    warmUp,
    steps: segments.map((segment) => segment.summary).filter(Boolean),
    coolDown,
    estimatedDuration,
    estimatedCalories: '',
    targetPace,
    heartRateZone: workout?.zone ?? '',
    distance,
    distanceMeters: workout?.distance ?? null,
    notes: workout?.notes ?? '',
    segments: segments.map(({ summary: _summary, ...segment }) => segment),
  };
};

const toCustomWorkoutDetail = (
  workout: UserWorkoutResponse,
  unit: DistanceUnitType,
): WorkoutDetail => {
  const isRest = `${workout.workout_type} ${workout.title}`.toLowerCase().includes('rest');
  const { rawDate, day: dateDay, date } = formatWorkoutDate(workout.workout_date);
  const day = workout.weekday?.slice(0, 3) || dateDay;
  const title = workout.title || workout.workout_type || 'Workout';
  const isBenchmark = Boolean(workout.is_benchmark);
  const visuals = workoutVisuals(`${workout.workout_type} ${title}`, isRest, isBenchmark);
  const segments = workout.segments.map((segment) => {
    const segmentDistance = segment.rep_distance ?? segment.distance ?? segment.display_distance;
    const distance = segmentDistance == null
      ? ''
      : formatDistanceFromMeters(segmentDistance, unit);
    const duration = segment.duration == null ? '' : `${Math.round(segment.duration / 60)} min`;
    const pace = segment.target_pace || segment.pace
      ? formatPaceForUnit(segment.target_pace || segment.pace, segment.pace_unit, unit)
      : '';
    const rest = segment.rest_duration == null
      ? ''
      : `rest ${Math.round(segment.rest_duration / 60)} min`;
    return {
      order: segment.segment_order,
      type: segment.segment_type,
      repeats: segment.repeats,
      distance,
      rep_distance: segmentDistance,
      duration,
      pace,
      rest,
      notes: segment.notes,
      summary: [
        segment.segment_type,
        segment.repeats > 1 ? `${segment.repeats}x` : '',
        distance,
        duration,
        pace,
        rest,
        segment.notes,
      ].filter(Boolean).join(' · '),
    };
  });
  const formattedDistance = formatWorkoutDistance(workout, unit);
  const formattedDuration = formatWorkoutDuration(workout);
  const formattedPace = getTargetPace(workout, unit);

  return {
    id: String(workout.id),
    workoutDbId: workout.id,
    customWorkoutId: workout.is_custom ? workout.id : undefined,
    rawDate,
    weekNumber: workout.week_number ?? undefined,
    displayOrder: workout.display_order,
    day,
    date,
    title,
    workoutType: isRest ? 'Recovery' : workout.workout_type,
    ...visuals,
    isRest,
    isBenchmark,
    benchmarkTitle: isBenchmark ? title : undefined,
    benchmarkType: isBenchmark ? 'plan' : undefined,
    description: workout.notes || (isRest ? 'Active recovery' : 'Easy aerobic run'),
    instructions: '',
    warmUp: '',
    steps: segments.map((segment) => segment.summary).filter(Boolean),
    coolDown: '',
    estimatedDuration: formattedDuration === '--' ? '' : formattedDuration,
    estimatedCalories: '',
    targetPace: formattedPace === '--:--' ? '' : formattedPace,
    heartRateZone: workout.zone,
    distance: formattedDistance === '--' ? '' : formattedDistance,
    distanceMeters: workout.distance,
    notes: workout.notes,
    segments: segments.map(({ summary: _summary, ...segment }) => segment),
  };
};

const isRestWorkout = (workout: CurrentWorkout | null) =>
  Boolean(workout && `${workout.workout_type} ${workout.title}`.toLowerCase().includes('rest'));

export default function DashboardActivePlan({
  plan,
  todayWorkout,
  nextWorkout,
  scheduledCustomWorkout,
  scheduledCustomWorkouts,
}: DashboardActivePlanProps) {
  const { colors, isDark } = useTheme();
  const { user } = useAuth();
  const profileUnit: DistanceUnitType =
    getDistanceUnitCode(user?.profile?.distance_unit) === 'mile' ? 'mi' : 'km';
  const paceUnitLabel = getPaceUnitLabel(profileUnit);
  const planCardRef = useRef<View | null>(null);
  const todayWorkoutCardRef = useRef<View | null>(null);
  const scheduledCustomStartRef = useRef<View | null>(null);
  const quickStartRecordRef = useRef<View | null>(null);
  const popularWorkoutRefs = useRef<Record<string, View | null>>({});

  const isRestDay = !todayWorkout || isRestWorkout(todayWorkout);
  const planName = plan.training_plan || plan.template_name || 'Training Plan';
  const pace = plan.target_pace
    ? formatPaceForUnit(plan.target_pace, plan.pace_unit, profileUnit, false)
    : '—';

  // Custom workout metrics
  const customDistance = scheduledCustomWorkout
    ? formatWorkoutDistance(scheduledCustomWorkout, profileUnit)
    : '--';
  const customDuration = scheduledCustomWorkout
    ? formatWorkoutDuration(scheduledCustomWorkout)
    : '--';
  const customPace = scheduledCustomWorkout
    ? getTargetPace(scheduledCustomWorkout, profileUnit)
    : '--:--';

  const handleStartCustomWorkout = (
    workout: UserWorkoutResponse,
    origin?: DashboardLaunchOrigin,
  ) => {
    const planSteps = buildWorkoutExecutionPlan(workout);
    router.push({
      pathname: '/(app)/screens/map',
      params: {
        workoutTitle: workout.title || 'Custom Workout',
        workoutPlan: JSON.stringify(planSteps),
        assignedRoute: workout.assigned_route
          ? JSON.stringify(workout.assigned_route)
          : undefined,
        ...(getDashboardLaunchParams(origin) ?? {}),
      },
    });
  };

  const handleEditCustomWorkout = (workout: UserWorkoutResponse) => {
    router.push({
      pathname: '/(app)/custom-workout/overview',
      params: { workoutId: String(workout.id) },
    });
  };

  const openWorkoutDetails = (workout: WorkoutDetail, origin?: DashboardLaunchOrigin) => {
    router.push({
      pathname: '/(app)/dashboard-workout-details',
      params: {
        workout: JSON.stringify(workout),
        ...(getDashboardLaunchParams(origin) ?? {}),
      },
    });
  };

  const handleViewTodayWorkout = (origin?: DashboardLaunchOrigin) => {
    openWorkoutDetails(toPlannedWorkoutDetail(todayWorkout, profileUnit), origin);
  };

  const openPopularWorkoutSetup = (
    workout: (typeof popularWorkouts)[0],
    origin?: DashboardLaunchOrigin,
  ) => {
    let presetId = 'preset-easy-run-30';
    if (workout.subtitle === 'Interval Run') presetId = 'preset-interval-10x400';
    if (workout.subtitle === 'Long Run') presetId = 'preset-long-run-70';
    if (workout.subtitle === 'Easy Run') presetId = 'preset-easy-run-30';
    if (workout.subtitle === 'Tempo Run') presetId = 'preset-tempo-run-20';

    router.push({
      pathname: '/(app)/workout-setup',
      params: {
        presetId,
        workoutTitle: `${workout.title} ${workout.subtitle}`,
        ...(getDashboardLaunchParams(origin) ?? {}),
      },
    });
  };

  // If today is a rest day on the plan, but user has scheduled a custom workout for today:
  // Feature the custom workout in the Hero spot!
  const showCustomInHero = Boolean(scheduledCustomWorkout && (isRestDay || !todayWorkout));

  return (
    <>
      {/* 1. Today's Workout Hero Card */}
      {showCustomInHero && scheduledCustomWorkout ? (
        <TouchableOpacity
          ref={todayWorkoutCardRef}
          activeOpacity={0.92}
          onPress={() => launchFromView(todayWorkoutCardRef.current, (origin) =>
            openWorkoutDetails(toCustomWorkoutDetail(scheduledCustomWorkout, profileUnit), origin)
          )}
          style={[
            styles.todayHeroCard,
            {
              backgroundColor: isDark ? '#111713' : '#F2FAF4',
              borderColor: isDark ? 'rgba(48, 209, 88, 0.45)' : 'rgba(48, 209, 88, 0.5)',
            },
          ]}
        >
          <View style={styles.todayHeaderRow}>
            <View style={[styles.todayTagPill, { backgroundColor: `${BRAND_GREEN}22` }]}>
              <MaterialCommunityIcons name="run-fast" size={14} color={BRAND_GREEN} />
              <DashboardText style={[styles.todayTagText, { color: BRAND_GREEN }]}>
                TODAY&apos;S SCHEDULED WORKOUT
              </DashboardText>
            </View>

            <TouchableOpacity
              onPress={() => handleEditCustomWorkout(scheduledCustomWorkout)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={styles.customEditBtn}
            >
              <DashboardText style={[styles.customEditText, { color: BRAND_GREEN }]}>
                View / Edit
              </DashboardText>
              <Feather name="chevron-right" size={13} color={BRAND_GREEN} />
            </TouchableOpacity>
          </View>

          <DashboardText style={[styles.todayTitle, { color: colors.text }]}>
            {scheduledCustomWorkout.title || 'Custom Workout'}
          </DashboardText>

          <DashboardText style={[styles.todayNotes, { color: colors.textSecondary }]}>
            {scheduledCustomWorkout.notes || 'Your custom scheduled workout for today (Plan Rest Day).'}
          </DashboardText>

          {/* Chips */}
          <View style={styles.todayChipsRow}>
            {customDistance !== '--' && (
              <View style={[styles.todayChip, { backgroundColor: colors.surface }]}>
                <Feather name="map-pin" size={12} color={BRAND_GREEN} />
                <DashboardText style={[styles.todayChipText, { color: colors.text }]}>
                  {customDistance}
                </DashboardText>
              </View>
            )}
            {customDuration !== '--' && (
              <View style={[styles.todayChip, { backgroundColor: colors.surface }]}>
                <Feather name="clock" size={12} color={BRAND_GREEN} />
                <DashboardText style={[styles.todayChipText, { color: colors.text }]}>
                  {customDuration}
                </DashboardText>
              </View>
            )}
            {customPace !== '--:--' && (
              <View style={[styles.todayChip, { backgroundColor: colors.surface }]}>
                <Feather name="zap" size={12} color={BRAND_GREEN} />
                <DashboardText style={[styles.todayChipText, { color: colors.text }]}>
                  {customPace}
                </DashboardText>
              </View>
            )}
          </View>

          <View style={[styles.startTodayButton, { backgroundColor: BRAND_GREEN }]}>
            <Feather name="arrow-right" size={18} color="#081009" />
            <DashboardText style={styles.startTodayButtonText}>
              VIEW WORKOUT DETAILS
            </DashboardText>
          </View>
        </TouchableOpacity>
      ) : (
        <TouchableOpacity
          ref={todayWorkoutCardRef}
          activeOpacity={0.92}
          onPress={() => launchFromView(todayWorkoutCardRef.current, handleViewTodayWorkout)}
          style={[
            styles.todayHeroCard,
            {
              backgroundColor: isDark
                ? isRestDay
                  ? '#101317'
                  : '#111713'
                : isRestDay
                ? '#F0F4F8'
                : '#F2FAF4',
              borderColor: isDark
                ? isRestDay
                  ? 'rgba(10, 132, 255, 0.35)'
                  : 'rgba(48, 209, 88, 0.35)'
                : isRestDay
                ? 'rgba(10, 132, 255, 0.4)'
                : 'rgba(48, 209, 88, 0.4)',
            },
          ]}
        >
          <View style={styles.todayHeaderRow}>
            <View
              style={[
                styles.todayTagPill,
                { backgroundColor: isRestDay ? 'rgba(10, 132, 255, 0.18)' : `${BRAND_GREEN}22` },
              ]}
            >
              {isRestDay ? (
                <Feather name="moon" size={13} color="#0A84FF" />
              ) : (
                <MaterialCommunityIcons name="run-fast" size={14} color={BRAND_GREEN} />
              )}
              <DashboardText
                style={[
                  styles.todayTagText,
                  { color: isRestDay ? '#0A84FF' : BRAND_GREEN },
                ]}
              >
                {isRestDay ? 'REST & RECOVERY' : "TODAY'S WORKOUT"}
              </DashboardText>
            </View>

            <View
              style={[
                styles.workoutIconCircle,
                { backgroundColor: isRestDay ? '#0A84FF' : BRAND_GREEN },
              ]}
            >
              <Feather name={isRestDay ? 'moon' : 'play'} size={14} color="#081009" />
            </View>
          </View>

          <DashboardText style={[styles.todayTitle, { color: colors.text }]}>
            {todayWorkout?.title || (todayWorkout ? todayWorkout.workout_type : 'Rest Day')}
          </DashboardText>

          <DashboardText style={[styles.todayNotes, { color: colors.textSecondary }]}>
            {todayWorkout?.notes ||
              (isRestDay
                ? 'Take it easy and recharge. Recovery is when fitness adaptations are locked in.'
                : todayWorkout
                ? detailsFor(todayWorkout, profileUnit)
                : 'Enjoy a restful recovery day ahead of your next workout.')}
          </DashboardText>

          {/* Workout metrics chips (if run day) */}
          {!isRestDay && todayWorkout ? (
            <View style={styles.todayChipsRow}>
              {todayWorkout.distance ? (
                <View style={[styles.todayChip, { backgroundColor: colors.surface }]}>
                  <Feather name="map-pin" size={12} color={BRAND_GREEN} />
                  <DashboardText style={[styles.todayChipText, { color: colors.text }]}>
                    {formatDistanceFromMeters(todayWorkout.distance, profileUnit)}
                  </DashboardText>
                </View>
              ) : null}

              {todayWorkout.duration ? (
                <View style={[styles.todayChip, { backgroundColor: colors.surface }]}>
                  <Feather name="clock" size={12} color={BRAND_GREEN} />
                  <DashboardText style={[styles.todayChipText, { color: colors.text }]}>
                    {Math.round(todayWorkout.duration / 60)} min
                  </DashboardText>
                </View>
              ) : null}

              {todayWorkout.target_pace ? (
                <View style={[styles.todayChip, { backgroundColor: colors.surface }]}>
                  <Feather name="zap" size={12} color={BRAND_GREEN} />
                  <DashboardText style={[styles.todayChipText, { color: colors.text }]}>
                    {formatPaceForUnit(todayWorkout.target_pace, todayWorkout.pace_unit, profileUnit)}
                  </DashboardText>
                </View>
              ) : null}
            </View>
          ) : null}

          {!isRestDay ? (
            <View style={[styles.startTodayButton, { backgroundColor: BRAND_GREEN }]}>
              <Feather name="arrow-right" size={18} color="#081009" />
              <DashboardText style={styles.startTodayButtonText}>
                VIEW WORKOUT DETAILS
              </DashboardText>
            </View>
          ) : null}
        </TouchableOpacity>
      )}

      {/* 2. Scheduled Custom Workout Card (when user has an active plan run AND ALSO a custom workout today) */}
      {!showCustomInHero && scheduledCustomWorkout ? (
        <TouchableOpacity
          activeOpacity={0.92}
          onPress={() => launchFromView(scheduledCustomStartRef.current, (origin) =>
            handleStartCustomWorkout(scheduledCustomWorkout, origin)
          )}
          style={[
            styles.customWorkoutCard,
            {
              backgroundColor: colors.surface,
              borderColor: isDark ? 'rgba(48, 209, 88, 0.4)' : 'rgba(48, 209, 88, 0.45)',
            },
          ]}
        >
          <View style={styles.todayHeaderRow}>
            <View style={[styles.todayTagPill, { backgroundColor: `${BRAND_GREEN}22` }]}>
              <Feather name="calendar" size={13} color={BRAND_GREEN} />
              <DashboardText style={[styles.todayTagText, { color: BRAND_GREEN }]}>
                SCHEDULED CUSTOM WORKOUT
              </DashboardText>
            </View>
            <TouchableOpacity
              onPress={() => handleEditCustomWorkout(scheduledCustomWorkout)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={styles.customEditBtn}
            >
              <DashboardText style={[styles.customEditText, { color: BRAND_GREEN }]}>
                View / Edit
              </DashboardText>
              <Feather name="chevron-right" size={13} color={BRAND_GREEN} />
            </TouchableOpacity>
          </View>

          <DashboardText style={[styles.todayTitle, { color: colors.text }]}>
            {scheduledCustomWorkout.title || 'Custom Workout'}
          </DashboardText>

          {scheduledCustomWorkout.notes ? (
            <DashboardText style={[styles.todayNotes, { color: colors.textSecondary }]}>
              {scheduledCustomWorkout.notes}
            </DashboardText>
          ) : null}

          {/* Chips */}
          <View style={styles.todayChipsRow}>
            {customDistance !== '--' && (
              <View style={[styles.todayChip, { backgroundColor: colors.background }]}>
                <Feather name="map-pin" size={12} color={BRAND_GREEN} />
                <DashboardText style={[styles.todayChipText, { color: colors.text }]}>
                  {customDistance}
                </DashboardText>
              </View>
            )}
            {customDuration !== '--' && (
              <View style={[styles.todayChip, { backgroundColor: colors.background }]}>
                <Feather name="clock" size={12} color={BRAND_GREEN} />
                <DashboardText style={[styles.todayChipText, { color: colors.text }]}>
                  {customDuration}
                </DashboardText>
              </View>
            )}
            {customPace !== '--:--' && (
              <View style={[styles.todayChip, { backgroundColor: colors.background }]}>
                <Feather name="zap" size={12} color={BRAND_GREEN} />
                <DashboardText style={[styles.todayChipText, { color: colors.text }]}>
                  {customPace}
                </DashboardText>
              </View>
            )}
          </View>

          <View ref={scheduledCustomStartRef} style={[styles.startTodayButton, { backgroundColor: BRAND_GREEN, marginTop: 12 }]}>
            <Feather name="play" size={18} color="#081009" />
            <DashboardText style={styles.startTodayButtonText}>
              START CUSTOM WORKOUT
            </DashboardText>
          </View>
        </TouchableOpacity>
      ) : null}

      {/* Additional scheduled custom workouts for today if multiple */}
      {scheduledCustomWorkouts && scheduledCustomWorkouts.length > 1 && (
        <View style={styles.additionalWorkoutsContainer}>
          {scheduledCustomWorkouts.slice(1).map((w) => (
            <TouchableOpacity
              key={w.id}
              activeOpacity={0.88}
              onPress={() => handleStartCustomWorkout(w)}
              style={[
                styles.additionalWorkoutCard,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <View style={{ flex: 1 }}>
                <View style={[styles.miniBadge, { backgroundColor: `${BRAND_GREEN}18` }]}>
                  <DashboardText style={[styles.miniBadgeText, { color: BRAND_GREEN }]}>
                    SCHEDULED TODAY
                  </DashboardText>
                </View>
                <DashboardText style={[styles.additionalWorkoutTitle, { color: colors.text }]}>
                  {w.title || 'Custom Workout'}
                </DashboardText>
                <DashboardText style={[styles.additionalWorkoutDetails, { color: colors.textSecondary }]}>
                  {[
                    formatWorkoutDistance(w, profileUnit),
                    formatWorkoutDuration(w),
                    getTargetPace(w, profileUnit) !== '--:--'
                      ? getTargetPace(w, profileUnit)
                      : '',
                  ]
                    .filter((s) => s && s !== '--')
                    .join(' · ')}
                </DashboardText>
              </View>
              <View style={[styles.miniPlayCircle, { backgroundColor: BRAND_GREEN }]}>
                <Feather name="play" size={14} color="#081009" />
              </View>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* 3. Your Training Plan Overview Card */}
      <TouchableOpacity
        ref={planCardRef}
        activeOpacity={0.9}
        accessibilityRole="button"
        accessibilityLabel={`View ${planName} training plan`}
        onPress={() => launchFromView(planCardRef.current, (origin) =>
          router.push({
            pathname: '/(app)/training-plan',
            params: getDashboardLaunchParams(origin),
          })
        )}
        style={[styles.planCard, { backgroundColor: colors.surface, borderColor: `${BRAND_GREEN}44` }]}
      >
        <View style={styles.planHeading}>
          <View style={styles.planTitleGroup}>
            <View style={styles.planBadgeRow}>
              <Feather name="check-circle" size={14} color={BRAND_GREEN} />
              <DashboardText style={[styles.eyebrow, { color: BRAND_GREEN }]}>
                ACTIVE TRAINING PLAN
              </DashboardText>
            </View>
            <DashboardText style={[styles.planName, { color: colors.text }]} numberOfLines={1}>
              {planName}
            </DashboardText>
          </View>
          <Feather name="chevron-right" size={20} color={colors.textSecondary} />
        </View>

        <View style={styles.metricsRow}>
          <View style={[styles.metric, { backgroundColor: colors.background }]}>
            <DashboardText style={[styles.metricValue, { color: colors.text }]}>
              {plan.weeks.length}
            </DashboardText>
            <DashboardText style={[styles.metricLabel, { color: colors.textSecondary }]}>
              WEEKS
            </DashboardText>
          </View>
          <View style={[styles.metric, { backgroundColor: colors.background }]}>
            <DashboardText style={[styles.metricValue, { color: colors.text }]}>
              {plan.running_days}
            </DashboardText>
            <DashboardText style={[styles.metricLabel, { color: colors.textSecondary }]}>
              DAYS/WK
            </DashboardText>
          </View>
          <View style={[styles.metric, { backgroundColor: colors.background }]}>
            <DashboardText style={[styles.metricValue, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit>
              {pace}
            </DashboardText>
            <DashboardText style={[styles.metricLabel, { color: colors.textSecondary }]}>
              {paceUnitLabel}
            </DashboardText>
          </View>
        </View>

        <View style={styles.viewPlanRow}>
          <Feather name="calendar" size={15} color={BRAND_GREEN} />
          <DashboardText style={[styles.viewPlanText, { color: colors.text }]}>
            View Full Schedule & Calendar
          </DashboardText>
          <Feather name="arrow-right" size={14} color={BRAND_GREEN} />
        </View>
      </TouchableOpacity>

      {/* 4. Open Run Shortcut */}
      <TouchableOpacity
        activeOpacity={0.9}
        onPress={() => launchFromView(quickStartRecordRef.current, (origin) =>
          router.push({
            pathname: '/(app)/screens/map',
            params: getDashboardLaunchParams(origin),
          })
        )}
        style={[
          styles.heroCard,
          {
            backgroundColor: isDark ? '#111713' : '#F2FAF4',
            borderColor: isDark ? 'rgba(48, 209, 88, 0.32)' : 'rgba(48, 209, 88, 0.38)',
          },
        ]}
      >
        <View style={styles.heroContent}>
          <View style={styles.heroBadgeRow}>
            <View style={[styles.heroPill, { backgroundColor: `${BRAND_GREEN}22` }]}>
              <MaterialCommunityIcons name="run-fast" size={14} color={BRAND_GREEN} />
              <DashboardText style={[styles.heroPillText, { color: BRAND_GREEN }]}>QUICK START</DashboardText>
            </View>
            <View style={styles.gpsIndicator}>
              <View style={[styles.gpsDot, { backgroundColor: BRAND_GREEN }]} />
              <DashboardText style={[styles.gpsText, { color: colors.textSecondary }]}>GPS Ready</DashboardText>
            </View>
          </View>

          <DashboardText style={[styles.heroTitle, { color: colors.text }]}>
            Ready for a run?
          </DashboardText>
          <DashboardText style={[styles.heroSubtitle, { color: colors.textSecondary }]}>
            Track pace, route map, splits & audio alerts.
          </DashboardText>

          <View ref={quickStartRecordRef} style={[styles.recordButton, { backgroundColor: BRAND_GREEN }]}>
            <Feather name="play" size={19} color="#081009" />
            <DashboardText style={styles.recordText}>RECORD WORKOUT</DashboardText>
          </View>
        </View>
      </TouchableOpacity>

      {/* 5. Popular Workouts */}
      <View style={styles.sectionHeaderRow}>
        <DashboardText style={[styles.sectionTitle, { color: colors.text }]}>
          POPULAR WORKOUTS
        </DashboardText>
        <DashboardText style={[styles.sectionSubtitle, { color: colors.textSecondary }]}>
          Quick presets
        </DashboardText>
      </View>

      <View style={styles.workoutRow}>
        {popularWorkouts.map((workout) => (
          <TouchableOpacity
            key={workout.subtitle}
            ref={(view) => {
              popularWorkoutRefs.current[workout.subtitle] = view;
            }}
            activeOpacity={0.85}
            style={[
              styles.popularWorkoutCard,
              {
                backgroundColor: colors.surface,
                borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : colors.border,
              },
            ]}
            onPress={() => launchFromView(popularWorkoutRefs.current[workout.subtitle], (origin) =>
              openPopularWorkoutSetup(workout, origin)
            )}
          >
            <View style={[styles.popularWorkoutIcon, { backgroundColor: `${workout.color}24` }]}>
              <Feather name={workout.icon} size={12} color={workout.color} />
            </View>

            <DashboardText
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
              style={[styles.popularTitle, { color: colors.text }]}
            >
              {workout.title}
            </DashboardText>
            <DashboardText
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
              style={[styles.popularSubtitle, { color: colors.textSecondary }]}
            >
              {workout.subtitle}
            </DashboardText>

            <View style={styles.popularStartRow}>
              <DashboardText style={[styles.popularStartText, { color: workout.color }]}>
                Start
              </DashboardText>
              <Feather name="chevron-right" size={13} color={workout.color} />
            </View>
          </TouchableOpacity>
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  todayHeroCard: {
    padding: 14,
    borderRadius: 22,
    borderWidth: 1.5,
    marginBottom: 12,
    gap: 12,
  },
  customWorkoutCard: {
    padding: 14,
    borderRadius: 22,
    borderWidth: 1.5,
    marginBottom: 12,
    gap: 12,
  },
  todayHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  todayTagPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  todayTagText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  customEditBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  customEditText: {
    fontSize: 12,
    fontWeight: '700',
  },
  workoutIconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayTitle: {
    fontSize: 22,
    fontWeight: '900',
    letterSpacing: -0.3,
  },
  todayNotes: {
    fontSize: 13,
    lineHeight: 18,
  },
  todayChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  todayChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  todayChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  startTodayButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    marginTop: 4,
  },
  startTodayButtonText: {
    color: '#081009',
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  additionalWorkoutsContainer: {
    gap: 10,
    marginBottom: 12,
  },
  additionalWorkoutCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    gap: 12,
  },
  miniBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    marginBottom: 4,
  },
  miniBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  additionalWorkoutTitle: {
    fontSize: 15,
    fontWeight: '800',
  },
  additionalWorkoutDetails: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  miniPlayCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  upcomingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 12,
  },
  upcomingBannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  upcomingIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  upcomingLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  upcomingTitle: {
    fontSize: 14,
    fontWeight: '800',
    marginTop: 1,
  },
  upcomingDate: {
    fontSize: 12,
    fontWeight: '700',
    marginTop: 2,
  },
  planCard: {
    padding: 14,
    borderRadius: 20,
    borderWidth: 1.5,
    marginBottom: 12,
    gap: 12,
  },
  planHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  planTitleGroup: {
    flex: 1,
    gap: 3,
  },
  planBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  planName: {
    fontSize: 18,
    fontWeight: '800',
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  metric: {
    flex: 1,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderRadius: 12,
    alignItems: 'center',
    gap: 4,
  },
  metricValue: {
    fontSize: 16,
    fontWeight: '800',
  },
  metricLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  viewPlanRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingTop: 4,
  },
  viewPlanText: {
    fontSize: 13,
    fontWeight: '700',
  },
  heroCard: {
    borderRadius: 22,
    borderWidth: 1.25,
    padding: 14,
    marginBottom: 12,
  },
  heroContent: {
    gap: 10,
  },
  heroBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  heroPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 12,
  },
  heroPillText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  gpsIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  gpsDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  gpsText: {
    fontSize: 11,
    fontWeight: '600',
  },
  heroTitle: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  heroSubtitle: {
    fontSize: 13,
    lineHeight: 18,
  },
  recordButton: {
    width: '100%',
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 16,
    marginTop: 4,
  },
  recordText: {
    color: '#081009',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  sectionSubtitle: {
    fontSize: 12,
    fontWeight: '600',
  },
  workoutRow: {
    flexDirection: 'row',
    gap: 8,
  },
  popularWorkoutCard: {
    flex: 1,
    minWidth: 0,
    minHeight: 100,
    padding: 10,
    borderRadius: 14,
    borderWidth: 1,
    justifyContent: 'space-between',
  },
  popularWorkoutIcon: { width: 26, height: 26, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  popularTitle: {
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  popularSubtitle: {
    fontSize: 10,
    fontWeight: '500',
    marginTop: 1,
  },
  popularStartRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  popularStartText: {
    fontSize: 11,
    fontWeight: '800',
  },
});
