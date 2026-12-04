import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import WheelPicker, {
  type RenderItemProps,
  type WheelPickerProps,
} from '@quidone/react-native-wheel-picker';
import * as Haptics from 'expo-haptics';
import { useAudioPlayer } from 'expo-audio';
import { useTheme } from '../contexts/ThemeContext';
import {
  calculateRolloverTime,
  DEFAULT_TIME_VALUE,
  formatTimeValue,
  isTimePickerValueEcho,
  parseTimeValue,
  type TimeParts,
} from '../src/utils/timePickerUtils';
export {
  calculateRolloverTime,
  DEFAULT_TIME_VALUE,
  formatTimeValue,
  parseTimeValue,
  type TimeParts,
};

interface ScrollTimePickerProps {
  label?: string;
  value?: string;
  allowEmpty?: boolean;
  hint?: string;
  error?: string;
  onChange: (value: string) => void;
  maxHours?: number;
  accentColor?: string;
  compact?: boolean;
}

const ITEM_HEIGHT = 50;
const VISIBLE_ITEMS = 3;
const PICKER_HEIGHT = ITEM_HEIGHT * VISIBLE_ITEMS;
const CENTER_CYCLE = 1;
const CYCLE_COUNT = 3;
const WHEEL_FEEDBACK_INTERVAL_MS = 55;
const MAX_PARENT_ECHO_HISTORY = 64;
type WheelAxis = 'hours' | 'minutes' | 'seconds';
type WheelItem = { value: number; label: string };
const MemoizedWheelPicker = React.memo(WheelPicker) as React.MemoExoticComponent<
  React.ComponentType<WheelPickerProps<WheelItem>>
>;

const makeItems = (length: number, unit: string): WheelItem[] =>
  Array.from({ length }, (_, value) => ({
    value,
    label: `${String(value).padStart(2, '0')}${unit}`,
  }));

const makeLoopingItems = (unit: string): WheelItem[] =>
  Array.from({ length: CYCLE_COUNT * 60 }, (_, value) => ({
    value,
    label: `${String(value % 60).padStart(2, '0')}${unit}`,
  }));

export const ScrollTimePicker: React.FC<ScrollTimePickerProps> = ({
  label,
  value,
  allowEmpty = false,
  hint,
  error,
  onChange,
  maxHours = 99,
  accentColor,
  compact = false,
}) => {
  const { colors } = useTheme();
  const highlightColor = accentColor || colors.primary;
  const tickPlayer = useAudioPlayer(require('../assets/audio/assessment-wheel-tick.wav'));
  const initialTime = parseTimeValue(value, maxHours, allowEmpty);
  const [time, setTime] = useState<TimeParts>(initialTime);
  const [wheelIndices, setWheelIndices] = useState({
    hours: initialTime.hours,
    minutes: CENTER_CYCLE * 60 + initialTime.minutes,
    seconds: CENTER_CYCLE * 60 + initialTime.seconds,
  });
  const [wheelKeyVersions, setWheelKeyVersions] = useState({
    hours: 0,
    minutes: 0,
    seconds: 0,
  });
  const wheelIndicesRef = useRef(wheelIndices);
  const wheelKeyVersionsRef = useRef(wheelKeyVersions);
  const timeRef = useRef(time);
  const previewTimeRef = useRef(time);
  const previewIndicesRef = useRef(wheelIndices);
  const onChangeRef = useRef(onChange);
  const isWheelInteractingRef = useRef(false);
  const lastEmittedTimeRef = useRef<string | null>(null);
  const emittedTimeValuesRef = useRef(new Map<string, number>());
  const didApplyDefaultRef = useRef(false);
  const lastWheelFeedbackAtRef = useRef(0);
  const tickSeekPendingRef = useRef(false);

  const hours = useMemo(() => makeItems(maxHours + 1, 'h'), [maxHours]);
  const minutes = useMemo(() => makeLoopingItems('m'), []);
  const seconds = useMemo(() => makeLoopingItems('s'), []);
  const selectedTime = formatTimeValue(time);
  const renderWheelItem = useCallback(({ item }: RenderItemProps<WheelItem>) => (
    <Text allowFontScaling={false} style={[styles.itemText, { color: colors.textTertiary }]}>
      {item.label}
    </Text>
  ), [colors.textTertiary]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    // Expo Audio exposes volume as a mutable player property.
    // eslint-disable-next-line react-hooks/immutability
    tickPlayer.volume = 0.12;
  }, [tickPlayer]);

  const emitTimeValue = useCallback((formatted: string) => {
    const now = Date.now();
    const emittedValues = emittedTimeValuesRef.current;
    for (const [emittedValue, emittedAt] of emittedValues) {
      if (now - emittedAt >= 2000) emittedValues.delete(emittedValue);
    }
    emittedValues.delete(formatted);
    emittedValues.set(formatted, now);
    while (emittedValues.size > MAX_PARENT_ECHO_HISTORY) {
      const oldestValue = emittedValues.keys().next().value;
      if (oldestValue === undefined) break;
      emittedValues.delete(oldestValue);
    }

    lastEmittedTimeRef.current = formatted;
    onChangeRef.current(formatted);
  }, []);

  const playWheelFeedback = useCallback(() => {
    const now = Date.now();
    if (now - lastWheelFeedbackAtRef.current < WHEEL_FEEDBACK_INTERVAL_MS) return;
    lastWheelFeedbackAtRef.current = now;

    if (!tickSeekPendingRef.current) {
      tickSeekPendingRef.current = true;
      void tickPlayer.seekTo(0)
        .then(() => tickPlayer.play())
        .catch((error) => {
          console.warn('[ScrollTimePicker] Could not play wheel tick sound.', error);
        })
        .finally(() => {
          tickSeekPendingRef.current = false;
        });
    }

    const feedback = Platform.OS === 'android'
      ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Segment_Frequent_Tick)
      : Haptics.selectionAsync();
    void feedback.catch((error) => {
      console.warn('[ScrollTimePicker] Could not play wheel haptic feedback.', error);
    });
  }, [tickPlayer]);

  const setIndices = useCallback((
    nextTime: TimeParts,
    activeAxis?: WheelAxis,
    activeIndex?: number,
  ) => {
    const nextIndices = { ...wheelIndicesRef.current };
    const nextKeyVersions = { ...wheelKeyVersionsRef.current };
    (['hours', 'minutes', 'seconds'] as const).forEach((axis) => {
      const currentIndex = nextIndices[axis];
      const nextValue = nextTime[axis];

      if (axis === activeAxis && activeIndex !== undefined) {
        const isLoopingAxis = axis !== 'hours';
        const atLoopEdge = isLoopingAxis
          && (activeIndex === 0 || activeIndex === CYCLE_COUNT * 60 - 1);
        nextIndices[axis] = atLoopEdge
          ? CENTER_CYCLE * 60 + nextValue
          : activeIndex;
        if (atLoopEdge) nextKeyVersions[axis] += 1;
        return;
      }

      if (axis === 'hours') {
        if (activeAxis || currentIndex !== nextValue) {
          nextIndices.hours = nextValue;
          if (currentIndex !== nextValue) nextKeyVersions.hours += 1;
        }
        return;
      }

      if (activeAxis && currentIndex % 60 === nextValue) return;
      const centeredIndex = CENTER_CYCLE * 60 + nextValue;
      if (currentIndex !== centeredIndex) nextKeyVersions[axis] += 1;
      nextIndices[axis] = centeredIndex;
    });

    wheelIndicesRef.current = nextIndices;
    wheelKeyVersionsRef.current = nextKeyVersions;
    previewIndicesRef.current = nextIndices;
    previewTimeRef.current = nextTime;
    timeRef.current = nextTime;
    isWheelInteractingRef.current = false;
    setWheelIndices(nextIndices);
    setWheelKeyVersions(nextKeyVersions);
  }, []);

  const previewAxis = useCallback((axis: WheelAxis, index: number) => {
    isWheelInteractingRef.current = true;
    const previousIndex = previewIndicesRef.current[axis];
    const { nextTime } = calculateRolloverTime(
      previewTimeRef.current,
      axis,
      index,
      previousIndex,
      maxHours,
    );
    previewTimeRef.current = nextTime;
    previewIndicesRef.current = {
      ...previewIndicesRef.current,
      [axis]: index,
    };
    timeRef.current = nextTime;
    setTime(nextTime);
    playWheelFeedback();

    const formatted = formatTimeValue(nextTime);
    if (formatted !== lastEmittedTimeRef.current) {
      emitTimeValue(formatted);
    }
  }, [emitTimeValue, maxHours, playWheelFeedback]);

  const commitAxis = useCallback((axis: WheelAxis, index: number) => {
    if (index !== previewIndicesRef.current[axis]) {
      const { nextTime } = calculateRolloverTime(
        previewTimeRef.current,
        axis,
        index,
        previewIndicesRef.current[axis],
        maxHours,
      );
      previewTimeRef.current = nextTime;
      previewIndicesRef.current = {
        ...previewIndicesRef.current,
        [axis]: index,
      };
      timeRef.current = nextTime;
      setTime(nextTime);
      playWheelFeedback();
    }

    const nextTime = previewTimeRef.current;
    const formatted = formatTimeValue(nextTime);
    timeRef.current = nextTime;
    setTime(nextTime);
    setIndices(nextTime, axis, index);
    emitTimeValue(formatted);
  }, [emitTimeValue, maxHours, playWheelFeedback, setIndices]);

  useEffect(() => {
    if (!value && !allowEmpty) return;
    const nextTime = parseTimeValue(value, maxHours, allowEmpty);
    const formatted = formatTimeValue(nextTime);
    if (
      isTimePickerValueEcho(
        value,
        emittedTimeValuesRef.current,
        isWheelInteractingRef.current,
        Date.now(),
      )
    ) return;
    const wheelIndicesMatchTime = wheelIndicesRef.current.hours === nextTime.hours
      && wheelIndicesRef.current.minutes % 60 === nextTime.minutes
      && wheelIndicesRef.current.seconds % 60 === nextTime.seconds;
    if (formatTimeValue(timeRef.current) === formatted && wheelIndicesMatchTime) return;

    lastEmittedTimeRef.current = null;
    setIndices(nextTime);
    setTime(nextTime);
  }, [allowEmpty, maxHours, setIndices, value]);

  useEffect(() => {
    if (!allowEmpty && !value && !didApplyDefaultRef.current) {
      didApplyDefaultRef.current = true;
      const formatted = formatTimeValue(timeRef.current);
      emitTimeValue(formatted);
    }
  }, [allowEmpty, emitTimeValue, onChange, value]);

  const onHoursChanging = useCallback(({ item }: { item: WheelItem }) => {
    previewAxis('hours', item.value);
  }, [previewAxis]);
  const onMinutesChanging = useCallback(({ item }: { item: WheelItem }) => {
    previewAxis('minutes', item.value);
  }, [previewAxis]);
  const onSecondsChanging = useCallback(({ item }: { item: WheelItem }) => {
    previewAxis('seconds', item.value);
  }, [previewAxis]);
  const onHoursChanged = useCallback(({ item }: { item: WheelItem }) => {
    commitAxis('hours', item.value);
  }, [commitAxis]);
  const onMinutesChanged = useCallback(({ item }: { item: WheelItem }) => {
    commitAxis('minutes', item.value);
  }, [commitAxis]);
  const onSecondsChanged = useCallback(({ item }: { item: WheelItem }) => {
    commitAxis('seconds', item.value);
  }, [commitAxis]);

  return (
    <View style={[styles.card, compact && styles.cardCompact]}>
      {label ? <Text style={[styles.label, { color: colors.text }]}>{label}</Text> : null}
      {hint ? <Text style={[styles.hint, { color: colors.textSecondary }]}>{hint}</Text> : null}

      <View
        style={[
          styles.pickerContainer,
          {
            height: PICKER_HEIGHT,
            borderRadius: compact ? 12 : 20,
            backgroundColor: colors.surface,
            borderColor: accentColor ? `${accentColor}35` : colors.border,
          },
        ]}
      >
        <View
          pointerEvents="none"
          style={[
            styles.highlightOverlay,
            { backgroundColor: `${highlightColor}10`, borderColor: `${highlightColor}2E` },
          ]}
        />
        <MemoizedWheelPicker
          key={`hours-${wheelKeyVersions.hours}`}
          data={hours}
          value={wheelIndices.hours}
          width="auto"
          itemHeight={ITEM_HEIGHT}
          visibleItemCount={VISIBLE_ITEMS}
          enableScrollByTapOnItem
          renderItem={renderWheelItem}
          renderOverlay={null}
          onValueChanging={onHoursChanging}
          onValueChanged={onHoursChanged}
          style={styles.wheel}
          itemTextStyle={styles.itemText}
          testID="time-picker-hours"
        />
        <Text allowFontScaling={false} style={[styles.separator, { color: colors.textPrimary }]}>:</Text>
        <MemoizedWheelPicker
          key={`minutes-${wheelKeyVersions.minutes}`}
          data={minutes}
          value={wheelIndices.minutes}
          width="auto"
          itemHeight={ITEM_HEIGHT}
          visibleItemCount={VISIBLE_ITEMS}
          enableScrollByTapOnItem
          renderItem={renderWheelItem}
          renderOverlay={null}
          onValueChanging={onMinutesChanging}
          onValueChanged={onMinutesChanged}
          style={styles.wheel}
          itemTextStyle={styles.itemText}
          testID="time-picker-minutes"
        />
        <Text allowFontScaling={false} style={[styles.separator, { color: colors.textPrimary }]}>:</Text>
        <MemoizedWheelPicker
          key={`seconds-${wheelKeyVersions.seconds}`}
          data={seconds}
          value={wheelIndices.seconds}
          width="auto"
          itemHeight={ITEM_HEIGHT}
          visibleItemCount={VISIBLE_ITEMS}
          enableScrollByTapOnItem
          renderItem={renderWheelItem}
          renderOverlay={null}
          onValueChanging={onSecondsChanging}
          onValueChanged={onSecondsChanged}
          style={styles.wheel}
          itemTextStyle={styles.itemText}
          testID="time-picker-seconds"
        />
      </View>

      <View style={[compact ? styles.selectedTimeContainerCompact : styles.selectedTimeContainer, {
        backgroundColor: colors.surfaceRaised,
        borderColor: accentColor ? `${accentColor}44` : colors.border,
      }]}>
        <Text style={[compact ? styles.selectedLabelCompact : styles.selectedLabel, { color: colors.textSecondary }]}>
          Selected:
        </Text>
        <Text allowFontScaling={false} style={[compact ? styles.selectedTimeCompact : styles.selectedTime, {
          color: accentColor || colors.textPrimary,
        }]}>
          {selectedTime}
        </Text>
      </View>

      {error ? <Text style={styles.errorText}>{error}</Text> : null}
    </View>
  );
};

const styles = StyleSheet.create({
  card: { marginTop: 8, marginBottom: 8 },
  cardCompact: { marginTop: 6, marginBottom: 6 },
  label: { fontSize: 13, fontWeight: '600', marginBottom: 6 },
  hint: { fontSize: 12, marginBottom: 10 },
  pickerContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#111111',
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: 1,
    position: 'relative',
  },
  wheel: { flex: 1, minWidth: 0, height: PICKER_HEIGHT, zIndex: 1 },
  itemText: {
    color: '#FFFFFF',
    fontSize: 18,
    lineHeight: ITEM_HEIGHT,
    fontVariant: ['tabular-nums'],
    fontWeight: '500',
    textAlign: 'center',
    includeFontPadding: false,
  },
  separator: {
    width: 16,
    flexShrink: 0,
    fontSize: 18,
    lineHeight: ITEM_HEIGHT,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
    textAlign: 'center',
    includeFontPadding: false,
    zIndex: 2,
  },
  highlightOverlay: {
    position: 'absolute',
    top: (PICKER_HEIGHT - ITEM_HEIGHT) / 2,
    left: 0,
    right: 0,
    height: ITEM_HEIGHT,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    zIndex: 0,
  },
  selectedTimeContainer: {
    marginTop: 16,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  selectedTimeContainerCompact: {
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  selectedLabel: { fontSize: 13, fontWeight: '500' },
  selectedLabelCompact: { fontSize: 12, fontWeight: '500' },
  selectedTime: { fontSize: 16, lineHeight: 22, fontVariant: ['tabular-nums'], fontWeight: '600', letterSpacing: 2 },
  selectedTimeCompact: { fontSize: 14, lineHeight: 20, fontVariant: ['tabular-nums'], fontWeight: '700', letterSpacing: 1.5 },
  errorText: { color: '#FF5252', fontSize: 12, marginTop: 8, fontWeight: '400' },
});
