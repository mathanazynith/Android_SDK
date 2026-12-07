import { Alert } from '@/components/ThemedAlert';
import { Feather, Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Modal, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useReducedMotion } from 'react-native-reanimated';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import BenchmarkBadgeIcon from '../../../../components/BenchmarkBadgeIcon';
import { usePauseSettings } from '../../../../contexts/PauseSettingsContext';
import { useTheme } from '../../../../contexts/ThemeContext';
import { cacheAssignedRoute, customWorkoutAPI, getCachedAssignedRoute, type SuggestedRoute } from '../../../../service/customWorkout';
import { workoutPlanService } from '../../../../service/workoutPlan';
import {
    PlanBenchmarkAssignment,
    PlanBenchmarkStore,
} from '../../../../src/services/planBenchmarkStore';
import { buildPlanFromPlanSegments } from '../../../../src/utils/workoutPlanBuilder';
import { WorkoutDetail, WorkoutSegment } from './types';

interface WorkoutModalProps {
  visible: boolean;
  workout: WorkoutDetail | null;
  onClose: () => void;
  presentation?: 'modal' | 'page';
  onUpdateBenchmark?: (
    workoutId: string,
    isBenchmark: boolean,
    assignment?: PlanBenchmarkAssignment,
    workoutDbId?: number
  ) => void;
}

function StepSilhouette({
  type,
  size = 18,
  color,
}: {
  type: 'warmup' | 'run' | 'cooldown';
  size?: number;
  color: string;
}) {
  if (type === 'warmup') {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Circle cx="15" cy="6.8" r="2" stroke={color} strokeWidth={1.75} />
        <Path
          d="M16.2 3.2 C12.5 2.8, 9.6 5.2, 8.6 9.2 L7.2 13.8 L3.6 20.4"
          stroke={color}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Path
          d="M7.6 13.8 L12.6 16.2 L15.4 20.6"
          stroke={color}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Path
          d="M11.6 9.5 L14 12.6 L11.5 15"
          stroke={color}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    );
  }

  if (type === 'run') {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Line x1="2.5" y1="12.5" x2="6" y2="12.5" stroke={color} strokeWidth={1.5} strokeLinecap="round" />
        <Line x1="1.8" y1="15" x2="5.5" y2="15" stroke={color} strokeWidth={1.5} strokeLinecap="round" />
        <Line x1="3" y1="17.5" x2="6" y2="17.5" stroke={color} strokeWidth={1.5} strokeLinecap="round" />
        <Circle cx="15.2" cy="4.6" r="2" stroke={color} strokeWidth={1.75} />
        <Path
          d="M9.2 10.6 L11.2 8.2 L14.4 8.6 L16.2 11.2 L18.8 10"
          stroke={color}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Path
          d="M13.5 8.8 L11.8 14.2 L8.2 19.6"
          stroke={color}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Path
          d="M11.8 14.2 L15.4 16 L14.6 20.4"
          stroke={color}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    );
  }

  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx="13.2" cy="4.6" r="2" stroke={color} strokeWidth={1.75} />
      <Path
        d="M9.4 12.8 L10.6 9.2 L13.4 8.6 L15.6 10.8 L17.6 11.8"
        stroke={color}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M12.6 8.8 L11.6 14.4 L8.8 20.6"
        stroke={color}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M11.6 14.4 L14.2 17.2 L15.4 20.6"
        stroke={color}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

const isSegmentType = (segment: WorkoutSegment, type: 'warmup' | 'cooldown') => {
  const value = segment.type.toLowerCase().replace(/[-_\s]/g, '');
  return type === 'warmup' ? value.includes('warmup') : value.includes('cooldown');
};

const segmentTitle = (segment: WorkoutSegment) =>
  [
    segment.repeats > 1 ? `${segment.repeats} x` : '',
    segment.distance,
    segment.duration,
    segment.pace ? `at ${segment.pace}` : '',
  ]
    .filter(Boolean)
    .join(' ');

const segmentSubtitle = (segment: WorkoutSegment, fallback: string) =>
  [segment.rest ? `${segment.rest} rest` : '', segment.notes].filter(Boolean).join(' · ') || fallback;

type SuggestedRouteAvailability = 'loading' | 'available' | 'empty' | 'error';

const getSuggestedRoutes = (value: unknown): SuggestedRoute[] => {
  if (Array.isArray(value)) return value as SuggestedRoute[];
  if (!value || typeof value !== 'object') return [];
  const response = value as Record<string, unknown>;
  const routes = response.suggestions
    ?? response.routes
    ?? response.suggested_routes
    ?? response.results
    ?? response.data;
  return Array.isArray(routes) ? routes as SuggestedRoute[] : [];
};

type PageSegmentRow = {
  key: string;
  label: string;
  title: string;
  recovery?: string;
  note?: string;
  isRepeatLoop?: boolean;
  repeatCount?: number;
  effortPrimary?: string;
  effortMeta?: string;
  pace?: string;
  category?: 'warmup' | 'run' | 'cooldown';
};

const getPageSegmentRows = (segments: WorkoutSegment[], fallbackSteps: string[]): PageSegmentRow[] => {
  if (!segments.length) {
    return fallbackSteps.map((step, index) => ({
      key: `step-${index}`,
      label: `Step ${index + 1}`,
      title: step,
      category: 'run',
    }));
  }

  return segments.map((segment, segmentIndex) => {
    const repeatCount = Number.isFinite(segment.repeats)
      ? Math.max(1, Math.floor(segment.repeats))
      : 1;
    const isRepeatLoop = repeatCount > 1
      && !isSegmentType(segment, 'warmup')
      && !isSegmentType(segment, 'cooldown');

    if (isRepeatLoop) {
      return {
        key: `segment-${segmentIndex}`,
        label: `${repeatCount}x`,
        title: segmentTitle({ ...segment, repeats: 1 }) || segment.notes || 'Workout interval',
        recovery: segment.rest || undefined,
        note: segment.notes || undefined,
        isRepeatLoop: true,
        repeatCount,
        effortPrimary: [segment.distance, segment.duration].filter(Boolean).join(' · ') || segment.notes || 'Interval',
        effortMeta: segment.notes || segment.type || 'Effort',
        pace: segment.pace || undefined,
        category: 'run',
      };
    }

    const category: 'warmup' | 'run' | 'cooldown' = isSegmentType(segment, 'warmup')
      ? 'warmup'
      : isSegmentType(segment, 'cooldown')
        ? 'cooldown'
        : 'run';
    const label = category === 'warmup'
      ? 'Warm Up'
      : category === 'cooldown'
        ? 'Cool Down'
        : 'Effort';

    return {
      key: `segment-${segmentIndex}`,
      label,
      title: segmentTitle(segment) || segment.notes || label,
      recovery: segment.rest || undefined,
      note: segment.notes || undefined,
      category,
    };
  });
};

const getWorkoutPageIcon = (workout: WorkoutDetail) => {
  const label = `${workout.workoutType} ${workout.title}`.toLowerCase();
  if (workout.isRest || label.includes('rest')) {
    return { name: 'moon-outline' as const, color: '#64748B' };
  }
  if (label.includes('long')) {
    return { name: 'flame' as const, color: '#F97316' };
  }
  if (label.includes('interval')) {
    return { name: 'flash-outline' as const, color: '#F59E0B' };
  }
  if (label.includes('tempo')) {
    return { name: 'speedometer-outline' as const, color: '#0EA5E9' };
  }
  if (label.includes('recovery')) {
    return { name: 'bicycle-outline' as const, color: '#14B8A6' };
  }
  return { name: workout.iconName || 'walk-outline', color: workout.accentColor || '#22C55E' };
};

const METRONOME_BPM_OPTIONS = [160, 165, 170, 175, 180] as const;

export default function WorkoutModal({
  visible,
  workout,
  onClose,
  presentation = 'modal',
  onUpdateBenchmark,
}: WorkoutModalProps) {
  const { colors, isDark } = useTheme();
  const { height: windowHeight } = useWindowDimensions();
  const compactPage = windowHeight < 760;
  const reduceMotion = useReducedMotion();
  const { isLoaded: pauseSettingsLoaded, voiceAlertsEnabled } = usePauseSettings();
  const [rendered, setRendered] = useState(visible);
  const renderedRef = useRef(visible);
  const [activeWorkout, setActiveWorkout] = useState<WorkoutDetail | null>(workout);
  const [runSetupVisible, setRunSetupVisible] = useState(false);
  const [metronomeEnabled, setMetronomeEnabled] = useState(false);
  const [selectedMetronomeBpm, setSelectedMetronomeBpm] = useState<number>(170);
  const [assignedRoute, setAssignedRoute] = useState<SuggestedRoute | null>(null);
  const [routeAvailability, setRouteAvailability] = useState<{
    workoutId: number | null;
    status: SuggestedRouteAvailability;
  }>({ workoutId: null, status: 'loading' });
  const [isSavingBenchmark, setIsSavingBenchmark] = useState(false);
  const [opacity] = useState(() => new Animated.Value(0));
  const [translateY] = useState(() => new Animated.Value(30));

  if (workout && activeWorkout?.id !== workout.id) {
    setActiveWorkout(workout);
  }

  useEffect(() => {
    if (visible && workout) {
      opacity.stopAnimation();
      translateY.stopAnimation();
      renderedRef.current = true;
      if (reduceMotion) {
        opacity.setValue(1);
        translateY.setValue(0);
        return;
      }
      Animated.parallel([
        Animated.timing(opacity, { toValue: 1, duration: 220, useNativeDriver: true }),
        Animated.spring(translateY, {
          toValue: 0,
          damping: 17,
          stiffness: 180,
          useNativeDriver: true,
        }),
      ]).start();
      return;
    }

    if (renderedRef.current) {
      if (reduceMotion) {
        opacity.setValue(0);
        translateY.setValue(30);
        renderedRef.current = false;
        return;
      }
      Animated.parallel([
        Animated.timing(opacity, { toValue: 0, duration: 160, useNativeDriver: true }),
        Animated.timing(translateY, { toValue: 30, duration: 160, useNativeDriver: true }),
      ]).start(({ finished }) => {
        if (!finished) return;
        renderedRef.current = false;
        setRendered(false);
      });
    }
  }, [opacity, reduceMotion, translateY, visible, workout]);

  useFocusEffect(
    useCallback(() => {
      const workoutDbId = activeWorkout?.workoutDbId;
      let cancelled = false;
      if (!visible || !workoutDbId) {
        setAssignedRoute(null);
        setRouteAvailability({ workoutId: workoutDbId ?? null, status: 'error' });
        return undefined;
      }

      void customWorkoutAPI.get(workoutDbId).then(({ data }) => {
        if (cancelled) return;
        const route = data.assigned_route || data.assignedRoute || data.route || getCachedAssignedRoute(workoutDbId);
        setAssignedRoute(route);
        if (route) cacheAssignedRoute(workoutDbId, route);
      }).catch(() => {
        if (!cancelled) setAssignedRoute(getCachedAssignedRoute(workoutDbId));
      });

      setRouteAvailability({ workoutId: workoutDbId, status: 'loading' });
      void customWorkoutAPI.suggestedRoutes(workoutDbId).then(({ data }) => {
        if (cancelled) return;
        setRouteAvailability({
          workoutId: workoutDbId,
          status: getSuggestedRoutes(data).length > 0 ? 'available' : 'empty',
        });
      }).catch((error) => {
        console.warn('[WorkoutModal] Unable to check suggested route availability:', error);
        if (!cancelled) setRouteAvailability({ workoutId: workoutDbId, status: 'error' });
      });

      return () => {
        cancelled = true;
      };
    }, [activeWorkout?.workoutDbId, visible]),
  );

  if ((!rendered && !visible) || !activeWorkout) return null;

  const routeAvailabilityStatus = routeAvailability.workoutId === activeWorkout.workoutDbId
    ? routeAvailability.status
    : 'loading';
  const suggestedRoutesDisabled = routeAvailabilityStatus === 'loading'
    || routeAvailabilityStatus === 'empty';
  const suggestedRoutesHint = routeAvailabilityStatus === 'empty'
    ? 'No suggested routes for this workout.'
    : routeAvailabilityStatus === 'error'
      ? 'Could not check route availability. Tap to try again.'
      : undefined;

  const saveBenchmark = async (nextState: boolean) => {
    if (!activeWorkout || activeWorkout.isRest || isSavingBenchmark) return;
    setIsSavingBenchmark(true);
    const workoutKey = activeWorkout.rawDate || activeWorkout.id;
    let assignment: PlanBenchmarkAssignment | undefined = undefined;
    if (nextState) {
      assignment = {
        workoutKey,
        isBenchmark: true,
        benchmarkType: 'plan',
        benchmarkTitle: activeWorkout.title || 'Plan Benchmark',
        workoutDbId: activeWorkout.workoutDbId,
        planWorkoutTitle: activeWorkout.title,
        planWorkoutDate: activeWorkout.rawDate || activeWorkout.date,
        planWorkoutDay: activeWorkout.day,
        planWorkoutType: activeWorkout.workoutType,
        planWorkoutDistance: activeWorkout.distance,
        planWorkoutDuration: activeWorkout.estimatedDuration,
        planWorkoutPace: activeWorkout.targetPace,
        planWorkoutSegments: activeWorkout.segments,
        planWorkoutSteps: activeWorkout.steps,
        notes: activeWorkout.notes,
      };
    }

    let dbId = activeWorkout.workoutDbId;
    try {
      const saved = await workoutPlanService.updatePlanWorkoutBenchmark(
        {
          workoutDbId: activeWorkout.workoutDbId,
          workoutDate: activeWorkout.rawDate,
          weekNumber: activeWorkout.weekNumber,
          displayOrder: activeWorkout.displayOrder,
          weekday: activeWorkout.day,
          title: activeWorkout.title,
          workoutType: activeWorkout.workoutType,
          distance: activeWorkout.distanceMeters
            ?? (activeWorkout.distance ? parseFloat(activeWorkout.distance) * 1000 : null),
          duration: activeWorkout.estimatedDuration ? parseInt(activeWorkout.estimatedDuration, 10) * 60 : null,
          notes: activeWorkout.notes,
          segments: activeWorkout.segments,
        },
        nextState
      );
      if (!saved) {
        throw new Error('The benchmark change could not be saved. Please try again.');
      }

      if (saved.id) dbId = saved.id;
      if (assignment) {
        assignment.workoutDbId = dbId;
        await PlanBenchmarkStore.setAssignment(workoutKey, assignment);
      } else {
        await PlanBenchmarkStore.removeAssignment(workoutKey, dbId);
      }

      setActiveWorkout((prev) => prev ? {
        ...prev,
        isBenchmark: nextState,
        benchmarkTitle: nextState ? prev.title : undefined,
        benchmarkType: nextState ? 'plan' : undefined,
        workoutDbId: dbId || prev.workoutDbId,
      } : prev);
      onUpdateBenchmark?.(activeWorkout.id, nextState, assignment, dbId);

      Alert.alert(
        nextState ? 'Marked as Benchmark' : 'Benchmark Removed',
        nextState
          ? `"${activeWorkout.title || 'Workout'}" is now set as a Benchmark Workout in Statistics.`
          : `"${activeWorkout.title || 'Workout'}" removed from Benchmark Workouts in Statistics.`
      );
    } catch (err) {
      console.warn('[WorkoutModal] Failed to persist benchmark change:', err);
      const message = err instanceof Error
        ? err.message
        : 'Unable to update this benchmark. Please try again.';
      Alert.alert('Unable to update benchmark', message);
    } finally {
      setIsSavingBenchmark(false);
    }
  };

  const handleToggleBenchmark = () => {
    if (!activeWorkout || activeWorkout.isRest || isSavingBenchmark) return;
    const nextState = !activeWorkout.isBenchmark;
    Alert.alert(
      nextState ? 'Mark as Benchmark?' : 'Remove Benchmark?',
      nextState
        ? `Add "${activeWorkout.title || 'Workout'}" to Benchmark Workouts?`
        : `Remove "${activeWorkout.title || 'Workout'}" from Benchmark Workouts?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: nextState ? 'Mark as Benchmark' : 'Remove Benchmark',
          style: nextState ? 'default' : 'destructive',
          onPress: () => { void saveBenchmark(nextState); },
        },
      ],
    );
  };

  const workoutLabel = `${activeWorkout.workoutType} ${activeWorkout.title}`.toLowerCase().replace(/[-_]/g, ' ');
  const supportsMetronomeSetup = !activeWorkout.isRest
    && (workoutLabel.includes('easy run') || workoutLabel.includes('long run'));

  const launchRun = () => {
    if (metronomeEnabled && (!pauseSettingsLoaded || !voiceAlertsEnabled)) {
      Alert.alert(
        'Voice Coach required',
        'Enable Voice Coach in Settings before using the metronome.',
      );
      return;
    }

    setRunSetupVisible(false);
    if (presentation === 'modal') onClose();
    const metronomeParams = metronomeEnabled
      ? { metronomeEnabled: 'true', metronomeBpm: String(selectedMetronomeBpm) }
      : {};
    const hasSegments = Array.isArray(activeWorkout.segments) && activeWorkout.segments.length > 0;
    if (hasSegments) {
      const planSteps = buildPlanFromPlanSegments(
        activeWorkout.segments,
        activeWorkout.title || 'Planned Run'
      );
      if (planSteps.length > 0) {
        router.push({
          pathname: '/(app)/screens/map',
          params: {
            workoutTitle: activeWorkout.isBenchmark
              ? `${activeWorkout.title} (Benchmark)`
              : activeWorkout.title,
            workoutPlan: JSON.stringify(planSteps),
            ...metronomeParams,
            ...(assignedRoute ? { assignedRoute: JSON.stringify(assignedRoute) } : {}),
          },
        });
        return;
      }
    }

    router.push({
      pathname: '/(app)/run',
      params: {
        workoutId: activeWorkout.id,
        workoutTitle: activeWorkout.isBenchmark
          ? `${activeWorkout.title} (Benchmark)`
          : activeWorkout.title,
        workoutType: activeWorkout.isBenchmark ? 'Benchmark' : activeWorkout.workoutType,
        workoutDuration: activeWorkout.estimatedDuration,
        workoutDistance: activeWorkout.distance,
        workoutPace: activeWorkout.targetPace,
        ...metronomeParams,
        ...(assignedRoute ? { assignedRoute: JSON.stringify(assignedRoute) } : {}),
      },
    });
  };

  const handleStartRun = () => {
    if (supportsMetronomeSetup) {
      setMetronomeEnabled(false);
      setSelectedMetronomeBpm(170);
      setRunSetupVisible(true);
      return;
    }

    launchRun();
  };

  const handleMetronomeToggle = (enabled: boolean) => {
    if (enabled && (!pauseSettingsLoaded || !voiceAlertsEnabled)) {
      Alert.alert(
        'Voice Coach required',
        'Enable Voice Coach in Settings before using the metronome.',
      );
      return;
    }
    setMetronomeEnabled(enabled);
  };

  const runSetupOverlay = runSetupVisible ? (
    <View style={styles.setupOverlay}>
      <TouchableOpacity
        style={styles.setupBackdrop}
        onPress={() => setRunSetupVisible(false)}
        activeOpacity={1}
        accessibilityRole="button"
        accessibilityLabel="Close run setup"
      />
      <View style={[styles.setupSheet, { backgroundColor: colors.background, borderColor: colors.border }]}>
        <View style={styles.setupHeader}>
          <TouchableOpacity
            onPress={() => setRunSetupVisible(false)}
            style={styles.setupHeaderButton}
            accessibilityRole="button"
          >
            <Text style={[styles.setupHeaderButtonText, { color: colors.textSecondary }]}>Cancel</Text>
          </TouchableOpacity>
          <Text style={[styles.setupTitle, { color: colors.text }]}>Run Setup</Text>
          <TouchableOpacity
            onPress={launchRun}
            style={[styles.setupHeaderButton, styles.setupStartButton, { backgroundColor: colors.primary }]}
            accessibilityRole="button"
          >
            <Text style={[styles.setupStartButtonText, { color: colors.primaryText }]}>Start Workout</Text>
          </TouchableOpacity>
        </View>

        <View style={[styles.metronomeCard, { backgroundColor: colors.surfaceRaised }]}>
          <View style={styles.metronomeToggleRow}>
            <Text style={[styles.metronomeLabel, { color: colors.text }]}>Metronome</Text>
            <Switch
              value={metronomeEnabled}
              onValueChange={handleMetronomeToggle}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor="#FFFFFF"
              accessibilityLabel="Metronome"
            />
          </View>
          <Text style={[styles.metronomeHelper, { color: colors.textSecondary }]}>
            {pauseSettingsLoaded && voiceAlertsEnabled
              ? 'The metronome can run alongside Voice Coach.'
              : 'Enable Voice Coach in Settings to use the metronome.'}
          </Text>
        </View>

        {metronomeEnabled && (
          <View style={styles.bpmSection}>
            <Text style={[styles.bpmTitle, { color: colors.textSecondary }]}>Beats per minute</Text>
            <View style={[styles.bpmOptions, { backgroundColor: colors.surfaceRaised }]}>
              {METRONOME_BPM_OPTIONS.map((bpm, index) => (
                <TouchableOpacity
                  key={bpm}
                  style={[
                    styles.bpmOption,
                    index < METRONOME_BPM_OPTIONS.length - 1 && { borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth },
                  ]}
                  onPress={() => setSelectedMetronomeBpm(bpm)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: selectedMetronomeBpm === bpm }}
                >
                  <Text style={[styles.bpmOptionText, { color: colors.text }]}>{bpm} BPM</Text>
                  {selectedMetronomeBpm === bpm && (
                    <Ionicons name="checkmark" size={22} color={colors.primary} />
                  )}
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}
      </View>
    </View>
  ) : null;

  const content = (
    <ScrollView style={styles.fullScreen} showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
      <Text style={[styles.caption, { color: colors.textSecondary }]}>Workout Details</Text>
      <View style={styles.headerRow}>
        <View style={styles.titleBlock}>
          <Text style={[styles.title, { color: colors.text }]}>{activeWorkout.title}</Text>
          <Text style={[styles.type, { color: colors.primary }]}>{activeWorkout.workoutType}</Text>
        </View>
        <TouchableOpacity
          onPress={onClose}
          style={[styles.closeButton, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}
          accessibilityRole="button"
          accessibilityLabel="Close workout details"
        >
          <Ionicons name="close" size={24} color={colors.text} />
        </TouchableOpacity>
      </View>

      {/* Benchmark Banner or Set Benchmark Button (Only on active Run days, NOT on Rest days) */}
      {/* Benchmark Action Button / Status (Only on active Run days, NOT on Rest days) */}
      {!activeWorkout.isRest && (
        <View style={styles.benchmarkSection}>
          <TouchableOpacity
            style={[
              styles.benchmarkToggleButton,
              { backgroundColor: colors.surfaceRaised, borderColor: colors.border },
              activeWorkout.isBenchmark && styles.benchmarkToggleButtonActive,
            ]}
            onPress={handleToggleBenchmark}
            disabled={isSavingBenchmark}
            activeOpacity={0.8}
            accessibilityLabel={activeWorkout.isBenchmark ? 'Remove benchmark' : 'Mark as benchmark'}
          >
            <View
              style={[
                styles.benchmarkToggleIconWrap,
                activeWorkout.isBenchmark && styles.benchmarkToggleIconWrapActive,
              ]}
            >
              <BenchmarkBadgeIcon
                size={20}
                color={activeWorkout.isBenchmark ? '#0F172A' : '#F59E0B'}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text
                style={[
                  styles.benchmarkToggleTitle,
                  { color: colors.text },
                  activeWorkout.isBenchmark && styles.benchmarkToggleTitleActive,
                ]}
              >
                {isSavingBenchmark
                  ? 'Saving benchmark...'
                  : activeWorkout.isBenchmark
                  ? 'Benchmark Workout Active'
                  : 'Mark as Benchmark Workout'}
              </Text>
              <Text style={[styles.benchmarkToggleSub, { color: colors.textSecondary }]}>
                {activeWorkout.isBenchmark
                  ? 'Tap to remove this workout from Benchmark list in Statistics'
                  : `Tap to mark "${activeWorkout.title}" as benchmark in Statistics`}
              </Text>
            </View>
            <Ionicons
              name={activeWorkout.isBenchmark ? 'checkmark-circle' : 'add-circle-outline'}
              size={22}
              color={activeWorkout.isBenchmark ? '#F59E0B' : colors.primary}
            />
          </TouchableOpacity>
        </View>
      )}

      <View style={styles.summaryGrid}>
        <SummaryMetric label="Distance" value={activeWorkout.distance} />
        <SummaryMetric label="Duration" value={activeWorkout.estimatedDuration} />
        <SummaryMetric label="Target Pace" value={activeWorkout.targetPace} />
      </View>

      <Text style={[styles.segmentsHeading, { color: colors.text }]}>Segments</Text>
      <SegmentGroup
        title="WARM-UP"
        segments={activeWorkout.segments.filter((segment) => isSegmentType(segment, 'warmup'))}
        fallback={activeWorkout.warmUp}
        fallbackLabel="Easy warmup"
      />
      <SegmentGroup
        title="SESSION"
        accent
        segments={activeWorkout.segments.filter(
          (segment) => !isSegmentType(segment, 'warmup') && !isSegmentType(segment, 'cooldown')
        )}
        fallbackSegments={activeWorkout.steps}
        fallbackLabel="Workout interval"
      />
      <SegmentGroup
        title="COOL DOWN"
        segments={activeWorkout.segments.filter((segment) => isSegmentType(segment, 'cooldown'))}
        fallback={activeWorkout.coolDown}
        fallbackLabel="Cooldown"
      />

      <DetailSection label="Description" text={activeWorkout.description} />
      <DetailSection label="Instructions" text={activeWorkout.instructions} />

      <Text style={[styles.sectionLabel, styles.statsTitle, { color: colors.text, borderTopColor: colors.border }]}>Stats</Text>
      <View style={styles.statsRow}>
        <Stat label="Est Calories" value={activeWorkout.estimatedCalories} />
        <Stat label="Duration" value={activeWorkout.estimatedDuration} />
      </View>
      <View style={styles.statsRow}>
        <Stat label="Target Pace" value={activeWorkout.targetPace} />
        <Stat label="Distance" value={activeWorkout.distance} />
        <Stat label="Notes" value={activeWorkout.notes} />
      </View>

      {!activeWorkout.isRest && activeWorkout.workoutDbId ? (
        <View style={styles.routeActions}>
          {assignedRoute ? (
            <TouchableOpacity
              style={[styles.assignedRouteButton, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}
              onPress={() => {
                onClose();
                router.push({ pathname: '/custom-workout/route-detail', params: { route: JSON.stringify(assignedRoute) } });
              }}
              activeOpacity={0.85}
            >
              <Ionicons name="checkmark-circle" size={19} color={colors.primary} />
              <Text style={[styles.assignedRouteText, { color: colors.text }]}>
                Route assigned · {(Number(assignedRoute.distance || 0) / 1000).toFixed(2)} km
              </Text>
              <Ionicons name="chevron-forward" size={20} color={colors.primary} />
            </TouchableOpacity>
          ) : null}
          <View>
            <TouchableOpacity
              style={[
                styles.suggestedRoutesButton,
                suggestedRoutesDisabled && styles.suggestedRoutesButtonDisabled,
                { backgroundColor: colors.surfaceRaised, borderColor: colors.border },
              ]}
              onPress={() => {
                const workoutId = activeWorkout.workoutDbId;
                if (!workoutId) {
                  Alert.alert('Routes unavailable', 'This workout is not linked to a saved plan workout.');
                  return;
                }
                if (presentation === 'modal') onClose();
                router.push({
                  pathname: '/(app)/custom-workout/suggested-routes',
                  params: { workoutId: String(workoutId) },
                });
              }}
              disabled={suggestedRoutesDisabled}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityState={{ disabled: suggestedRoutesDisabled }}
              accessibilityHint={suggestedRoutesHint}
            >
              {routeAvailabilityStatus === 'loading'
                ? <ActivityIndicator size="small" color={colors.textSecondary} />
                : <Ionicons name="map-outline" size={19} color={suggestedRoutesDisabled ? colors.textTertiary : colors.primary} />}
              <Text style={[
                styles.suggestedRoutesText,
                { color: suggestedRoutesDisabled ? colors.textTertiary : colors.primary },
              ]}>
                {routeAvailabilityStatus === 'loading' ? 'Checking routes...' : 'Suggested Routes'}
              </Text>
              {routeAvailabilityStatus !== 'loading' && (
                <Ionicons
                  name="chevron-forward"
                  size={20}
                  color={suggestedRoutesDisabled ? colors.textTertiary : colors.primary}
                />
              )}
            </TouchableOpacity>
            {suggestedRoutesHint && (
              <Text style={[styles.suggestedRoutesHint, { color: colors.textSecondary }]}>
                {suggestedRoutesHint}
              </Text>
            )}
          </View>
        </View>
      ) : null}

      {!activeWorkout.isRest && (
        <TouchableOpacity
          style={[{ backgroundColor: activeWorkout.isBenchmark ? '#F59E0B' : colors.primary }, styles.startButton]}
          onPress={handleStartRun}
          activeOpacity={0.85}
        >
          <View style={styles.startButtonContent}>
            {activeWorkout.isBenchmark ? (
              <BenchmarkBadgeIcon size={19} color="#0F172A" style={{ marginRight: 6 }} />
            ) : (
              <Ionicons name="play" size={18} color={colors.primaryText} />
            )}
            <Text style={[styles.startButtonText, { color: activeWorkout.isBenchmark ? '#0F172A' : colors.primaryText }]}>
              {activeWorkout.isBenchmark
                ? `Start Benchmark: ${activeWorkout.title || 'Run'}`
                : 'Start Run'}
            </Text>
          </View>
        </TouchableOpacity>
      )}
    </ScrollView>
  );

  if (presentation === 'page') {
    const pageIcon = getWorkoutPageIcon(activeWorkout);
    const pageSegmentRows = getPageSegmentRows(activeWorkout.segments, activeWorkout.steps);

    return (
      <SafeAreaView edges={['top', 'bottom']} style={[styles.fullScreen, { backgroundColor: colors.background }]}>
        <ScrollView
          style={styles.fullScreen}
          contentContainerStyle={[
            styles.pageContent,
            {
              paddingHorizontal: compactPage ? 16 : 20,
              paddingTop: compactPage ? 8 : 14,
              paddingBottom: compactPage ? 8 : 14,
            },
          ]}
          showsVerticalScrollIndicator
        >
          <View style={styles.pageMain}>
            <View>
              <Text style={[styles.caption, styles.pageCaption, { color: colors.textSecondary }]}>Workout Details</Text>
              <View style={styles.headerRow}>
                <View style={[styles.pageWorkoutIcon, { backgroundColor: colors.surfaceRaised }]}>
                  <Ionicons name={pageIcon.name} size={28} color={pageIcon.color} />
                </View>
                <View style={styles.titleBlock}>
                  <Text style={[styles.title, compactPage && styles.pageTitleCompact, { color: colors.text }]}>{activeWorkout.title}</Text>
                  <Text style={[styles.type, { color: colors.primary }]}>{activeWorkout.workoutType}</Text>
                </View>
                <TouchableOpacity
                  onPress={onClose}
                  style={[styles.closeButton, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}
                  accessibilityRole="button"
                  accessibilityLabel="Close workout details"
                >
                  <Ionicons name="close" size={24} color={colors.text} />
                </TouchableOpacity>
              </View>
            </View>

            {activeWorkout.isRest ? (
              <View style={[styles.restMessageCard, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}>
                <Text style={[styles.restMessageTitle, { color: colors.text }]}>Take a rest today</Text>
                <Text style={[styles.sectionText, { color: colors.textSecondary }]}>
                  Recover today, then do your best on your next workout day.
                </Text>
              </View>
            ) : (
              <>
              <TouchableOpacity
                style={[
                  styles.pageBenchmarkButton,
                  compactPage && styles.pageBenchmarkButtonCompact,
                  { backgroundColor: colors.surfaceRaised, borderColor: colors.border },
                  activeWorkout.isBenchmark && styles.benchmarkToggleButtonActive,
                ]}
                onPress={handleToggleBenchmark}
                disabled={isSavingBenchmark}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={activeWorkout.isBenchmark ? 'Remove benchmark' : 'Mark as benchmark'}
              >
                <View style={[styles.benchmarkToggleIconWrap, compactPage && styles.pageBenchmarkIconCompact, activeWorkout.isBenchmark && styles.benchmarkToggleIconWrapActive]}>
                  <BenchmarkBadgeIcon size={compactPage ? 17 : 20} color={activeWorkout.isBenchmark ? '#0F172A' : '#F59E0B'} />
                </View>
                <View style={styles.pageBenchmarkCopy}>
                  <Text style={[styles.benchmarkToggleTitle, { color: colors.text }]} numberOfLines={1}>
                    {isSavingBenchmark ? 'Saving benchmark...' : activeWorkout.isBenchmark ? 'Benchmark Workout Active' : 'Mark as Benchmark Workout'}
                  </Text>
                  <Text style={[styles.benchmarkToggleSub, { color: colors.textSecondary }]}>
                    {activeWorkout.isBenchmark
                      ? 'Tap to remove this workout from Benchmark list in Statistics'
                      : `Tap to mark "${activeWorkout.title}" as benchmark in Statistics`}
                  </Text>
                </View>
                <Ionicons name={activeWorkout.isBenchmark ? 'checkmark-circle' : 'add-circle-outline'} size={22} color={activeWorkout.isBenchmark ? '#F59E0B' : colors.primary} />
              </TouchableOpacity>

            <View style={[styles.pageSummaryGrid, compactPage && styles.pageSummaryGridCompact]}>
              <View style={styles.pageSummaryRow}>
                <SummaryMetric pageLayout label="Distance" value={activeWorkout.distance} />
                <SummaryMetric pageLayout label="Duration" value={activeWorkout.estimatedDuration} />
              </View>
              <View style={styles.pageSummaryRow}>
                <SummaryMetric pageLayout label="Target Pace" value={activeWorkout.targetPace} />
              </View>
            </View>

            {pageSegmentRows.length > 0 && (
              <View style={styles.pageInfoBlock}>
                <Text style={[styles.pageSectionTitle, { color: colors.text }]}>Segments</Text>
                <View style={styles.pageSegmentsList}>
                  {pageSegmentRows.map((row) => {
                    if (row.isRepeatLoop) {
                      return (
                        <View key={row.key} style={styles.timelineStepRow}>
                          <View style={styles.timelineRail}>
                            <View
                              style={[
                                styles.timelineIconCircle,
                                {
                                  backgroundColor: 'rgba(16, 185, 129, 0.14)',
                                  borderColor: 'rgba(16, 185, 129, 0.45)',
                                },
                              ]}
                            >
                              <Feather name="repeat" size={16} color="#10B981" />
                            </View>
                            <View
                              style={[
                                styles.timelineConnector,
                                { backgroundColor: 'rgba(16, 185, 129, 0.35)' },
                              ]}
                            />
                          </View>

                          <View
                            style={[
                              styles.repeatLoopBox,
                              {
                                flex: 1,
                                backgroundColor: isDark ? '#0C1912' : colors.surfaceRaised,
                                borderColor: isDark ? 'rgba(16, 185, 129, 0.28)' : 'rgba(16, 185, 129, 0.35)',
                              },
                            ]}
                          >
                            {/* Repeat Loop Header */}
                            <View style={styles.repeatLoopHeaderRow}>
                              <View style={styles.repeatLoopHeaderLeft}>
                                <Text style={styles.repeatLoopTitle}>REPEAT LOOP</Text>
                                <View
                                  style={[
                                    styles.repeatCountPill,
                                    {
                                      backgroundColor: isDark ? 'rgba(16, 185, 129, 0.12)' : 'rgba(16, 185, 129, 0.14)',
                                      borderColor: isDark ? 'rgba(16, 185, 129, 0.42)' : 'rgba(16, 185, 129, 0.5)',
                                    },
                                  ]}
                                >
                                  <Text style={[styles.repeatCountText, { color: colors.text }]}>
                                    {row.repeatCount}x
                                  </Text>
                                </View>
                              </View>
                            </View>

                            {/* Effort Inner Card */}
                            <View
                              style={[
                                styles.repeatInnerCard,
                                {
                                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.025)' : colors.surface,
                                  borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : colors.border,
                                },
                              ]}
                            >
                              <View style={styles.repeatInnerTopRow}>
                                <View style={styles.effortBadgePill}>
                                  <Text style={styles.effortBadgeText}>Effort</Text>
                                </View>
                                <Text style={[styles.repeatInnerPrimary, { color: colors.text }]} numberOfLines={1}>
                                  {row.effortPrimary}
                                </Text>
                              </View>
                              <Text style={styles.repeatInnerMeta} numberOfLines={2}>
                                <Text style={{ color: colors.text, fontWeight: '700' }}>{row.effortMeta}</Text>
                                {row.pace ? (
                                  <Text style={{ color: '#10B981', fontWeight: '600' }}>
                                    {'  •  '}{row.pace}
                                  </Text>
                                ) : null}
                              </Text>
                            </View>

                            {/* Rest Inner Card */}
                            {row.recovery ? (
                              <View
                                style={[
                                  styles.repeatInnerCard,
                                  {
                                    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.025)' : colors.surface,
                                    borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : colors.border,
                                  },
                                ]}
                              >
                                <View style={styles.repeatInnerTopRow}>
                                  <View style={[styles.restBadgePill, { borderColor: isDark ? 'rgba(142, 142, 147, 0.35)' : colors.border }]}>
                                    <Text style={[styles.restBadgeText, { color: isDark ? '#D1D5DB' : colors.textSecondary }]}>Rest</Text>
                                  </View>
                                  <Text style={[styles.repeatInnerPrimary, { color: colors.text }]} numberOfLines={1}>
                                    {row.recovery}
                                  </Text>
                                </View>
                                <Text style={styles.repeatInnerMeta} numberOfLines={1}>
                                  <Text style={{ color: colors.text, fontWeight: '700' }}>Recovery</Text>
                                  <Text style={{ color: '#10B981', fontWeight: '600' }}>
                                    {'  •  Walk / Jog'}
                                  </Text>
                                </Text>
                              </View>
                            ) : null}

                            {row.recovery ? (
                              <Text style={[styles.finishOnLastHint, { color: colors.textSecondary }]}>
                                Finish on last effort
                              </Text>
                            ) : null}
                          </View>
                        </View>
                      );
                    }

                    const badgeColor = row.category === 'warmup'
                      ? '#FF453A'
                      : row.category === 'cooldown'
                        ? '#0A84FF'
                        : '#10B981';
                    const silhouetteType: 'warmup' | 'run' | 'cooldown' = row.category || 'run';

                    return (
                      <View key={row.key} style={styles.timelineStepRow}>
                        <View style={styles.timelineRail}>
                          <View
                            style={[
                              styles.timelineIconCircle,
                              {
                                backgroundColor: `${badgeColor}1A`,
                                borderColor: `${badgeColor}55`,
                              },
                            ]}
                          >
                            <StepSilhouette type={silhouetteType} size={18} color={badgeColor} />
                          </View>
                          <View
                            style={[
                              styles.timelineConnector,
                              { backgroundColor: isDark ? 'rgba(255, 255, 255, 0.12)' : colors.border },
                            ]}
                          />
                        </View>

                        <View
                          style={[
                            styles.timelineStepCard,
                            {
                              backgroundColor: isDark ? 'rgba(255, 255, 255, 0.025)' : colors.surface,
                              borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : colors.border,
                            },
                          ]}
                        >
                          <View style={styles.repeatInnerTopRow}>
                            <View
                              style={[
                                styles.timelineTypePill,
                                {
                                  backgroundColor: `${badgeColor}1E`,
                                  borderColor: `${badgeColor}55`,
                                },
                              ]}
                            >
                              <Text style={[styles.timelineTypePillText, { color: badgeColor }]}>{row.label}</Text>
                            </View>
                            <Text style={[styles.repeatInnerPrimary, { color: colors.text }]} numberOfLines={2}>
                              {row.title}
                            </Text>
                          </View>

                          {(row.recovery || row.note) ? (
                            <View style={styles.pageSegmentMeta}>
                              {row.recovery ? (
                                <>
                                  <Ionicons name="time-outline" size={13} color={colors.textSecondary} />
                                  <Text style={[styles.pageSegmentSubtitle, { color: colors.textSecondary }]}>
                                    {row.recovery} recovery
                                  </Text>
                                </>
                              ) : null}
                              {row.recovery && row.note ? (
                                <View style={[styles.pageSegmentMetaDivider, { backgroundColor: colors.border }]} />
                              ) : null}
                              {row.note ? (
                                <Text style={[styles.pageSegmentSubtitle, styles.pageSegmentNote, { color: colors.textSecondary }]}>
                                  {row.note}
                                </Text>
                              ) : null}
                            </View>
                          ) : null}
                        </View>
                      </View>
                    );
                  })}
                </View>
              </View>
            )}

            {!!activeWorkout.description && (
              <View style={styles.pageInfoBlock}>
                <Text style={[styles.pageSectionTitle, { color: colors.text }]}>Description</Text>
                <Text style={[styles.sectionText, { color: colors.textSecondary }]}>
                  {activeWorkout.description}
                </Text>
              </View>
            )}

            {!!activeWorkout.instructions && (
              <View style={styles.pageInfoBlock}>
                <Text style={[styles.pageSectionTitle, { color: colors.text }]}>Instructions</Text>
                <Text style={[styles.sectionText, { color: colors.textSecondary }]}>
                  {activeWorkout.instructions}
                </Text>
              </View>
            )}
              </>
            )}
          </View>

          <View style={styles.pageActions}>
            {!activeWorkout.isRest && activeWorkout.workoutDbId ? (
              <View>
                <TouchableOpacity
                  style={[
                    styles.suggestedRoutesButton,
                    styles.pageActionButton,
                    suggestedRoutesDisabled && styles.suggestedRoutesButtonDisabled,
                    { backgroundColor: colors.surfaceRaised, borderColor: colors.border },
                  ]}
                  onPress={() => {
                    router.push({
                      pathname: '/(app)/custom-workout/suggested-routes',
                      params: { workoutId: String(activeWorkout.workoutDbId) },
                    });
                  }}
                  disabled={suggestedRoutesDisabled}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: suggestedRoutesDisabled }}
                  accessibilityHint={suggestedRoutesHint}
                >
                  {routeAvailabilityStatus === 'loading'
                    ? <ActivityIndicator size="small" color={colors.textSecondary} />
                    : <Ionicons name="map-outline" size={19} color={suggestedRoutesDisabled ? colors.textTertiary : colors.primary} />}
                  <Text style={[
                    styles.suggestedRoutesText,
                    { color: suggestedRoutesDisabled ? colors.textTertiary : colors.primary },
                  ]}>
                    {routeAvailabilityStatus === 'loading' ? 'Checking routes...' : 'Suggested Routes'}
                  </Text>
                  {routeAvailabilityStatus !== 'loading' && (
                    <Ionicons
                      name="chevron-forward"
                      size={20}
                      color={suggestedRoutesDisabled ? colors.textTertiary : colors.primary}
                    />
                  )}
                </TouchableOpacity>
                {suggestedRoutesHint && (
                  <Text style={[styles.suggestedRoutesHint, { color: colors.textSecondary }]}>
                    {suggestedRoutesHint}
                  </Text>
                )}
              </View>
            ) : null}
            {!activeWorkout.isRest && (
              <TouchableOpacity
                style={[styles.startButton, styles.pageActionButton, { backgroundColor: activeWorkout.isBenchmark ? '#F59E0B' : colors.primary }]}
                onPress={handleStartRun}
                activeOpacity={0.85}
              >
                <View style={styles.startButtonContent}>
                  {activeWorkout.isBenchmark
                    ? <BenchmarkBadgeIcon size={19} color="#0F172A" style={{ marginRight: 6 }} />
                    : <Ionicons name="play" size={18} color={colors.primaryText} />}
                  <Text style={[styles.startButtonText, { color: activeWorkout.isBenchmark ? '#0F172A' : colors.primaryText }]}>
                    {activeWorkout.isBenchmark ? `Start Benchmark: ${activeWorkout.title || 'Run'}` : 'Start Run'}
                  </Text>
                </View>
              </TouchableOpacity>
            )}
          </View>
        </ScrollView>
        {runSetupOverlay}
      </SafeAreaView>
    );
  }

  return (
    <Modal
      transparent={false}
      visible={visible || (rendered && !reduceMotion)}
      animationType="none"
      onRequestClose={onClose}
    >
      <SafeAreaView edges={['top', 'bottom']} style={[styles.fullScreen, { backgroundColor: colors.background }]}>
        <Animated.View style={[styles.fullScreen, { opacity, transform: [{ translateY }] }]}>
          <View style={[styles.modalCard, styles.fullScreenCard, { backgroundColor: colors.background, borderColor: colors.border }]}>
              {content}
          </View>
        </Animated.View>
        {runSetupOverlay}
      </SafeAreaView>
    </Modal>
  );
}

function DetailSection({ label, text }: { label: string; text: string }) {
  const { colors, isDark } = useTheme();
  return text ? (
    <>
      <Text style={[styles.sectionLabel, { color: colors.text }]}>{label}</Text>
      <Text style={[styles.sectionText, { color: colors.textSecondary }]}>{text}</Text>
    </>
  ) : null;
}

function SummaryMetric({ label, value, pageLayout = false }: { label: string; value: string; pageLayout?: boolean }) {
  const { colors, isDark } = useTheme();
  return (
    <View style={[styles.summaryMetric, pageLayout && styles.pageSummaryMetric, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}>
      <Text style={[styles.summaryLabel, { color: colors.textSecondary }]}>{label}</Text>
      <Text style={[styles.summaryValue, { color: colors.text }]}>{value || '—'}</Text>
    </View>
  );
}

function SegmentGroup({
  title,
  accent = false,
  segments = [],
  fallback,
  fallbackSegments = [],
  fallbackLabel,
}: {
  title: string;
  accent?: boolean;
  segments?: WorkoutSegment[];
  fallback?: string;
  fallbackSegments?: string[];
  fallbackLabel: string;
}) {
  const { colors, isDark } = useTheme();
  const rows = segments.length
    ? segments
    : fallbackSegments.map((step, index) => ({
        order: index + 1,
        type: 'session',
        repeats: 1,
        distance: '',
        duration: '',
        pace: '',
        rest: '',
        notes: step,
      }));
  if (!rows.length && !fallback) return null;
  return (
    <View style={styles.segmentGroup}>
      <Text style={[styles.segmentHeader, {
        backgroundColor: accent ? colors.selected : colors.surfaceRaised,
        color: accent ? colors.primary : colors.textSecondary,
      }]}>{title}</Text>
      {rows.length ? (
        rows.map((segment, index) => (
          <View key={`${title}-${segment.order}-${index}`} style={[styles.segmentItem, { backgroundColor: colors.surfaceRaised, borderTopColor: colors.border }]}>
            <Text style={[styles.segmentIndex, { color: colors.primary }]}>{accent ? index + 1 : '•'}</Text>
            <View style={styles.segmentCopy}>
              <Text style={[styles.segmentTitle, { color: colors.text }]}>
                {segmentTitle(segment) || segment.notes || 'Workout'}
              </Text>
              <Text style={[styles.segmentSubtitle, { color: colors.textSecondary }]}>{segmentSubtitle(segment, fallbackLabel)}</Text>
            </View>
            <View style={styles.runTag}>
              <Ionicons name="walk" size={14} color={colors.primary} />
              <Text style={[styles.runTagText, { color: colors.primary }]}>RUN</Text>
            </View>
          </View>
        ))
      ) : (
        <View style={[styles.segmentItem, { backgroundColor: colors.surfaceRaised, borderTopColor: colors.border }]}>
          <Text style={[styles.segmentIndex, { color: colors.primary }]}>•</Text>
          <View style={styles.segmentCopy}>
            <Text style={[styles.segmentTitle, { color: colors.text }]}>{fallback}</Text>
            <Text style={[styles.segmentSubtitle, { color: colors.textSecondary }]}>{fallbackLabel}</Text>
          </View>
          <View style={styles.runTag}>
            <Ionicons name="walk" size={14} color={colors.primary} />
            <Text style={[styles.runTagText, { color: colors.primary }]}>RUN</Text>
          </View>
        </View>
      )}
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const { colors, isDark } = useTheme();
  return value ? (
    <View style={styles.stat}>
      <Text style={[styles.statLabel, { color: colors.textSecondary }]}>{label}</Text>
      <Text style={[styles.statValue, { color: colors.text }]}>{value}</Text>
    </View>
  ) : null;
}

const styles = StyleSheet.create({
  fullScreen: { flex: 1 },
  setupOverlay: { ...StyleSheet.absoluteFill, justifyContent: 'flex-end' },
  setupBackdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0, 0, 0, 0.62)' },
  setupSheet: {
    borderWidth: 1,
    borderRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 28,
    maxHeight: '82%',
    gap: 20,
  },
  setupHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  setupHeaderButton: { minHeight: 42, justifyContent: 'center', paddingHorizontal: 8 },
  setupHeaderButtonText: { fontSize: 16, fontWeight: '600' },
  setupTitle: { fontSize: 17, fontWeight: '700' },
  setupStartButton: { borderRadius: 22, paddingHorizontal: 16 },
  setupStartButtonText: { fontSize: 15, fontWeight: '700' },
  metronomeCard: { borderRadius: 20, paddingHorizontal: 16, paddingVertical: 14 },
  metronomeToggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  metronomeLabel: { fontSize: 16, fontWeight: '600' },
  metronomeHelper: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(128, 128, 128, 0.35)', marginTop: 10, paddingTop: 12, fontSize: 13, lineHeight: 19 },
  bpmSection: { gap: 10 },
  bpmTitle: { fontSize: 15, fontWeight: '700', paddingHorizontal: 4 },
  bpmOptions: { borderRadius: 20, overflow: 'hidden', paddingHorizontal: 16 },
  bpmOption: { minHeight: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  bpmOptionText: { fontSize: 16 },
  pageContent: { flexGrow: 1, justifyContent: 'space-between' },
  pageMain: { gap: 14 },
  pageCaption: { marginBottom: 4 },
  pageTitleCompact: { fontSize: 24, lineHeight: 29 },
  pageWorkoutIcon: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  restMessageCard: { minHeight: 132, justifyContent: 'center', gap: 8, padding: 18, borderRadius: 16, borderWidth: 1 },
  restMessageTitle: { fontSize: 18, fontWeight: '700' },
  pageBenchmarkButton: { minHeight: 74, flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 14, padding: 12, borderWidth: 1 },
  pageBenchmarkButtonCompact: { minHeight: 54, paddingVertical: 8 },
  pageBenchmarkIconCompact: { width: 34, height: 34 },
  pageBenchmarkCopy: { flex: 1, minWidth: 0 },
  pageSummaryGrid: { gap: 8 },
  pageSummaryGridCompact: { gap: 7 },
  pageSummaryRow: { flexDirection: 'row', gap: 8 },
  pageSummaryMetric: { flex: 1, width: 'auto', minHeight: 54 },
  pageInfoBlock: { gap: 4 },
  pageSegmentsList: { gap: 12 },
  timelineStepRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 12,
  },
  timelineRail: {
    width: 36,
    alignItems: 'center',
    paddingTop: 6,
  },
  timelineIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timelineConnector: {
    width: 2,
    flex: 1,
    minHeight: 16,
    marginTop: 6,
    borderRadius: 1,
  },
  timelineStepCard: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
  },
  timelineTypePill: {
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  timelineTypePillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  pageSegmentRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 12, borderWidth: 1 },
  pageSegmentBadge: { minWidth: 54, minHeight: 28, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6, borderRadius: 8 },
  pageSegmentLabel: { fontSize: 11, fontWeight: '700', textAlign: 'center' },
  pageSegmentCopy: { flex: 1, minWidth: 0, justifyContent: 'center', gap: 2 },
  pageSegmentTitle: { fontSize: 13, lineHeight: 18, fontWeight: '700' },
  pageSegmentMeta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 4, rowGap: 2 },
  pageSegmentMetaDivider: { width: 3, height: 3, borderRadius: 2, marginHorizontal: 2 },
  pageSegmentSubtitle: { fontSize: 11, lineHeight: 14 },
  pageSegmentNote: { flexShrink: 1 },
  pageSectionTitle: { fontSize: 15, fontWeight: '700' },
  repeatLoopBox: {
    padding: 14,
    borderRadius: 18,
    borderWidth: 1,
    gap: 10,
  },
  repeatLoopHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  repeatLoopHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  repeatLoopTitle: {
    color: '#10B981',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  repeatCountPill: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  repeatCountText: {
    fontSize: 13,
    fontWeight: '800',
  },
  repeatInnerCard: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
  },
  repeatInnerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  effortBadgePill: {
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(16, 185, 129, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.42)',
  },
  effortBadgeText: {
    color: '#34D399',
    fontSize: 12,
    fontWeight: '700',
  },
  restBadgePill: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(142, 142, 147, 0.14)',
    borderWidth: 1,
  },
  restBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  repeatInnerPrimary: {
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.2,
    flex: 1,
  },
  repeatInnerMeta: {
    fontSize: 13,
  },
  finishOnLastHint: {
    fontSize: 13,
    fontWeight: '600',
    paddingHorizontal: 2,
  },
  pageActions: { gap: 8 },
  pageActionButton: { marginTop: 0 },
  modalCard: {
    borderRadius: 16,
    borderWidth: 1,
    opacity: 1,
    maxHeight: '90%',
    overflow: 'hidden',
    elevation: 12,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.45,
    shadowRadius: 16,
  },
  fullScreenCard: { flex: 1, maxHeight: '100%', borderRadius: 0, borderWidth: 0 },
  scrollContent: { padding: 22, paddingBottom: 26 },
  caption: { fontSize: 12, fontWeight: '700', marginBottom: 8, textTransform: 'uppercase' },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  titleBlock: { flex: 1, flexShrink: 1, minWidth: 0 },
  title: { fontSize: 28, fontWeight: '700', lineHeight: 34 },
  type: { fontSize: 14, fontWeight: '600', marginTop: 4 },
  closeButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 12,
  },
  // Benchmark UI on Run Days
  benchmarkSection: {
    marginHorizontal: 0,
    marginBottom: 14,
  },
  benchmarkToggleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
  },
  benchmarkToggleButtonActive: {
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    borderColor: '#F59E0B',
  },
  benchmarkToggleIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(245, 158, 11, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  benchmarkToggleIconWrapActive: {
    backgroundColor: '#F59E0B',
  },
  benchmarkToggleTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  benchmarkToggleTitleActive: {
    color: '#F59E0B',
  },
  benchmarkToggleSub: {
    fontSize: 12,
    marginTop: 2,
  },
  // Metrics & Stats
  summaryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 18 },
  summaryMetric: { width: '48%', minHeight: 58, borderRadius: 10, borderWidth: 1, padding: 10 },
  summaryLabel: { fontSize: 12 },
  summaryValue: { fontSize: 16, fontWeight: '700', marginTop: 4 },
  segmentsHeading: { fontSize: 16, fontWeight: '700', marginTop: 20, marginBottom: 8 },
  segmentGroup: { marginBottom: 12, borderRadius: 12, overflow: 'hidden' },
  segmentHeader: { fontSize: 12, fontWeight: '800', paddingHorizontal: 12, paddingVertical: 8 },
  segmentItem: { flexDirection: 'row', alignItems: 'center', minHeight: 58, paddingHorizontal: 12, paddingVertical: 10, borderTopWidth: 1 },
  segmentIndex: { width: 24, fontSize: 15, fontWeight: '700' },
  segmentCopy: { flex: 1 },
  segmentTitle: { fontSize: 15, fontWeight: '700' },
  segmentSubtitle: { fontSize: 12, marginTop: 3 },
  runTag: { flexDirection: 'row', alignItems: 'center', gap: 3, marginLeft: 8 },
  runTagText: { fontSize: 11, fontWeight: '800' },
  sectionLabel: { fontSize: 16, fontWeight: '700', marginTop: 17, marginBottom: 5 },
  sectionText: { fontSize: 14, lineHeight: 21 },
  statsTitle: { borderTopWidth: 1, paddingTop: 17 },
  statsRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  routeActions: { gap: 10, marginTop: 18 },
  assignedRouteButton: { minHeight: 52, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  assignedRouteText: { flex: 1, fontSize: 14, fontWeight: '700' },
  suggestedRoutesButton: { minHeight: 52, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  suggestedRoutesButtonDisabled: { opacity: 0.48 },
  suggestedRoutesText: { flex: 1, fontSize: 15, fontWeight: '800' },
  suggestedRoutesHint: { fontSize: 11, lineHeight: 15, marginTop: 4, paddingHorizontal: 4 },
  stat: { flex: 1 },
  statLabel: { fontSize: 12, fontWeight: '600', marginBottom: 4 },
  statValue: { fontSize: 14, lineHeight: 19 },
  startButton: { marginTop: 24, borderRadius: 14, paddingVertical: 15, alignItems: 'center', justifyContent: 'center' },
  startButtonContent: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  startButtonText: { fontSize: 16, fontWeight: '700' },
});
