import { Alert } from '@/components/ThemedAlert';
import { Feather } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { ScrollTimePicker } from "../../../components/ScrollTimePicker";
import { TargetPaceRangePicker } from "../../../components/TargetPaceRangePicker";
import { useTheme, type ThemeColors } from "../../../contexts/ThemeContext";
import { secondsToTimeString, timeStringToSeconds } from "../../../service/customWorkout";
import { useAuth } from "../../../service/auth";
import { getDistanceUnitCode } from "../../../utils/distanceUnit";
import {
  convertDistance,
  convertPaceToSeconds,
  formatSecondsToPace,
  getMaxDistanceForUnit,
  getUnitFullLabel,
  getUnitLabel,
  normalizeUnit,
  parsePaceToSeconds,
  sanitizeDistanceInput,
  type DistanceUnitType,
} from "../../../src/utils/workoutCalculations";
import CustomWorkoutCards from "./cards";
import CustomWorkoutOverview from "./overview";
import { useCustomWorkout } from "./workout-context";

// Warmup Theme Accent: Orangish Red
const WARMUP_COLOR = "#FF5722";
const WARMUP_LIGHT_BG = "rgba(255, 87, 34, 0.12)";
const WARMUP_BORDER = "rgba(255, 87, 34, 0.35)";

type StepTargetType = "duration" | "distance";

const unitOptions: { label: string; value: DistanceUnitType }[] = [
  { label: "Kilometers (km)", value: "km" },
  { label: "Miles (mi)", value: "mi" },
];

const parseExistingPaces = (paceStr?: string | null) => {
  // Default warmup pace: 6:40 /km (400s) -> 6:10 (370s) to 7:10 (430s)
  if (!paceStr) return { faster: 370, slower: 430 };
  if (paceStr.includes("-")) {
    const parts = paceStr.split("-");
    const s1 = parsePaceToSeconds(parts[0]?.trim());
    const s2 = parsePaceToSeconds(parts[1]?.trim());
    if (s1 && s2) {
      return {
        faster: Math.min(s1, s2),
        slower: Math.max(s1, s2),
      };
    }
  }
  const single = parsePaceToSeconds(paceStr);
  if (single) {
    return {
      faster: Math.max(60, single - 15),
      slower: Math.min(3600, single + 15),
    };
  }
  return { faster: 370, slower: 430 };
};

export function CustomWorkoutWarmUp() {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => createStyles(colors, isDark), [colors, isDark]);
  const { workout, setWarmUp, removeWarmUp } = useCustomWorkout();
  const existing = workout.warmUp;

  // Step Target Type: 'duration' or 'distance'
  const initialType: StepTargetType =
    existing?.inputType === "DISTANCE" || (!existing?.duration && !!existing?.distance)
      ? "distance"
      : "duration";
  const [stepType, setStepType] = useState<StepTargetType>(initialType);
  const [typeDropdownVisible, setTypeDropdownVisible] = useState(false);

  const { user } = useAuth();
  const profileUnit: DistanceUnitType = getDistanceUnitCode(user?.profile?.distance_unit) === "mile" ? "mi" : "km";

  // Unit
  const [unit, setUnit] = useState<DistanceUnitType>(() => {
    if (existing?.unit) {
      const norm = normalizeUnit(existing.unit);
      return norm === "m" ? "km" : norm;
    }
    return profileUnit;
  });
  const [unitModalVisible, setUnitModalVisible] = useState(false);

  // Duration State (Default 00:00:00 if blank)
  const [durationString, setDurationString] = useState<string>(
    existing?.duration || "00:00:00"
  );

  // Distance State
  const initialDistance = () => {
    const raw = existing?.distance || "";
    const normUnit = normalizeUnit(existing?.unit);
    if (normUnit === "m") {
      const n = parseFloat(raw.replace(",", "."));
      if (!raw.trim() || isNaN(n) || n < 10) return "10";
    }
    return raw;
  };
  const [distance, setDistance] = useState<string>(initialDistance);
  const meterClampTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (meterClampTimeoutRef.current) {
        clearTimeout(meterClampTimeoutRef.current);
      }
    };
  }, []);

  const handleDistanceChange = (text: string) => {
    if (meterClampTimeoutRef.current) {
      clearTimeout(meterClampTimeoutRef.current);
    }
    const sanitized = sanitizeDistanceInput(text, unit);
    setDistance(sanitized);

    if (unit === "m") {
      const num = parseFloat(sanitized.replace(",", "."));
      if (sanitized.trim() !== "" && !isNaN(num) && num < 10) {
        meterClampTimeoutRef.current = setTimeout(() => {
          setDistance("10");
        }, 750);
      }
    }
  };

  const handleDistanceBlur = () => {
    if (meterClampTimeoutRef.current) {
      clearTimeout(meterClampTimeoutRef.current);
    }
    if (unit === "m") {
      const num = parseFloat(distance.replace(",", "."));
      if (!distance.trim() || isNaN(num) || num < 10) {
        setDistance("10");
      }
    }
  };

  // Pace Steppers State
  const initialPaces = parseExistingPaces(existing?.pace);
  const [fasterPaceSec, setFasterPaceSec] = useState<number>(initialPaces.faster);
  const [slowerPaceSec, setSlowerPaceSec] = useState<number>(initialPaces.slower);

  // Notes
  const [notes] = useState(existing?.notes || "");

  const fasterPaceStr = formatSecondsToPace(fasterPaceSec, unit, false);
  const slowerPaceStr = formatSecondsToPace(slowerPaceSec, unit, false);

  const medianPaceSec = Math.round((fasterPaceSec + slowerPaceSec) / 2);
  const medianPaceStr = formatSecondsToPace(medianPaceSec, unit, true);

  const selectUnit = (selected: DistanceUnitType) => {
    if (selected !== unit) {
      const num = parseFloat(distance.replace(",", "."));
      if (!isNaN(num) && num > 0) {
        const converted = convertDistance(num, unit, selected);
        setDistance(selected === "m" ? String(Math.round(converted)) : converted.toFixed(2));
      }
      setFasterPaceSec((prev) => convertPaceToSeconds(prev, unit, selected));
      setSlowerPaceSec((prev) => convertPaceToSeconds(prev, unit, selected));
    }
    setUnit(selected);
    setDistance((prev) => sanitizeDistanceInput(prev, selected));
    setUnitModalVisible(false);
  };

  const selectTargetType = (type: StepTargetType) => {
    setStepType(type);
    setTypeDropdownVisible(false);
    if (type === "distance" && unit === "m") {
      const num = parseFloat(distance.replace(",", "."));
      if (!distance.trim() || isNaN(num) || num < 10) {
        setDistance("10");
      }
    }
  };

  const distNum = Number.parseFloat(distance.replace(",", ".")) || 0;
  const durSeconds = timeStringToSeconds(durationString) ?? 0;

  // 1. If Duration chosen -> calculate Distance
  const calculatedDistanceInfo = useMemo(() => {
    if (durSeconds <= 0 || medianPaceSec <= 0) {
      return { value: 0, text: "--" };
    }
    if (unit === "m") {
      const val = Math.round((durSeconds / medianPaceSec) * 1000);
      return { value: val, text: `${val} m` };
    }
    const val = parseFloat((durSeconds / medianPaceSec).toFixed(2));
    return { value: val, text: `${val.toFixed(2)} ${getUnitLabel(unit)}` };
  }, [durSeconds, medianPaceSec, unit]);

  // 2. If Distance chosen -> calculate Duration
  const calculatedDurationInfo = useMemo(() => {
    if (distNum <= 0 || medianPaceSec <= 0) {
      return { seconds: 0, text: "--:--" };
    }
    let sec = 0;
    if (unit === "m") {
      sec = Math.round((distNum / 1000) * medianPaceSec);
    } else {
      sec = Math.round(distNum * medianPaceSec);
    }
    return {
      seconds: sec,
      text: secondsToTimeString(sec),
    };
  }, [distNum, medianPaceSec, unit]);

  const continueToRun = () => {
    let effectiveDistance = distance;
    if (stepType === "distance") {
      if (unit === "m") {
        const num = parseFloat(distance.replace(",", "."));
        if (!distance.trim() || isNaN(num) || num < 10) {
          effectiveDistance = "10";
          setDistance("10");
        }
      }
      const distCheck = Number.parseFloat(effectiveDistance.replace(",", ".")) || 0;
      if (distCheck <= 0) {
        return Alert.alert("Distance required", "Please enter a valid warmup distance.");
      }
      const maxDistance = getMaxDistanceForUnit(unit);
      if (distCheck > maxDistance) {
        return Alert.alert(
          "Distance limit exceeded",
          `Warm Up distance cannot exceed ${maxDistance} ${getUnitLabel(unit)}.`
        );
      }
    } else {
      if (!durSeconds || durSeconds <= 0) {
        return Alert.alert("Duration required", "Please select a valid warmup duration.");
      }
    }

    let finalDuration = durationString;
    let finalDistance = effectiveDistance.trim();

    if (stepType === "duration") {
      finalDistance =
        unit === "m"
          ? String(calculatedDistanceInfo.value)
          : calculatedDistanceInfo.value.toFixed(2);
    } else {
      finalDuration = calculatedDurationInfo.text;
    }

    setWarmUp({
      title: "Warm Up",
      stepType: "Warmup",
      inputType: stepType === "duration" ? "DURATION" : "DISTANCE",
      duration: finalDuration,
      distance: finalDistance,
      unit: getUnitFullLabel(unit),
      pace: `${fasterPaceStr}-${slowerPaceStr}`,
      repeat: 1,
      rest: "",
      skipLastRest: true,
      notes: notes.trim(),
    });

    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/custom-workout/overview");
    }
  };

  const handleBack = useCallback(() => {
    const isExistingPlaceholder =
      !existing ||
      ((timeStringToSeconds(existing.duration) ?? 0) === 0 &&
        (Number.parseFloat(existing.distance?.replace(",", ".") || "0") || 0) === 0);
    if (isExistingPlaceholder) {
      removeWarmUp();
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/custom-workout/overview");
    }
  }, [existing, removeWarmUp]);

  useEffect(() => {
    const onBackPress = () => {
      handleBack();
      return true;
    };
    const backHandler = BackHandler.addEventListener("hardwareBackPress", onBackPress);
    return () => backHandler.remove();
  }, [handleBack]);

  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top, Platform.OS === "android" ? (StatusBar.currentHeight ?? 0) : 0);

  return (
    <SafeAreaView style={[styles.safeArea, { paddingTop: topInset }]} edges={["left", "right"]}>
      <StatusBar
        barStyle={isDark ? "light-content" : "dark-content"}
        backgroundColor={colors.background}
      />
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity
            onPress={handleBack}
            style={styles.headerIcon}
            accessibilityLabel="Go back"
          >
            <Feather name="arrow-left" size={24} color={colors.icon} />
          </TouchableOpacity>
          <View style={styles.headerCenter}>
            <Text style={[styles.headerBadge, { color: WARMUP_COLOR }]}>WARM UP</Text>
            <Text style={styles.headerTitle}>Configure Step</Text>
          </View>
          <TouchableOpacity onPress={continueToRun} style={styles.doneHeader}>
            <Text style={[styles.doneText, { color: WARMUP_COLOR }]}>DONE</Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          {/* Target Type: Dropdown Selector */}
          <Text style={styles.sectionLabel}>TARGET TYPE</Text>
          <TouchableOpacity
            style={[
              styles.dropdownButton,
              { borderColor: WARMUP_BORDER },
            ]}
            onPress={() => setTypeDropdownVisible(true)}
            activeOpacity={0.7}
          >
            <View style={styles.dropdownLeft}>
              <View style={[styles.dropdownIconCircle, { backgroundColor: WARMUP_LIGHT_BG }]}>
                <Feather
                  name={stepType === "duration" ? "clock" : "navigation"}
                  size={16}
                  color={WARMUP_COLOR}
                />
              </View>
              <View>
                <Text style={styles.dropdownTitle}>
                  {stepType === "duration" ? "Duration" : "Distance"}
                </Text>
                <Text style={styles.dropdownSubtitle}>
                  {stepType === "duration"
                    ? "Control warmup by time (scroller)"
                    : `Control warmup by distance (${getUnitLabel(unit)})`}
                </Text>
              </View>
            </View>
            <Feather name="chevron-down" size={18} color={colors.iconSecondary} />
          </TouchableOpacity>

          {/* Conditional Target Input */}
          <Text style={styles.sectionLabel}>
            {stepType === "duration" ? "WARMUP DURATION" : "WARMUP DISTANCE"}
          </Text>
          <View style={styles.section}>
            {stepType === "duration" ? (
              <ScrollTimePicker
                value={durationString}
                allowEmpty={true}
                onChange={(val) => setDurationString(val)}
                accentColor={WARMUP_COLOR}
                compact={true}
              />
            ) : (
              <View>
                <View style={styles.row}>
                  <TextInput
                    value={distance}
                    onChangeText={handleDistanceChange}
                    onBlur={handleDistanceBlur}
                    onSubmitEditing={handleDistanceBlur}
                    placeholder={unit === "m" ? "10" : "e.g. 1.50"}
                    placeholderTextColor={colors.placeholder}
                    keyboardType="decimal-pad"
                    style={[styles.input, styles.flex]}
                  />
                  <TouchableOpacity
                    style={styles.unitButton}
                    onPress={() => setUnitModalVisible(true)}
                  >
                    <Text style={styles.unitText}>{getUnitLabel(unit)}</Text>
                    <Feather
                      name="chevron-down"
                      size={16}
                      color={colors.iconSecondary}
                    />
                  </TouchableOpacity>
                </View>

                {unit === "m" ? (
                  <Text style={styles.inputHelper}>
                    Minimum distance for meters is 10 m (auto-adjusted).
                  </Text>
                ) : (
                  <Text style={styles.inputHelper}>
                    Max distance: {getMaxDistanceForUnit(unit)} {getUnitLabel(unit)}
                  </Text>
                )}
              </View>
            )}
          </View>

          {/* Target Pace Range */}
          <Text style={styles.sectionLabel}>TARGET PACE RANGE</Text>
          <View style={styles.section}>
            <TargetPaceRangePicker
              fasterPaceSec={fasterPaceSec}
              slowerPaceSec={slowerPaceSec}
              onChange={(faster, slower) => {
                setFasterPaceSec(faster);
                setSlowerPaceSec(slower);
              }}
              unit={unit}
              accentColor={WARMUP_COLOR}
            />
          </View>

          {/* Dynamic Result Banner */}
          <View
            style={[
              styles.resultBanner,
              { backgroundColor: WARMUP_LIGHT_BG, borderColor: WARMUP_BORDER },
            ]}
          >
            <View style={styles.resultBannerLeft}>
              <View
                style={[
                  styles.resultBannerIcon,
                  { backgroundColor: "rgba(255, 87, 34, 0.2)" },
                ]}
              >
                <Feather
                  name={stepType === "duration" ? "map-pin" : "clock"}
                  size={15}
                  color={WARMUP_COLOR}
                />
              </View>
              <View>
                <Text style={[styles.resultBannerTitle, { color: WARMUP_COLOR }]}>
                  {stepType === "duration" ? "Est. Distance" : "Est. Duration"}
                </Text>
                <Text style={styles.resultBannerSubtitle}>
                  @ {medianPaceStr} pace
                </Text>
              </View>
            </View>

            <Text style={[styles.resultBannerValue, { color: WARMUP_COLOR }]}>
              {stepType === "duration"
                ? calculatedDistanceInfo.text
                : calculatedDurationInfo.text}
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Target Type Modal */}
      <Modal
        visible={typeDropdownVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setTypeDropdownVisible(false)}
      >
        <Pressable
          style={styles.overlay}
          onPress={() => setTypeDropdownVisible(false)}
        >
          <Pressable
            style={styles.modal}
            onPress={(event) => event.stopPropagation()}
          >
            <Text style={styles.modalTitle}>SELECT TARGET TYPE</Text>

            <TouchableOpacity
              style={styles.option}
              onPress={() => selectTargetType("duration")}
            >
              <View style={styles.optionLeft}>
                <Feather
                  name="clock"
                  size={18}
                  color={stepType === "duration" ? WARMUP_COLOR : colors.iconSecondary}
                />
                <View>
                  <Text style={styles.optionText}>Duration</Text>
                  <Text style={styles.optionDescription}>
                    Control warmup by time (scroller)
                  </Text>
                </View>
              </View>
              {stepType === "duration" && (
                <Feather name="check" size={20} color={WARMUP_COLOR} />
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.option}
              onPress={() => selectTargetType("distance")}
            >
              <View style={styles.optionLeft}>
                <Feather
                  name="navigation"
                  size={18}
                  color={stepType === "distance" ? WARMUP_COLOR : colors.iconSecondary}
                />
                <View>
                  <Text style={styles.optionText}>Distance</Text>
                  <Text style={styles.optionDescription}>
                    Control warmup by distance (text box)
                  </Text>
                </View>
              </View>
              {stepType === "distance" && (
                <Feather name="check" size={20} color={WARMUP_COLOR} />
              )}
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Unit Modal */}
      <Modal
        visible={unitModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setUnitModalVisible(false)}
      >
        <Pressable
          style={styles.overlay}
          onPress={() => setUnitModalVisible(false)}
        >
          <Pressable
            style={styles.modal}
            onPress={(event) => event.stopPropagation()}
          >
            <Text style={styles.modalTitle}>DISTANCE UNIT</Text>
            {unitOptions.map((option) => (
              <TouchableOpacity
                key={option.value}
                style={styles.option}
                onPress={() => selectUnit(option.value)}
              >
                <Text style={styles.optionText}>{option.label}</Text>
                {unit === option.value && (
                  <Feather name="check" size={21} color={WARMUP_COLOR} />
                )}
              </TouchableOpacity>
            ))}
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

export default function CustomWorkoutEntry() {
  const { step } = useLocalSearchParams<{ step?: string }>();
  if (step === 'warmup') return <CustomWorkoutWarmUp />;
  if (step === 'overview') return <CustomWorkoutOverview />;
  return <CustomWorkoutCards />;
}

const createStyles = (colors: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    safeArea: { flex: 1, backgroundColor: colors.background },
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      minHeight: 52,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingVertical: 6,
      backgroundColor: colors.background,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    headerIcon: { width: 48 },
    headerCenter: { alignItems: "center" },
    headerBadge: {
      fontSize: 10,
      fontWeight: "700",
      letterSpacing: 1,
    },
    headerTitle: { color: colors.textPrimary, fontSize: 17, fontWeight: "700" },
    doneHeader: { minWidth: 48, alignItems: "flex-end" },
    doneText: { fontSize: 14, fontWeight: "800" },
    content: { paddingBottom: 16 },

    // Target Type Dropdown
    dropdownButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: WARMUP_BORDER,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 10,
      marginHorizontal: 16,
      marginBottom: 4,
    },
    dropdownLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    dropdownIconCircle: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
    },
    dropdownTitle: {
      color: colors.textPrimary,
      fontSize: 15,
      fontWeight: "700",
    },
    dropdownSubtitle: {
      color: colors.textTertiary,
      fontSize: 11,
      marginTop: 1,
    },

    sectionLabel: {
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: 6,
      color: colors.textSecondary,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 0.8,
    },
    section: {
      padding: 12,
      backgroundColor: colors.surface,
      marginHorizontal: 16,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
    },
    label: { marginBottom: 6, color: colors.textPrimary, fontSize: 12, fontWeight: "600" },
    input: {
      minHeight: 44,
      height: 44,
      paddingHorizontal: 12,
      color: colors.textPrimary,
      backgroundColor: colors.surfaceRaised,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
      fontSize: 15,
    },
    notesInput: { minHeight: 44, textAlignVertical: "top", paddingTop: 8 },
    row: { flexDirection: "row", gap: 8 },
    flex: { flex: 1 },
    inputHelper: { color: colors.textTertiary, fontSize: 10, marginTop: 6 },

    unitButton: {
      minWidth: 76,
      height: 44,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 10,
      backgroundColor: colors.surfaceRaised,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
    },
    unitText: { color: colors.textPrimary, fontSize: 14, fontWeight: "600" },

    // Result Banner
    resultBanner: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginHorizontal: 16,
      marginTop: 12,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 12,
      borderWidth: 1,
    },
    resultBannerLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    resultBannerIcon: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
    },
    resultBannerTitle: {
      fontSize: 12,
      fontWeight: "700",
    },
    resultBannerSubtitle: {
      color: colors.textTertiary,
      fontSize: 10,
      marginTop: 1,
    },
    resultBannerValue: {
      fontSize: 17,
      fontWeight: "800",
      letterSpacing: 0.5,
    },

    // Modals
    overlay: {
      flex: 1,
      justifyContent: "center",
      padding: 24,
      backgroundColor: colors.overlay,
    },
    modal: {
      overflow: "hidden",
      backgroundColor: colors.surfaceRaised,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
    },
    modalTitle: {
      padding: 20,
      color: colors.textSecondary,
      fontSize: 13,
      fontWeight: "700",
      letterSpacing: 0.5,
    },
    option: {
      minHeight: 56,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingVertical: 12,
      borderTopWidth: 1,
      borderTopColor: colors.divider,
    },
    optionLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    optionText: { color: colors.textPrimary, fontSize: 16, fontWeight: "600" },
    optionDescription: { color: colors.textTertiary, fontSize: 12, marginTop: 2 },
  });
