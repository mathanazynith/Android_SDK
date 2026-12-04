import { Alert } from '@/components/ThemedAlert';
import { Feather, Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    Animated,
    BackHandler,
    Easing,
    FlatList,
    LayoutAnimation,
    Platform,
    RefreshControl,
    StatusBar,
    StyleSheet,
    Text,
    TouchableOpacity,
    Vibration,
    View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Circle, Line, Path } from "react-native-svg";
import BenchmarkBadgeIcon from "../../../components/BenchmarkBadgeIcon";
import ThemedCalendarPicker from "../../../components/common/ThemedCalendarPicker";
import { RunningLoader } from "../../../components/common/RunningLoader";
import { useTheme, type ThemeColors } from "../../../contexts/ThemeContext";
import { getBackendErrorMessage } from "../../../service/api";
import {
    customWorkoutAPI,
    type UserWorkoutResponse
} from "../../../service/customWorkout";
import { BenchmarkStore } from "../../../src/services/benchmarkStore";
import { PRESET_WORKOUTS } from "../../../src/constants/presetWorkouts";
import { useAuth } from "../../../service/auth";
import { getDistanceUnitCode } from "../../../utils/distanceUnit";
import {
    convertDistance,
    convertPace,
    DistanceUnitType,
    formatDuration,
    formatWorkoutDistance,
    formatWorkoutDuration,
    getPaceUnitLabel,
    getTargetPace,
    normalizeUnit,
    parseLocalDate,
    parsePaceToSeconds,
} from "../../../src/utils/workoutCalculations";
import { buildWorkoutExecutionPlan } from "../../../src/utils/workoutPlanBuilder";
import { useCustomWorkout } from "./workout-context";

function CardStepSilhouette({
  type,
  size = 18,
  color,
}: {
  type: "warmup" | "run" | "cooldown";
  size?: number;
  color: string;
}) {
  if (type === "warmup") {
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

  if (type === "run") {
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

type CardBadgeKind = "warmup" | "effort" | "repeat" | "cooldown";

function getWorkoutCardBadges(item: UserWorkoutResponse): CardBadgeKind[] {
  const segs = Array.isArray(item.segments) ? item.segments : [];
  if (segs.length > 0) {
    let hasWarmup = false;
    let hasEffort = false;
    let hasRepeat = false;
    let hasCooldown = false;

    for (const seg of segs) {
      const t = String(seg.segment_type || "").toLowerCase();
      if (t.includes("warm")) {
        hasWarmup = true;
      } else if (t.includes("cool")) {
        hasCooldown = true;
      } else if (t === "rest" || t.includes("recovery")) {
        continue;
      } else {
        const repVal = Number((seg as { repeats?: number; repeat_count?: number }).repeats ?? (seg as { repeat_count?: number }).repeat_count ?? 1);
        const isRepeated = repVal > 1 || Boolean((seg as { group_id?: string | null }).group_id);
        if (isRepeated) hasRepeat = true;
        else hasEffort = true;
      }
    }

    const badges: CardBadgeKind[] = [];
    if (hasWarmup) badges.push("warmup");
    if (hasEffort) badges.push("effort");
    if (hasRepeat) badges.push("repeat");
    if (hasCooldown) badges.push("cooldown");
    if (badges.length > 0) return badges;
  }

  if (item.id < 0) {
    const preset = PRESET_WORKOUTS.find((p) => p.title === item.title) || PRESET_WORKOUTS[-item.id - 100];
    if (preset?.repeats && preset.repeats > 1) return ["repeat"];
  }

  return ["effort"];
}

export default function CustomWorkoutCards() {
  const { loadWorkout, reset } = useCustomWorkout();
  const { colors, isDark } = useTheme();
  const { user } = useAuth();
  const profileUnit: DistanceUnitType = getDistanceUnitCode(user?.profile?.distance_unit) === "mile" ? "mi" : "km";
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const [rawWorkouts, setRawWorkouts] = useState<UserWorkoutResponse[]>([]);
  const [activeTab, setActiveTab] = useState<'all' | 'custom' | 'plan' | 'popular'>('all');

  const PRESET_USER_WORKOUTS = useMemo<UserWorkoutResponse[]>(() => {
    return PRESET_WORKOUTS.map((p, idx) => ({
      id: -100 - idx,
      plan: null,
      template_workout: null,
      is_custom: false,
      week_number: null,
      display_order: idx + 1,
      workout_date: null,
      weekday: null,
      workout_type: p.workoutType,
      title: p.title,
      duration: p.durationMinutes
        ? p.durationMinutes * 60
        : p.repeats && p.restDurationSeconds
        ? p.repeats * 120 + (p.repeats - 1) * p.restDurationSeconds
        : null,
      distance: p.repDistanceMeters && p.repeats ? p.repDistanceMeters * p.repeats : null,
      display_distance: null,
      distance_unit: p.paceUnit,
      target_pace: p.defaultFasterPace,
      pace: p.defaultFasterPace,
      pace_unit: p.paceUnit,
      zone: p.category,
      notes: p.description,
      priority: 1,
      segments: [],
    }));
  }, []);

  const customWorkouts = useMemo(() => {
    return rawWorkouts.filter((w) => w.is_custom !== false && w.plan == null);
  }, [rawWorkouts]);

  const planWorkouts = useMemo(() => {
    return rawWorkouts.filter((w) => w.is_custom === false || w.plan != null);
  }, [rawWorkouts]);

  const hasActivePlan = planWorkouts.length > 0;

  const workouts = useMemo(() => {
    if (activeTab === 'custom') return customWorkouts;
    if (activeTab === 'plan') return planWorkouts;
    if (activeTab === 'popular') return PRESET_USER_WORKOUTS;
    if (customWorkouts.length === 0 && planWorkouts.length === 0) {
      return PRESET_USER_WORKOUTS;
    }
    return [
      ...customWorkouts,
      ...planWorkouts,
      ...(customWorkouts.length === 0 ? PRESET_USER_WORKOUTS : []),
    ];
  }, [activeTab, customWorkouts, planWorkouts, PRESET_USER_WORKOUTS]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState<{
    id: number;
    action: "edit" | "start";
  } | null>(null);
  const [benchmarkIds, setBenchmarkIds] = useState<number[]>([]);
  const [schedulingWorkout, setSchedulingWorkout] = useState<UserWorkoutResponse | null>(null);

  // Selection & Bulk Delete state
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedWorkoutIds, setSelectedWorkoutIds] = useState<Set<number>>(() => new Set());
  const [deletingWorkoutIds, setDeletingWorkoutIds] = useState<Set<number>>(() => new Set());
  const [isDeletingWorkouts, setIsDeletingWorkouts] = useState(false);
  const [deleteSuccess, setDeleteSuccess] = useState(false);
  const [selectionToast, setSelectionToast] = useState<string | null>(null);

  // Animations
  const selectionToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deleteSuccessTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [deleteButtonStateProgress] = useState(() => new Animated.Value(0));
  const [deleteTrayOpacity] = useState(() => new Animated.Value(0));
  const [deleteTrayTranslateY] = useState(() => new Animated.Value(24));
  const [deleteSuccessScale] = useState(() => new Animated.Value(0.65));

  const showSelectionToast = useCallback((message: string) => {
    if (selectionToastTimerRef.current) clearTimeout(selectionToastTimerRef.current);
    setSelectionToast(message);
    selectionToastTimerRef.current = setTimeout(() => {
      setSelectionToast(null);
      selectionToastTimerRef.current = null;
    }, 2400);
  }, []);

  useEffect(() => () => {
    if (selectionToastTimerRef.current) clearTimeout(selectionToastTimerRef.current);
    if (deleteSuccessTimerRef.current) clearTimeout(deleteSuccessTimerRef.current);
  }, []);

  useEffect(() => {
    const enabled = selectedWorkoutIds.size > 0 || deleteSuccess;
    const targetState = deleteSuccess ? 0.55 : enabled ? 0.55 : 0;
    Animated.timing(deleteButtonStateProgress, {
      toValue: targetState,
      duration: 200,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [deleteButtonStateProgress, deleteSuccess, selectedWorkoutIds.size]);

  useEffect(() => {
    if (selectionMode) {
      deleteTrayOpacity.setValue(0);
      deleteTrayTranslateY.setValue(24);
      Animated.parallel([
        Animated.timing(deleteTrayOpacity, {
          toValue: 1,
          duration: 220,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: false,
        }),
        Animated.spring(deleteTrayTranslateY, {
          toValue: 0,
          damping: 16,
          stiffness: 180,
          useNativeDriver: false,
        }),
      ]).start();
      return;
    }

    Animated.parallel([
      Animated.timing(deleteTrayOpacity, {
        toValue: 0,
        duration: 180,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: false,
      }),
      Animated.timing(deleteTrayTranslateY, {
        toValue: 24,
        duration: 180,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: false,
      }),
    ]).start();
  }, [deleteTrayOpacity, deleteTrayTranslateY, selectionMode]);

  useEffect(() => {
    Animated.spring(deleteSuccessScale, {
      toValue: deleteSuccess ? 1 : 0.65,
      damping: 14,
      stiffness: 220,
      useNativeDriver: false,
    }).start();
  }, [deleteSuccess, deleteSuccessScale]);

  useFocusEffect(
    useCallback(() => {
      BenchmarkStore.getBenchmarkIds().then(setBenchmarkIds);
      const unsub = BenchmarkStore.subscribe(setBenchmarkIds);
      return () => unsub();
    }, [])
  );

  const handleToggleBenchmark = async (id: number, title?: string) => {
    const currentWorkout = workouts.find((w) => w.id === id);
    const currentlyBenchmark = Boolean(currentWorkout?.is_benchmark ?? benchmarkIds.includes(id));
    const nextState = !currentlyBenchmark;

    // Optimistically update state
    setRawWorkouts((prev) =>
      prev.map((w) => (w.id === id ? { ...w, is_benchmark: nextState } : w))
    );
    setBenchmarkIds((prev) =>
      nextState ? [...prev, id] : prev.filter((item) => item !== id)
    );

    // Call backend API to persist is_benchmark in workouts table
    try {
      await customWorkoutAPI.setBenchmark(id, nextState);
    } catch (err) {
      console.warn("Failed to persist is_benchmark to backend:", err);
    }

    // Sync with local store
    await BenchmarkStore.setBenchmark(id, nextState);

    Alert.alert(
      nextState ? "Marked as Benchmark" : "Benchmark Removed",
      nextState
        ? `"${title || "Workout"}" is now set as a Benchmark Workout in Statistics.`
        : `"${title || "Workout"}" removed from Benchmark Workouts in Statistics.`
    );
  };

  const toggleWorkoutSelection = useCallback((workoutId: number) => {
    if (Platform.OS === "android") {
      Vibration.vibrate(20);
    } else {
      void Haptics.selectionAsync().catch(() => {});
    }
    setSelectedWorkoutIds((current) => {
      const next = new Set(current);
      if (next.has(workoutId)) next.delete(workoutId);
      else next.add(workoutId);
      return next;
    });
  }, []);

  const startWorkoutSelection = useCallback((workoutId: number) => {
    if (Platform.OS === "android") {
      Vibration.vibrate(35);
    } else {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    }
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setSelectionMode(true);
    setSelectedWorkoutIds((current) => new Set(current).add(workoutId));
  }, []);

  const cancelWorkoutSelection = useCallback(() => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setSelectionMode(false);
    setSelectedWorkoutIds(new Set());
  }, []);

  const toggleSelectAll = useCallback(() => {
    if (workouts.length === 0) return;
    const allIds = workouts.map((w) => w.id);
    setSelectedWorkoutIds((current) => {
      if (allIds.every((id) => current.has(id))) return new Set();
      return new Set(allIds);
    });
  }, [workouts]);

  // Handle hardware back press on Android
  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => {
        if (selectionMode) {
          cancelWorkoutSelection();
          return true;
        }
        router.replace("/(app)/dashboard");
        return true;
      };
      const sub = BackHandler.addEventListener("hardwareBackPress", onBackPress);
      return () => sub.remove();
    }, [selectionMode, cancelWorkoutSelection])
  );

  const fetchWorkouts = useCallback(async (isRefresh = false) => {
    try {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);

      const response = await customWorkoutAPI.list();
      const list: UserWorkoutResponse[] = Array.isArray(response.data)
        ? response.data
        : ((response.data as any)?.results || []);
      // Filter only custom workouts (is_custom !== false and plan == null)
      setRawWorkouts(list);
    } catch (err: any) {
      console.warn("[CustomWorkouts] Error fetching:", err?.message || err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void fetchWorkouts();
    }, [fetchWorkouts])
  );

  const handleStartWorkout = (workout: UserWorkoutResponse) => {
    if (workout.id < 0) {
      const preset = PRESET_WORKOUTS.find((p) => p.title === workout.title) || PRESET_WORKOUTS[-workout.id - 100];
      router.push({
        pathname: "/(app)/workout-setup",
        params: {
          presetId: preset?.id,
          workoutTitle: workout.title,
        },
      });
      return;
    }

    if (workout.is_custom === false || workout.plan != null) {
      router.push({
        pathname: "/(app)/workout-setup",
        params: {
          workoutTitle: workout.title,
          workoutType: workout.workout_type,
          targetPace: workout.target_pace || workout.pace || undefined,
          duration: workout.duration ? String(Math.round(workout.duration / 60)) : undefined,
          distance: workout.distance ? String(workout.distance) : undefined,
          planSegments: workout.segments?.length ? JSON.stringify(workout.segments) : undefined,
          workoutDbId: String(workout.id),
        },
      });
      return;
    }

    setActionLoading({ id: workout.id, action: "start" });
    const plan = buildWorkoutExecutionPlan(workout);
    router.push({
      pathname: "/(app)/screens/map",
      params: {
        workoutTitle: workout.title || "Custom Workout",
        workoutPlan: JSON.stringify(plan),
      },
    });
    setTimeout(() => setActionLoading(null), 1000);
  };

  const handleEditWorkout = async (id: number) => {
    try {
      setActionLoading({ id, action: "edit" });
      await loadWorkout(id);
      router.push("/custom-workout/overview");
    } catch (err: any) {
      Alert.alert("Error", err?.message || "Failed to load workout for editing.");
    } finally {
      setActionLoading(null);
    }
  };

  const handleCreateNew = () => {
    reset();
    router.push({
      pathname: "/(app)/custom-workout/overview",
      params: { mode: "edit" },
    });
  };

  const deleteSelectedWorkouts = useCallback(
    async (targets: UserWorkoutResponse[]) => {
      if (targets.length === 0 || isDeletingWorkouts) return;

      if (deleteSuccessTimerRef.current) {
        clearTimeout(deleteSuccessTimerRef.current);
        deleteSuccessTimerRef.current = null;
      }
      setDeleteSuccess(false);

      const targetIds = targets.map((w) => w.id);
      setIsDeletingWorkouts(true);
      setDeletingWorkoutIds(new Set(targetIds));

      try {
        // 1. Call custom workout bulk-delete API
        await customWorkoutAPI.bulkDelete(targetIds);

        // 2. Feedback
        if (Platform.OS === "android") {
          Vibration.vibrate([0, 35, 45, 35]);
        } else {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
            () => {}
          );
        }

        setDeleteSuccess(true);
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setRawWorkouts((prev) => prev.filter((w) => !targetIds.includes(w.id)));

        for (const id of targetIds) {
          void BenchmarkStore.setBenchmark(id, false);
        }
        setBenchmarkIds((prev) => prev.filter((id) => !targetIds.includes(id)));

        showSelectionToast(
          targetIds.length === 1 ? "Workout deleted." : `${targetIds.length} workouts deleted.`
        );

        deleteSuccessTimerRef.current = setTimeout(() => {
          LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
          setSelectionMode(false);
          setSelectedWorkoutIds(new Set());
          setDeletingWorkoutIds(new Set());
          setDeleteSuccess(false);
          setIsDeletingWorkouts(false);
          deleteSuccessTimerRef.current = null;
        }, 620);
      } catch (err: any) {
        // Fallback: If bulk delete endpoint returns an error, fallback to individual deletes
        console.warn(
          "[CustomWorkouts] Bulk delete endpoint error, attempting individual delete fallback:",
          err
        );
        try {
          const results = await Promise.allSettled(
            targetIds.map((id) => customWorkoutAPI.delete(id))
          );
          const deletedIds = targetIds.filter((_, idx) => results[idx].status === "fulfilled");

          if (deletedIds.length > 0) {
            LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
            setRawWorkouts((prev) => prev.filter((w) => !deletedIds.includes(w.id)));
            for (const id of deletedIds) {
              void BenchmarkStore.setBenchmark(id, false);
            }
            setBenchmarkIds((prev) => prev.filter((id) => !deletedIds.includes(id)));
            setSelectedWorkoutIds((prev) => {
              const next = new Set(prev);
              deletedIds.forEach((id) => next.delete(id));
              return next;
            });
          }

          if (deletedIds.length === targetIds.length) {
            setDeleteSuccess(true);
            showSelectionToast(
              targetIds.length === 1 ? "Workout deleted." : `${targetIds.length} workouts deleted.`
            );
            deleteSuccessTimerRef.current = setTimeout(() => {
              LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
              setSelectionMode(false);
              setSelectedWorkoutIds(new Set());
              setDeleteSuccess(false);
              setIsDeletingWorkouts(false);
              deleteSuccessTimerRef.current = null;
            }, 620);
            return;
          }

          Alert.alert(
            "Could not delete some workouts",
            getBackendErrorMessage(err, "Please try again.")
          );
        } catch (fallbackErr: any) {
          Alert.alert(
            "Could not delete workouts",
            getBackendErrorMessage(err || fallbackErr, "Please try again.")
          );
        } finally {
          setIsDeletingWorkouts(false);
          setDeletingWorkoutIds(new Set());
        }
      }
    },
    [isDeletingWorkouts, showSelectionToast]
  );

  const confirmDeleteSelected = useCallback(() => {
    if (selectedWorkoutIds.size === 0) {
      showSelectionToast("Please select at least one workout to delete.");
      return;
    }
    const count = selectedWorkoutIds.size;
    Alert.alert(
      count === 1 ? "Delete workout?" : "Delete selected workouts?",
      count === 1
        ? "Delete this custom workout? This cannot be undone."
        : `Delete ${count} custom workouts? This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            const targets = workouts.filter((w) => selectedWorkoutIds.has(w.id));
            void deleteSelectedWorkouts(targets);
          },
        },
      ],
      { cancelable: true }
    );
  }, [deleteSelectedWorkouts, selectedWorkoutIds, showSelectionToast, workouts]);

  const renderWorkoutCard = ({ item }: { item: UserWorkoutResponse }) => {
    const isEditing = actionLoading?.id === item.id && actionLoading?.action === "edit";
    const isStarting = actionLoading?.id === item.id && actionLoading?.action === "start";
    const isAnyLoading = Boolean(actionLoading);
    const isBenchmark = Boolean(item.is_benchmark ?? benchmarkIds.includes(item.id));
    const isSelected = selectedWorkoutIds.has(item.id);
    const isDeleting = deletingWorkoutIds.has(item.id);
    const isPlan = item.is_custom === false || item.plan != null;
    const isPreset = item.id < 0;
    const isBenchmarkAllowed = (hasActivePlan && isPlan) || (!hasActivePlan && !isPlan);

    return (
      <TouchableOpacity
        style={[
          styles.card,
          isSelected && styles.cardSelected,
        ]}
        activeOpacity={0.9}
        onLongPress={() => {
          if (!selectionMode) {
            startWorkoutSelection(item.id);
          }
        }}
        onPress={() => {
          if (selectionMode) {
            toggleWorkoutSelection(item.id);
          } else {
            if (isPreset) {
              const preset = PRESET_WORKOUTS.find((p) => p.title === item.title) || PRESET_WORKOUTS[-item.id - 100];
              router.push({
                pathname: "/(app)/workout-setup",
                params: {
                  presetId: preset?.id,
                  workoutTitle: item.title,
                },
              });
            } else if (isPlan) {
              router.push({
                pathname: "/(app)/workout-setup",
                params: {
                  workoutTitle: item.title,
                  workoutType: item.workout_type,
                  targetPace: item.target_pace || item.pace || undefined,
                  duration: item.duration ? String(Math.round(item.duration / 60)) : undefined,
                  distance: item.distance ? String(item.distance) : undefined,
                  planSegments: item.segments?.length ? JSON.stringify(item.segments) : undefined,
                  workoutDbId: String(item.id),
                },
              });
            } else {
              handleEditWorkout(item.id);
            }
          }
        }}
        disabled={isAnyLoading}
      >
        {/* Top Row: Category Pill + Distance • Duration + Date / Checkbox */}
        <View style={styles.cardTopRow}>
          <View style={styles.cardTopLeft}>
            <View style={[styles.customBadge, isPreset && styles.popularBadge, isPlan && styles.planBadge]}>
              <Text style={[styles.customBadgeText, isPreset && styles.popularBadgeText, isPlan && styles.planBadgeText]}>
                {isPreset ? "POPULAR" : isPlan ? "PLAN" : "CUSTOM"}
              </Text>
            </View>
            {isBenchmark && isBenchmarkAllowed ? (
              <View style={[styles.benchmarkBadge, isPlan && { backgroundColor: "rgba(245, 158, 11, 0.15)", borderColor: "rgba(245, 158, 11, 0.35)" }]}>
                <BenchmarkBadgeIcon size={11} color={isPlan ? "#F59E0B" : "#30D158"} />
              </View>
            ) : null}
          </View>

          <Text style={styles.cardTopMetrics} numberOfLines={1}>
            {formatWorkoutDistance(item, profileUnit)}  •  {formatWorkoutDuration(item)}
          </Text>

          {selectionMode ? (
            <TouchableOpacity
              accessibilityRole="checkbox"
              accessibilityState={{ checked: isSelected }}
              accessibilityLabel={`${isSelected ? "Deselect" : "Select"} ${item.title || "workout"}`}
              onPress={(e) => {
                e.stopPropagation();
                toggleWorkoutSelection(item.id);
              }}
              style={[styles.cardCheckbox, isSelected && styles.cardCheckboxSelected]}
            >
              {isDeleting ? (
                <RunningLoader size={18} fillColor="#FF6B6B" />
              ) : (
                <Feather
                  name={isSelected ? "check-square" : "square"}
                  size={20}
                  color={isSelected ? "#30D158" : colors.textPrimary}
                />
              )}
            </TouchableOpacity>
          ) : !isPreset ? (
            <TouchableOpacity
              style={styles.cardTopDateBtn}
              onPress={(e) => {
                e.stopPropagation();
                setSchedulingWorkout(item);
              }}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel={item.workout_date ? `Scheduled: ${item.workout_date}` : "Schedule"}
            >
              <Text style={[styles.cardTopDateText, !item.workout_date && { color: colors.textTertiary }]}>
                {item.workout_date || "Schedule"}
              </Text>
            </TouchableOpacity>
          ) : (
            <View style={{ width: 12 }} />
          )}
        </View>

        {/* Middle Row: Workout Title */}
        <Text style={styles.cardTitle} numberOfLines={1}>
          {item.title || "Custom Workout"}
        </Text>

        {/* Bottom Row: Overlapping Step Mannequin Circles on Left + Bookmark & Play Circles on Right */}
        <View style={styles.cardBottomRow}>
          <View style={styles.cardBadgesCluster}>
            {getWorkoutCardBadges(item).map((kind, idx) => {
              const bg =
                kind === "warmup"
                  ? "#3D1614"
                  : kind === "cooldown"
                    ? "#0A2742"
                    : kind === "repeat"
                      ? "#2C2C2E"
                      : "#0F331E";

              return (
                <View
                  key={`${item.id}-${kind}`}
                  style={[
                    styles.cardStepCircle,
                    { backgroundColor: bg, marginLeft: idx === 0 ? 0 : -8 },
                  ]}
                >
                  {kind === "repeat" ? (
                    <Feather name="repeat" size={15} color="#FFFFFF" />
                  ) : (
                    <CardStepSilhouette
                      type={kind === "effort" ? "run" : kind}
                      size={17}
                      color={kind === "warmup" ? "#FF453A" : kind === "cooldown" ? "#0A84FF" : "#30D158"}
                    />
                  )}
                </View>
              );
            })}
          </View>

          {!selectionMode ? (
            <View style={styles.cardBottomActions}>
              {isBenchmarkAllowed && !isPreset ? (
                <TouchableOpacity
                  onPress={(e) => {
                    e.stopPropagation();
                    handleToggleBenchmark(item.id, item.title);
                  }}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  style={[
                    styles.cardActionCircle,
                    {
                      backgroundColor: isBenchmark
                        ? isPlan
                          ? "rgba(245, 158, 11, 0.20)"
                          : "rgba(48, 209, 88, 0.20)"
                        : "rgba(255, 255, 255, 0.08)",
                    },
                  ]}
                  accessibilityLabel={isBenchmark ? "Remove from benchmark" : "Set as benchmark"}
                >
                  <BenchmarkBadgeIcon
                    size={17}
                    color={isBenchmark ? (isPlan ? "#F59E0B" : "#30D158") : "#8E8E93"}
                  />
                </TouchableOpacity>
              ) : null}

              <TouchableOpacity
                style={styles.cardPlayCircle}
                onPress={(e) => {
                  e.stopPropagation();
                  handleStartWorkout(item);
                }}
                disabled={isAnyLoading}
                activeOpacity={0.85}
                accessibilityLabel="Start workout"
              >
                {isStarting ? (
                  <RunningLoader size={17} fillColor="#30D158" />
                ) : (
                  <Ionicons name="play" size={16} color="#30D158" style={{ marginLeft: 2 }} />
                )}
              </TouchableOpacity>
            </View>
          ) : null}
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar
        barStyle={isDark ? "light-content" : "dark-content"}
        backgroundColor={colors.background}
      />

      {/* Top App Header or Selection Toolbar */}
      {selectionMode ? (
        <View style={styles.selectionToolbar}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Cancel selection"
            disabled={isDeletingWorkouts}
            onPress={cancelWorkoutSelection}
            style={styles.cancelSelectionButton}
          >
            <Feather name="x" size={20} color="#E53935" />
          </TouchableOpacity>

          <Text style={styles.selectionCount}>
            {selectedWorkoutIds.size} selected
          </Text>

          <TouchableOpacity
            accessibilityRole="button"
            disabled={isDeletingWorkouts || workouts.length === 0}
            onPress={toggleSelectAll}
            style={styles.selectAllButton}
          >
            <Text style={styles.selectAllButtonText}>
              {workouts.length > 0 && workouts.every((w) => selectedWorkoutIds.has(w.id))
                ? "Deselect all"
                : "Select all"}
            </Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.header}>
          <TouchableOpacity
            onPress={() => router.replace("/(app)/dashboard")}
            style={styles.homeButton}
            accessibilityLabel="Return to Home"
          >
            <Feather name="home" size={24} color={colors.icon} />
          </TouchableOpacity>

          <Text style={styles.headerTitle}>My Workouts</Text>

          <View style={styles.headerRightButtons}>
            {workouts.length > 0 && (
              <TouchableOpacity
                onPress={() => {
                  LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                  setSelectionMode(true);
                }}
                style={styles.selectModeButton}
                accessibilityLabel="Select workouts"
              >
                <Feather name="check-square" size={18} color={colors.icon} />
              </TouchableOpacity>
            )}

            <TouchableOpacity
              onPress={handleCreateNew}
              style={styles.newButton}
              activeOpacity={0.8}
            >
              <Feather name="plus" size={18} color={colors.primaryText} />
              <Text style={styles.newButtonText}>NEW</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Category Tabs: All / Custom / Plan / Popular */}
      {!selectionMode && (
        <View style={styles.categoryTabs}>
          {[
            {
              key: "all",
              label: `All (${rawWorkouts.length + (customWorkouts.length === 0 && planWorkouts.length === 0 ? PRESET_USER_WORKOUTS.length : 0)})`,
            },
            { key: "custom", label: `Custom (${customWorkouts.length})` },
            { key: "plan", label: `Plan (${planWorkouts.length})` },
            { key: "popular", label: `Popular (${PRESET_USER_WORKOUTS.length})` },
          ].map((tab) => {
            const isActive = activeTab === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                style={[styles.categoryTabPill, isActive && styles.categoryTabPillActive]}
                onPress={() => setActiveTab(tab.key as any)}
                activeOpacity={0.8}
              >
                <Text style={[styles.categoryTabText, isActive && styles.categoryTabTextActive]}>
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {/* Content Body */}
      {loading && !refreshing ? (
        <View style={styles.centerContainer}>
          <RunningLoader size={64} label="Loading your workouts..." />
        </View>
      ) : workouts.length === 0 ? (
        <View style={styles.emptyContainer}>
          <View style={styles.emptyIconCircle}>
            <Feather name="activity" size={40} color={colors.primary} />
          </View>
          <Text style={styles.emptyTitle}>No Custom Workouts Yet</Text>
          <Text style={styles.emptySubtitle}>
            Build your personalized running plan with custom warmups, interval runs, and cooldowns.
          </Text>
          <TouchableOpacity
            style={styles.createFirstButton}
            onPress={handleCreateNew}
            activeOpacity={0.85}
          >
            <Feather name="plus-circle" size={20} color={colors.primaryText} />
            <Text style={styles.createFirstButtonText}>CREATE FIRST WORKOUT</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={workouts}
          keyExtractor={(item) => String(item.id)}
          renderItem={renderWorkoutCard}
          initialNumToRender={10}
          maxToRenderPerBatch={10}
          windowSize={5}
          removeClippedSubviews
          updateCellsBatchingPeriod={50}
          contentContainerStyle={[
            styles.listContent,
            selectionMode && styles.listContentWithDeleteTray,
          ]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => fetchWorkouts(true)}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          }
        />
      )}

      {/* Floating Bottom Delete Tray */}
      <Animated.View
        pointerEvents={selectionMode ? "auto" : "none"}
        style={[
          styles.deleteTray,
          {
            opacity: deleteTrayOpacity,
            transform: [{ translateY: deleteTrayTranslateY }],
          },
        ]}
      >
        <Animated.View
          style={[
            styles.deleteButton,
            {
              backgroundColor: deleteButtonStateProgress.interpolate({
                inputRange: [0, 0.55, 1],
                outputRange: ["#737373", "#E53935", "#B91C1C"],
              }),
              borderColor: deleteButtonStateProgress.interpolate({
                inputRange: [0, 0.55, 1],
                outputRange: ["#737373", "#E53935", "#FFFFFF"],
              }),
              opacity: deleteButtonStateProgress.interpolate({
                inputRange: [0, 0.55],
                outputRange: [0.62, 1],
                extrapolate: "clamp",
              }),
            },
          ]}
        >
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={
              deleteSuccess
                ? "Workouts deleted successfully"
                : selectedWorkoutIds.size > 0
                ? `Delete ${selectedWorkoutIds.size} selected workouts`
                : "Delete disabled: no workouts selected"
            }
            disabled={!selectionMode || isDeletingWorkouts || deleteSuccess || selectedWorkoutIds.size === 0}
            onPress={() => void confirmDeleteSelected()}
            style={styles.deleteButtonAction}
          >
            {deleteSuccess ? (
              <Animated.View
                style={{
                  opacity: deleteSuccessScale,
                  transform: [{ scale: deleteSuccessScale }],
                }}
              >
                <Feather name="check-circle" size={22} color="#FFFFFF" />
              </Animated.View>
            ) : isDeletingWorkouts ? (
              <RunningLoader size={20} fillColor="#FFFFFF" />
            ) : (
              <Feather name="trash-2" size={22} color="#FFFFFF" />
            )}
            <Text style={styles.deleteButtonText}>
              {deleteSuccess
                ? "Deleted"
                : isDeletingWorkouts
                ? "Deleting…"
                : `Delete selected · ${selectedWorkoutIds.size}`}
            </Text>
          </TouchableOpacity>
        </Animated.View>
      </Animated.View>

      {/* Selection Toast */}
      {selectionToast && (
        <View pointerEvents="none" style={styles.toast}>
          <Text style={styles.toastText}>{selectionToast}</Text>
        </View>
      )}

      {schedulingWorkout && (
        <ThemedCalendarPicker
          value={parseLocalDate(schedulingWorkout.workout_date)}
          title={`Schedule "${schedulingWorkout.title || "Custom Workout"}"`}
          onCancel={() => setSchedulingWorkout(null)}
          onClear={schedulingWorkout.workout_date ? async () => {
            const targetId = schedulingWorkout.id;
            setSchedulingWorkout(null);
            setRawWorkouts((prev) =>
              prev.map((w) => (w.id === targetId ? { ...w, workout_date: null } : w))
            );
            try {
              await customWorkoutAPI.unschedule(targetId);
            } catch (err) {
              try {
                await customWorkoutAPI.patch(targetId, { workout_date: null });
              } catch (patchErr) {
                console.warn("Failed to unschedule workout:", patchErr);
              }
            }
          } : undefined}
          clearLabel="Remove date"
          onConfirm={async (selectedDate) => {
            const year = selectedDate.getFullYear();
            const month = String(selectedDate.getMonth() + 1).padStart(2, "0");
            const day = String(selectedDate.getDate()).padStart(2, "0");
            const dateStr = `${year}-${month}-${day}`;
            const targetId = schedulingWorkout.id;
            setSchedulingWorkout(null);

            // Optimistically update
            setRawWorkouts((prev) =>
              prev.map((w) => (w.id === targetId ? { ...w, workout_date: dateStr } : w))
            );
            try {
              await customWorkoutAPI.schedule(targetId, dateStr);
            } catch (err) {
              try {
                await customWorkoutAPI.patch(targetId, { workout_date: dateStr });
              } catch (patchErr) {
                console.warn("Failed to schedule workout:", patchErr);
              }
            }
          }}
        />
      )}
    </SafeAreaView>
  );
}

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    safeArea: { flex: 1, backgroundColor: colors.background },
    header: {
      minHeight: 70,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 18,
      backgroundColor: colors.background,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    selectionToolbar: {
      minHeight: 70,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 18,
      backgroundColor: colors.background,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    cancelSelectionButton: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(229, 57, 53, 0.12)",
      borderWidth: 1,
      borderColor: "rgba(229, 57, 53, 0.35)",
    },
    selectionCount: {
      color: colors.textPrimary,
      fontSize: 17,
      fontWeight: "700",
    },
    selectAllButton: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 18,
      backgroundColor: colors.surfaceRaised,
      borderWidth: 1,
      borderColor: colors.border,
    },
    selectAllButtonText: {
      color: colors.textPrimary,
      fontSize: 13,
      fontWeight: "700",
    },
    homeButton: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surfaceRaised,
      borderWidth: 1,
      borderColor: colors.border,
    },
    headerTitle: {
      color: colors.textPrimary,
      fontSize: 20,
      fontWeight: "700",
    },
    headerRightButtons: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    selectModeButton: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surfaceRaised,
      borderWidth: 1,
      borderColor: colors.border,
    },
    newButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.primary,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 18,
    },
    newButtonText: {
      color: colors.primaryText,
      fontSize: 13,
      fontWeight: "800",
      letterSpacing: 0.5,
    },
    centerContainer: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 12,
    },
    loadingText: { color: colors.textSecondary, fontSize: 15 },
    emptyContainer: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 36,
    },
    emptyIconCircle: {
      width: 84,
      height: 84,
      borderRadius: 42,
      backgroundColor: colors.surfaceRaised,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 20,
      borderWidth: 1,
      borderColor: colors.border,
    },
    emptyTitle: {
      color: colors.textPrimary,
      fontSize: 22,
      fontWeight: "700",
      marginBottom: 8,
      textAlign: "center",
    },
    emptySubtitle: {
      color: colors.textSecondary,
      fontSize: 15,
      textAlign: "center",
      lineHeight: 22,
      marginBottom: 28,
    },
    createFirstButton: {
      minHeight: 52,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: colors.primary,
      paddingHorizontal: 24,
      borderRadius: 14,
    },
    createFirstButtonText: {
      color: colors.primaryText,
      fontSize: 14,
      fontWeight: "800",
      letterSpacing: 0.5,
    },
    listContent: {
      padding: 16,
      paddingBottom: 40,
      gap: 16,
    },
    listContentWithDeleteTray: {
      paddingBottom: 110,
    },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 22,
      paddingHorizontal: 18,
      paddingVertical: 16,
      borderWidth: 1,
      borderColor: colors.border,
    },
    cardTopRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    cardTopLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    cardTopMetrics: {
      color: colors.textSecondary,
      fontSize: 13,
      fontWeight: "600",
      flex: 1,
      textAlign: "center",
    },
    cardTopDateBtn: {
      paddingVertical: 2,
      paddingHorizontal: 4,
    },
    cardTopDateText: {
      color: colors.textSecondary,
      fontSize: 12,
      fontWeight: "600",
    },
    cardBottomRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 14,
    },
    cardBadgesCluster: {
      flexDirection: "row",
      alignItems: "center",
    },
    cardStepCircle: {
      width: 34,
      height: 34,
      borderRadius: 17,
      borderWidth: 1.5,
      borderColor: colors.surface,
      alignItems: "center",
      justifyContent: "center",
    },
    cardBottomActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    cardActionCircle: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: "center",
      justifyContent: "center",
    },
    cardPlayCircle: {
      width: 38,
      height: 38,
      borderRadius: 19,
      borderWidth: 1.5,
      borderColor: "#30D158",
      backgroundColor: "rgba(48, 209, 88, 0.14)",
      alignItems: "center",
      justifyContent: "center",
    },
    cardSelected: {
      backgroundColor: isDark ? "#142519" : "#E8F5E9",
      borderColor: "#30D158",
    },
    cardHeader: {
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      marginBottom: 14,
    },
    cardTitleBox: { flex: 1, marginRight: 8 },
    badgeRow: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "wrap",
      gap: 6,
      marginBottom: 6,
    },
    customBadge: {
      backgroundColor: isDark ? "rgba(74, 222, 128, 0.15)" : "rgba(34, 197, 94, 0.12)",
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: isDark ? "rgba(74, 222, 128, 0.3)" : "rgba(34, 197, 94, 0.35)",
    },
    customBadgeText: {
      color: isDark ? "#4ADE80" : "#16A34A",
      fontSize: 10,
      fontWeight: "800",
      letterSpacing: 0.5,
    },
    benchmarkBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: isDark ? "rgba(48, 209, 88, 0.15)" : "rgba(34, 197, 94, 0.12)",
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: isDark ? "rgba(48, 209, 88, 0.35)" : "rgba(34, 197, 94, 0.35)",
    },
    benchmarkBadgeText: {
      color: isDark ? "#30D158" : "#16A34A",
      fontSize: 10,
      fontWeight: "800",
      letterSpacing: 0.5,
    },
    dateBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.surfaceRaised,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: colors.border,
    },
    dateBadgeUnscheduled: {
      borderStyle: "dashed",
      borderColor: colors.border,
      backgroundColor: "transparent",
    },
    dateBadgeText: { color: colors.textSecondary, fontSize: 11, fontWeight: "600" },
    cardTitle: { flexShrink: 1, minWidth: 0, color: colors.textPrimary, fontSize: 19, fontWeight: "700", marginTop: 10 },
    cardHeaderRight: {
      flexDirection: "row",
      alignItems: "center",
      paddingLeft: 8,
    },
    cardBenchmarkBtn: {
      padding: 6,
      marginRight: 6,
      borderRadius: 8,
      backgroundColor: isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(0, 0, 0, 0.05)",
    },
    cardCheckbox: {
      width: 38,
      height: 38,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surfaceRaised,
      borderWidth: 1,
      borderColor: colors.border,
    },
    cardCheckboxSelected: {
      backgroundColor: isDark ? "#132E1D" : "#DCFCE7",
      borderColor: "#30D158",
    },
    metricsRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-around",
      backgroundColor: colors.surfaceRaised,
      borderWidth: 1,
      borderColor: colors.border,
      paddingVertical: 12,
      borderRadius: 12,
      marginBottom: 14,
    },
    metricItem: { alignItems: "center", flex: 1 },
    metricDivider: { width: 1, height: 24, backgroundColor: colors.divider },
    metricLabel: {
      color: colors.textTertiary,
      fontSize: 10,
      fontWeight: "700",
      letterSpacing: 0.5,
      marginBottom: 3,
    },
    metricValue: { color: colors.textPrimary, fontSize: 15, fontWeight: "800" },
    cardNotes: {
      color: colors.textTertiary,
      fontSize: 13,
      fontStyle: "italic",
      marginBottom: 14,
      paddingHorizontal: 2,
    },
    cardFooter: {
      gap: 10,
    },
    editHintRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 2,
    },
    editHintText: {
      color: colors.textTertiary,
      fontSize: 12,
      fontWeight: "500",
    },
    startButton: {
      minHeight: 50,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: colors.primary,
      borderRadius: 12,
    },
    startButtonText: {
      color: colors.primaryText,
      fontSize: 14,
      fontWeight: "800",
      letterSpacing: 0.5,
    },
    deleteTray: {
      position: "absolute",
      left: 20,
      right: 20,
      bottom: 24,
      zIndex: 30,
      alignItems: "center",
    },
    deleteButton: {
      minWidth: 200,
      minHeight: 56,
      borderRadius: 28,
      backgroundColor: "#E53935",
      borderWidth: 2,
      borderColor: "#E53935",
      elevation: 10,
      shadowColor: "#E53935",
      shadowOffset: { width: 0, height: 5 },
      shadowOpacity: 0.3,
      shadowRadius: 10,
    },
    deleteButtonAction: {
      minHeight: 52,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      paddingHorizontal: 24,
      borderRadius: 26,
    },
    deleteButtonText: {
      color: "#FFFFFF",
      fontSize: 14,
      fontWeight: "800",
      letterSpacing: 0.3,
    },
    toast: {
      position: "absolute",
      alignSelf: "center",
      bottom: 96,
      maxWidth: "90%",
      paddingHorizontal: 18,
      paddingVertical: 12,
      borderRadius: 22,
      backgroundColor: colors.surfaceRaised,
      borderWidth: 1,
      borderColor: colors.border,
      zIndex: 40,
    },
    categoryTabs: {
      flexDirection: "row",
      paddingHorizontal: 20,
      marginBottom: 14,
      gap: 8,
    },
    categoryTabPill: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 18,
      backgroundColor: colors.surfaceRaised,
      borderWidth: 1,
      borderColor: colors.border,
    },
    categoryTabPillActive: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    categoryTabText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.textSecondary,
    },
    categoryTabTextActive: {
      color: colors.primaryText,
    },
    planBadge: {
      backgroundColor: isDark ? "rgba(34, 197, 94, 0.15)" : "rgba(34, 197, 94, 0.12)",
      borderColor: isDark ? "rgba(34, 197, 94, 0.4)" : "rgba(34, 197, 94, 0.35)",
    },
    planBadgeText: {
      color: isDark ? "#22C55E" : "#16A34A",
    },
    popularBadge: {
      backgroundColor: isDark ? "rgba(10, 132, 255, 0.15)" : "rgba(10, 132, 255, 0.12)",
      borderColor: isDark ? "rgba(10, 132, 255, 0.4)" : "rgba(10, 132, 255, 0.35)",
    },
    popularBadgeText: {
      color: isDark ? "#0A84FF" : "#0284C7",
    },
    toastText: {
      color: colors.textPrimary,
      fontSize: 13,
      fontWeight: "600",
      textAlign: "center",
    },
  });
