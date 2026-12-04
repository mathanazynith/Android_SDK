import { Feather } from "@expo/vector-icons";
import { router } from "expo-router";
import React, { useEffect, useMemo, useState } from "react";
import {
  TextInput as RNTextInput,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Reanimated, { ZoomIn, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import DatePicker from "../../../app/(app)/questionnaire/QuestionTypes/DatePicker";
import DistanceTimePaceSelector, { getDistanceInKilometers } from "../../../app/(app)/questionnaire/QuestionTypes/DistanceTimePaceSelector";
import PlanSelection from "../../../app/(app)/questionnaire/QuestionTypes/PlanSelection";
import RecentLongRun from "../../../app/(app)/questionnaire/QuestionTypes/RecentLongRun";
import YesNo, {
  getYesNoOptionValues,
  getYesNoValue,
} from "../../../app/(app)/questionnaire/QuestionTypes/YesNo";
import EventRegistration, { RacePredictionCard, type RacePrediction } from "../../../app/(app)/questionnaire/components/QuestionTypes/EventRegistration";
import MotionEntrance from "../../../components/MotionEntrance";
import { ScrollTimePicker } from "../../../components/ScrollTimePicker";
import { RunningLoader } from "../../../components/common/RunningLoader";
import AssessmentScreenBackground from "../../../components/AssessmentScreenBackground";
import { useQuestionnaire } from "../../../contexts/QuestionnaireContext";
import { BRAND_GREEN, useTheme } from "../../../contexts/ThemeContext";
import { assessmentAPI } from "../../../service/api";
import { useAuth } from "../../../service/auth";
import type { Question } from "../../../service/questionnaire/questionnaireService";
import { getDistanceUnitCode } from "../../../utils/distanceUnit";
import {
  getAvailableEventDate,
  getInsufficientTrainingTimeMessage,
  getQuestionClientValidationMessages,
} from "../../../utils/questionnaireValidation";
import { calculatePace, timeToSeconds } from "../../../utils/validators";

const AnimatedAnswerOption = Reanimated.createAnimatedComponent(TouchableOpacity);

const AssessmentProgressFill = ({ progress }: { progress: number }) => {
  const reduceMotion = useReducedMotion();
  const progressValue = useSharedValue(progress);

  useEffect(() => {
    progressValue.value = reduceMotion ? progress : withTiming(progress, { duration: 420 });
  }, [progress, progressValue, reduceMotion]);

  const animatedStyle = useAnimatedStyle(() => ({ width: `${progressValue.value}%` }));
  return <Reanimated.View style={[styles.progressFill, animatedStyle, { backgroundColor: BRAND_GREEN }]} />;
};

const AssessmentNextButton = ({
  disabled,
  isSubmitting,
  backgroundColor,
  disabledTextColor,
  onPress,
}: {
  disabled: boolean;
  isSubmitting: boolean;
  backgroundColor: string;
  disabledTextColor: string;
  onPress: () => void;
}) => {
  return (
    <TouchableOpacity
      style={[
        styles.button,
        styles.nextButton,
        { backgroundColor },
        { opacity: disabled ? 0.42 : 1 },
      ]}
      onPress={onPress}
      disabled={disabled}
      activeOpacity={1}
      accessibilityState={{ disabled }}
    >
      <Text style={[styles.buttonText, disabled && { color: disabledTextColor }]}>
        {isSubmitting ? "Submitting..." : "Next"}
      </Text>
      <Feather name="arrow-right" size={18} color={disabled ? disabledTextColor : "#1A1A1A"} />
    </TouchableOpacity>
  );
};

// Helper to get numeric ID
const getNumericId = (id: number | string): number => {
  if (typeof id === "number") return id;
  const numeric = id.replace(/\D/g, "");
  return parseInt(numeric, 10);
};

const getUnsupportedRacePredictionMessage = (prediction?: RacePrediction | null) => {
  const status = String(prediction?.goal_status ?? "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  const isUnsupported = Boolean(prediction?.validation_error)
    || /UNSUPPORTED|NOT_SUPPORTED|NOT_CURRENTLY_SUPPORTED|NOT_FEASIBLE|UNACHIEVABLE/.test(status);
  if (!isUnsupported) return null;
  return prediction?.validation_error || prediction?.message || "This goal is not currently supported.";
};

const isRacePredictionResponse = (data: unknown): data is RacePrediction => {
  if (!data || typeof data !== "object") return false;
  const prediction = data as RacePrediction;
  return "goal_status" in prediction
    || "predicted_time" in prediction
    || "validation_error" in prediction
    || getAvailableEventDate(data) !== null;
};

// SingleChoice component
const SingleChoice = ({ options, selectedValue, onSelect, stacked = false }: any) => {
  const { colors } = useTheme();
  const reduceMotion = useReducedMotion();
  return (
    <View style={stacked ? styles.dayOptionsContainer : styles.optionsContainer}>
      {options.map((opt: any) => {
        const selected = selectedValue === opt.value;
        return (
        <AnimatedAnswerOption
          key={`${opt.id}-${selected ? "selected" : "idle"}`}
          entering={!reduceMotion && selected ? ZoomIn.duration(180) : undefined}
          style={[
            styles.optionButton,
            { backgroundColor: colors.surface, borderColor: colors.border },
            stacked && styles.dayOptionButton,
            selected && styles.optionSelected,
          ]}
          accessibilityRole="radio"
          accessibilityState={{ selected }}
          onPress={() => {
            if (!selected) {
              onSelect(opt.value);
            }
          }}
        >
          <View style={[styles.optionContent, stacked && styles.optionContentFullWidth]}>
            <Text style={[styles.optionText, stacked && styles.optionTextFullWidth, { color: colors.text }, selected && styles.optionSelectedText]}>{opt.label}</Text>
            {selected && <Feather style={styles.optionCheck} name="check-circle" size={20} color="#0D0D0D" />}
          </View>
        </AnimatedAnswerOption>
        );
      })}
    </View>
  );
};

// Generic renderer for a question
const QuestionField = ({
  question,
  value,
  unit,
  customValues,
  onAnswer,
  onCustomChange,
  computedResponses,
  goalPacePreview,
  maxDistanceKm,
  allQuestions,
  allAnswers,
  racePrediction,
  minimumEventDate,
  isRacePredictionLoading,
  racePredictionError,
  backendValidationMessages = [],
  localValidationMessages = [],
}: any) => {
  const { colors } = useTheme();
  const reduceMotion = useReducedMotion();
  const {
    id,
    type: rawType,
    question: questionText,
    options,
    placeholder,
    isRequired,
  } = question;
  const type = String(rawType ?? "").toLowerCase();
  const timeValidationMessage = localValidationMessages.find((message: string) =>
    /time|hours|minutes|seconds/i.test(message)
  );
  const racePredictionValidationMessage = getUnsupportedRacePredictionMessage(racePrediction);
  const distanceValidationMessage = localValidationMessages.find((message: string) =>
    !/time|hours|minutes|seconds/i.test(message)
  );
  const questionSurface = { backgroundColor: colors.card, borderColor: colors.border };
  const questionHeading = { color: colors.textPrimary };
  const questionIdentifier = `${questionText ?? ""} ${question.slug ?? ""}`;
  const isPrimaryRunningGoal = question.isGoalQuestion === true || /primary\s+running\s+goal|what\s+is\s+your\s+goal/i.test(questionIdentifier);
  const isTargetFinishTime = /target\s+finish\s+time|goal[_\s-]*target[_\s-]*time|target.*time.*goal/i.test(questionIdentifier);
  const isGoalTargetPace = /goal[_\s-]*target[_\s-]*pace|goal.*target.*pace/i.test(questionIdentifier);
  const yesNoOptionValues = getYesNoOptionValues(options);
  const normalizedQuestionText = String(questionText ?? "").toLowerCase();
  const isRunningDaysQuestion =
    type === "multiple" && /which days of the week.*usually run/.test(normalizedQuestionText);
  const isDaysPerWeekCountQuestion = /how many days per week.*run/.test(normalizedQuestionText);
  const isLongRunDayQuestion =
    /which of your running days.*long run/.test(normalizedQuestionText);

  const getStoredAnswer = (sourceQuestion: any) => {
    if (!sourceQuestion) return undefined;
    const key = String(sourceQuestion.backendId ?? getNumericId(sourceQuestion.id));
    return allAnswers?.[key]?.value;
  };

  const runningDaysQuestion = allQuestions?.find((candidate: any) =>
    String(candidate.type ?? "").toLowerCase() === "multiple" &&
    /which days of the week.*usually run/.test(String(candidate.question ?? "").toLowerCase())
  );
  const selectedRunningDayValues = Array.isArray(getStoredAnswer(runningDaysQuestion))
    ? getStoredAnswer(runningDaysQuestion)
    : [];
  const selectedRunningDayLabels = new Set(
    (runningDaysQuestion?.options ?? [])
      .filter((option: any) => selectedRunningDayValues.map(String).includes(String(option.value)))
      .map((option: any) => String(option.label ?? option.text ?? "").trim().toLowerCase())
  );
  const visibleOptions = isLongRunDayQuestion
    ? (options ?? []).filter((option: any) =>
        selectedRunningDayLabels.has(String(option.label ?? option.text ?? "").trim().toLowerCase())
      )
    : options ?? [];

  const resolveComputedValue = () => {
    const responseCandidates = [
      computedResponses?.[id],
      computedResponses?.[String(id).replace(/^q/i, "")],
      computedResponses?.[String(id).toLowerCase()],
      computedResponses?.[String(question.backendId ?? id)],
      computedResponses?.[String(question.backendId ?? "").replace(/^q/i, "")],
    ];

    for (const candidate of responseCandidates) {
      if (candidate !== undefined && candidate !== null && candidate !== "") {
        return candidate;
      }
    }

    return value;
  };

  const resolvedValue = resolveComputedValue();


  // Page 5 uses ordinary backend question types, so route only its two
  // identified questions through the same Page 2 primitives.
  if (isPrimaryRunningGoal) {
    return (
      <View style={[styles.questionContainer, { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1 }]}>
        <Text style={[styles.questionText, { color: colors.text }]}>
          {questionText}
          {isRequired && <Text style={styles.requiredStar}> *</Text>}
        </Text>
        <DistanceTimePaceSelector
          title={question.title || questionText}
          subtitle={question.subTitle || question.description || question.helperText}
          options={options || []}
          selectedValue={value}
          onSelect={(val: string, nextCustomValues?: Record<string, any> | null) =>
            onAnswer(id, val, undefined, nextCustomValues)
          }
          customValues={customValues}
          onCustomChange={(field: string, nextValue: string) =>
            onCustomChange(id, field, nextValue)
          }
          distanceField="distance"
          timeField="time"
          paceField="pace"
          distanceLabel={question.fieldLabels?.distance || question.label}
          customDistanceLabel={question.fieldLabels?.customDistance || question.label}
          optionsHint={question.fieldLabels?.optionsHint || question.description}
          showHeader={false}
          showTimeInput={false}
          showPace={false}
          maxDistanceKm={maxDistanceKm}
          distanceError={distanceValidationMessage}
        />
      </View>
    );
  }

  if (isTargetFinishTime) {
    return (
      <View style={[styles.questionContainer, questionSurface, { borderWidth: 1 }]}>
        <Text style={[styles.questionText, questionHeading]}>
          {questionText}
          {isRequired && <Text style={styles.requiredStar}> *</Text>}
        </Text>
        <ScrollTimePicker
          value={value}
          allowEmpty={question.isRequired && !value}
          error={localValidationMessages[0] ?? racePredictionValidationMessage}
          onChange={(nextValue) => onAnswer(id, nextValue)}
        />
      </View>
    );
  }

  // The long-run-day answer is intentionally single-select, even if legacy
  // question metadata describes it as a multiple-choice field.
  if (isLongRunDayQuestion) {
    return (
      <View style={[styles.questionContainer, questionSurface, { borderWidth: 1 }]}>
        <Text style={[styles.questionText, questionHeading]}>
          {questionText}
          {isRequired && <Text style={styles.requiredStar}> *</Text>}
        </Text>
        <SingleChoice
          options={visibleOptions}
          selectedValue={value}
          stacked
          onSelect={(val: string) => onAnswer(id, val)}
        />
      </View>
    );
  }

  switch (type) {
    case "single":
      if (yesNoOptionValues) {
        return (
          <View style={[styles.questionContainer, questionSurface, { borderWidth: 1 }]}>
            <Text style={[styles.questionText, questionHeading]}>
              {questionText}
              {isRequired && <Text style={styles.requiredStar}> *</Text>}
            </Text>
            <YesNo
              value={getYesNoValue(value, yesNoOptionValues)}
              onChange={(isYes) =>
                onAnswer(id, String((isYes ? yesNoOptionValues.yes : yesNoOptionValues.no).value))
              }
            />
          </View>
        );
      }
      return (
        <View style={[styles.questionContainer, questionSurface, { borderWidth: 1 }]}>
          <Text style={[styles.questionText, questionHeading]}>
            {questionText}
            {isRequired && <Text style={styles.requiredStar}> *</Text>}
          </Text>
          <SingleChoice
            options={visibleOptions}
            selectedValue={value}
            stacked={isLongRunDayQuestion || isDaysPerWeekCountQuestion}
            onSelect={(val: string) => onAnswer(id, val)}
          />
        </View>
      );

    case "yesno":
      return (
        <View style={[styles.questionContainer, questionSurface, { borderWidth: 1 }]}>
          <Text style={[styles.questionText, questionHeading]}>
            {questionText}
            {isRequired && <Text style={styles.requiredStar}> *</Text>}
          </Text>
          <YesNo
            value={getYesNoValue(value)}
            onChange={(val: boolean) => onAnswer(id, val)}
          />
        </View>
      );

    case "multiple":
      return (
        <View style={[styles.questionContainer, questionSurface, { borderWidth: 1 }]}>
          <Text style={[styles.questionText, questionHeading]}>
            {questionText}
            {isRequired && <Text style={styles.requiredStar}> *</Text>}
          </Text>
          <View style={isRunningDaysQuestion ? styles.dayOptionsContainer : styles.optionsContainer}>
            {visibleOptions.map((opt: any) => {
              const selected = Array.isArray(value) && value.includes(opt.value);
              return (
                <AnimatedAnswerOption
                  key={`${opt.id}-${selected ? "selected" : "idle"}`}
                  entering={!reduceMotion && selected ? ZoomIn.duration(180) : undefined}
                  style={[
                    styles.optionButton,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                    isRunningDaysQuestion && styles.dayOptionButton,
                    selected && styles.optionSelected,
                  ]}
                  accessibilityRole="checkbox"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    let newVal = Array.isArray(value) ? [...value] : [];
                    if (selected) {
                      newVal = newVal.filter(v => v !== opt.value);
                    } else {
                      newVal.push(opt.value);
                    }
                    onAnswer(id, newVal);
                  }}
                >
                  <View style={[styles.optionContent, isRunningDaysQuestion && styles.optionContentFullWidth]}>
                    <Text style={[styles.optionText, isRunningDaysQuestion && styles.optionTextFullWidth, { color: colors.text }, selected && styles.optionSelectedText]}>{opt.label}</Text>
                    {selected && <Feather style={styles.optionCheck} name="check-circle" size={20} color="#0D0D0D" />}
                  </View>
                </AnimatedAnswerOption>
              );
            })}
          </View>
          {isRunningDaysQuestion && backendValidationMessages[0] ? (
            <View style={styles.validationTooltip} accessibilityRole="alert">
              <Feather name="info" size={16} color="#A33A18" />
              <Text style={styles.validationTooltipText}>{backendValidationMessages[0]}</Text>
            </View>
          ) : null}
        </View>
      );

    case "text":
    case "number":
    case "time":
    case "computed":
    case "calculated_pace":
      return (
        <View style={[styles.questionContainer, questionSurface, { borderWidth: 1 }]}>
          <Text style={[styles.questionText, questionHeading]}>
            {questionText}
            {isRequired && <Text style={styles.requiredStar}> *</Text>}
          </Text>
          {type === "computed" || type === "calculated_pace" ? (
            <Text style={styles.computedValue}>
              {isGoalTargetPace && goalPacePreview
                ? goalPacePreview
                : computedResponses?.[question.slug ?? id] !== undefined
                ? String(computedResponses[question.slug ?? id])
                : customValues?.derivedValue !== undefined
                ? String(customValues.derivedValue)
                : typeof resolvedValue === "object"
                ? JSON.stringify(resolvedValue)
                : String(resolvedValue ?? "Computed automatically")}
            </Text>
          ) : (
            <RNTextInput
              style={[styles.textInput, { backgroundColor: colors.surfaceRaised, borderColor: colors.border, color: colors.text }]}
              value={value || ""}
              onChangeText={(text) => onAnswer(id, text)}
              placeholder={placeholder || "Enter your answer..."}
              keyboardType={type === "number" ? "numeric" : "default"}
            />
          )}
        </View>
      );

    case "dropdown":
      return (
        <View style={[styles.questionContainer, questionSurface, { borderWidth: 1 }]}>
          <Text style={[styles.questionText, questionHeading]}>
            {questionText}
            {isRequired && <Text style={styles.requiredStar}> *</Text>}
          </Text>
          <View style={styles.dropdownContainer}>
            {options?.map((opt: any) => {
              const selected = value === opt.value;
              return (
              <TouchableOpacity
                key={opt.id}
                style={[styles.dropdownItem, { backgroundColor: colors.surface, borderBottomColor: colors.border }, selected && styles.optionSelected]}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                onPress={() => onAnswer(id, opt.value)}
              >
                <View style={[styles.optionContent, styles.optionContentFullWidth]}>
                  <Text style={[styles.optionText, styles.optionTextFullWidth, { color: colors.text }, selected && styles.optionSelectedText]}>{opt.label}</Text>
                  {selected && <Feather style={styles.optionCheck} name="check-circle" size={20} color="#0D0D0D" />}
                </View>
              </TouchableOpacity>
              );
            })}
          </View>
        </View>
      );

    case "rating":
      return (
        <View style={[styles.questionContainer, questionSurface, { borderWidth: 1 }]}>
          <Text style={[styles.questionText, questionHeading]}>
            {questionText}
            {isRequired && <Text style={styles.requiredStar}> *</Text>}
          </Text>
          <View style={styles.ratingContainer}>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((num) => (
              <TouchableOpacity
                key={num}
                style={[styles.ratingButton, { backgroundColor: colors.surface, borderColor: colors.border }, value === num && styles.optionSelected]}
                accessibilityRole="radio"
                accessibilityState={{ selected: value === num }}
                onPress={() => onAnswer(id, num)}
              >
                <Text style={[styles.ratingText, value === num && styles.optionSelectedText]}>{num}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      );

    case "date": {
      const dateMinimumText = typeof question.validation?.min === "string"
        ? question.validation.min
        : undefined;
      const dateMaximumText = typeof question.validation?.max === "string"
        ? question.validation.max
        : undefined;
      const dateMinimum = dateMinimumText ? new Date(`${dateMinimumText}T00:00:00`) : undefined;
      const dateMaximum = dateMaximumText ? new Date(`${dateMaximumText}T00:00:00`) : undefined;
      return (
        <View style={[styles.questionContainer, questionSurface, { borderWidth: 1 }]}>
          <Text style={[styles.questionText, questionHeading]}>
            {questionText}
            {isRequired && <Text style={styles.requiredStar}> *</Text>}
          </Text>
          <DatePicker
            value={value}
            minimumDate={dateMinimum && !Number.isNaN(dateMinimum.getTime()) ? dateMinimum : undefined}
            maximumDate={dateMaximum && !Number.isNaN(dateMaximum.getTime()) ? dateMaximum : undefined}
            onChange={(date) => onAnswer(id, date)}
          />
        </View>
      );
    }

    case "recent_long_run":
      return (
        <View style={[styles.questionContainer, questionSurface, { borderWidth: 1 }]}>
          <Text style={[styles.questionText, questionHeading]}>
            {questionText}
            {isRequired && <Text style={styles.requiredStar}> *</Text>}
          </Text>
          <RecentLongRun
            options={options || []}
            title={question.title || questionText}
            subtitle={question.subTitle || question.description || question.helperText}
            distanceLabel={question.fieldLabels?.distance || question.label}
            timeLabel={question.fieldLabels?.time}
            timeHint={question.fieldLabels?.timeHint || question.helperText || question.placeholder}
            optionsHint={question.fieldLabels?.optionsHint || question.description}
            selectedValue={value}
            onSelect={(val: string, customValues?: Record<string, any> | null) =>
              onAnswer(id, val, undefined, customValues)
            }
            customValues={customValues}
            distanceError={distanceValidationMessage}
            timeError={timeValidationMessage}
            onCustomChange={(field: string, val: string) =>
              onCustomChange(id, field, val)
            }
          />
        </View>
      );

    case "plan_selection":
      return (
        <View style={[styles.questionContainer, questionSurface, { borderWidth: 1 }]}>
          <Text style={[styles.questionText, questionHeading]}>
            {questionText}
            {isRequired && <Text style={styles.requiredStar}> *</Text>}
          </Text>
          <PlanSelection
            options={options || []}
            title={question.title || questionText}
            subtitle={question.subTitle || question.description || question.helperText}
            distanceLabel={question.fieldLabels?.distance || question.label}
            timeLabel={question.fieldLabels?.time}
            timeHint={question.fieldLabels?.timeHint || question.helperText || question.placeholder}
            optionsHint={question.fieldLabels?.optionsHint || question.description}
            selectedValue={value}
            onSelect={(val: string, customValuesPayload?: Record<string, any> | null) =>
              onAnswer(id, val, undefined, customValuesPayload)
            }
            customValues={customValues}
            distanceError={distanceValidationMessage}
            timeError={timeValidationMessage ?? racePredictionValidationMessage}
            onCustomChange={(field: string, val: string) =>
              onCustomChange(id, field, val)
            }
            racePrediction={racePrediction}
            isRacePredictionLoading={isRacePredictionLoading}
            racePredictionError={racePredictionError}
            onSelectSuggestedTime={(time) => onCustomChange(id, "time", time)}
          />
        </View>
      );

    case "event_registration":
      return (
        <EventRegistration
          value={typeof value === "object" && value !== null ? value : {}}
          options={options || []}
          selectedValue={typeof value === "string" ? value : undefined}
          customValues={customValues || {}}
          onChange={(nextValue: Record<string, any>) => onAnswer(id, nextValue)}
          minimumEventDate={minimumEventDate}
        />
      );

    default:
      return (
        <View style={styles.questionContainer}>
          <Text style={styles.questionText}>Unsupported question type: {type}</Text>
        </View>
      );
  }
};

export default function QuestionnaireScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const {
    questions,
    currentNavigation,
    currentPageQuestions,
    currentPageAnswers, // This is now derived from allAnswers
    allAnswers,
    isLoading,
    error,
    questionnaireNotice,
    validationErrors,
    isComplete,
    computedResponses,
    assessmentId,
    completedPlanCheckAssessmentId,
    isWorkoutPlanLoaded,
    isWorkoutPlanLoading,
    setAnswer,
    goToNext,
    goToPrevious,
    reset,
    canGoBack,
  } = useQuestionnaire();
  const { user } = useAuth();
  const [pageTransitionDirection, setPageTransitionDirection] = useState<'forward' | 'backward'>('forward');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [racePrediction, setRacePrediction] = useState<RacePrediction | null>(null);
  const [isRacePredictionLoading, setIsRacePredictionLoading] = useState(false);
  const [racePredictionError, setRacePredictionError] = useState<string | null>(null);
  const [liveSelectionErrors, setLiveSelectionErrors] = useState<Record<string, string[]>>({});
  const [isLiveSelectionValidationPending, setIsLiveSelectionValidationPending] = useState(false);
  const [isLiveSelectionReady, setIsLiveSelectionReady] = useState(true);
  const [liveValidationUnavailableFor, setLiveValidationUnavailableFor] = useState<number | null>(null);
  const liveSelectionValidationRequest = React.useRef(0);
  const liveSelectionValidationUnavailable = React.useRef(false);
  const liveSelectionValidationAssessmentId = React.useRef<number | null>(null);
  const racePredictionRequestId = React.useRef(0);

  const getQuestionValidationMessages = (question: Question): string[] => {
    const keys = [
      question.slug,
      question.backendId,
      question.id,
    ]
      .map((key) => String(key ?? "").trim().toLowerCase())
      .filter(Boolean);

    return keys.flatMap((key) => [
      ...(validationErrors[key] ?? []),
      ...(liveSelectionErrors[key] ?? []),
    ]);
  };
  const availableEventDate = getAvailableEventDate(racePrediction);
  const racePredictionValidationMessage = getUnsupportedRacePredictionMessage(racePrediction);

  const goalPacePreview = useMemo(() => {
    const goalQuestion = questions.find((question) =>
      question.isGoalQuestion === true || /primary\s+running\s+goal|what\s+is\s+your\s+goal/i.test(`${question.question} ${question.slug ?? ""}`)
    );
    const goalTimeQuestion = questions.find((question) =>
      /goal[_\s-]*target[_\s-]*time|target.*time.*goal/i.test(`${question.question} ${question.slug ?? ""}`)
    );
    if (!goalQuestion || !goalTimeQuestion) return "";

    const goalAnswer = allAnswers[String(goalQuestion.backendId ?? getNumericId(goalQuestion.id))];
    const timeAnswer = allAnswers[String(goalTimeQuestion.backendId ?? getNumericId(goalTimeQuestion.id))];
    const selectedOption = goalQuestion.options?.find((option) => String(option.id) === String(goalAnswer?.value));
    const seconds = timeToSeconds(String(timeAnswer?.value ?? ""));
    if (!goalAnswer || !selectedOption || !seconds) return "";

    const unit = getDistanceUnitCode(user?.profile?.distance_unit);
    const customDistance = Number(goalAnswer.customValues?.distance);
    const distanceKm = selectedOption.requires_input
      ? (Number.isFinite(customDistance) && customDistance > 0
          ? (unit === "mile" ? customDistance * 1.60934 : customDistance)
          : null)
      : getDistanceInKilometers(selectedOption);

    return distanceKm && distanceKm > 0
      ? calculatePace(seconds, distanceKm, unit)
      : "";
  }, [allAnswers, questions, user?.profile?.distance_unit]);

  React.useEffect(() => {
    if (
      !isComplete
      || !assessmentId
      || completedPlanCheckAssessmentId !== assessmentId
      || isWorkoutPlanLoading
      || !isWorkoutPlanLoaded
    ) return;

    router.replace('/(app)/plan-confirmation');
  }, [isComplete, assessmentId, completedPlanCheckAssessmentId, isWorkoutPlanLoaded, isWorkoutPlanLoading]);

  React.useEffect(() => {
    const findQuestion = (pattern: RegExp, type?: string) =>
      questions.find((question) => pattern.test(question.question ?? "") && (!type || question.type === type));
    const findSlug = (slug: string) => questions.find((question) => String(question.slug ?? "").toUpperCase() === slug);
    const answerFor = (question?: Question) => question
      ? allAnswers[String(question.backendId ?? getNumericId(question.id))]
      : undefined;
    const distanceInKm = (question?: Question) => {
      const answer = answerFor(question);
      const option = question?.options?.find((item) => String(item.id) === String(answer?.value));
      const presetDistance = getDistanceInKilometers(option);
      if (presetDistance) return presetDistance;
      if (!option?.requires_input && !/custom/i.test(String(option?.label ?? option?.text ?? ""))) return null;
      const enteredDistance = Number(answer?.customValues?.distance ?? answer?.customValues?.targetDistance);
      if (!Number.isFinite(enteredDistance) || enteredDistance <= 0) return null;
      return getDistanceUnitCode(answer?.customValues?.unit ?? user?.profile?.distance_unit) === "mile"
        ? enteredDistance * 1.60934
        : enteredDistance;
    };

    const eventDateQuestion = findSlug("EVENT_DATE") ?? findQuestion(/event.*date|when.*event|date.*event/i, "date");
    const eventStartQuestion = findSlug("TRAINING_START_DATE") ?? findQuestion(/start.*training|training.*start/i, "date");
    const eventDistanceQuestion = currentPageQuestions.find((question) => /event.*distance|distance.*event/i.test(question.question ?? ""))
      ?? findSlug("EVENT_DISTANCE")
      ?? findQuestion(/event.*distance|distance.*event/i);
    const eventTimeQuestion = currentPageQuestions.find((question) => question.type === "time" && /event/i.test(question.question ?? ""))
      ?? findSlug("EVENT_TARGET_TIME")
      ?? questions.find((question) => String(question.slug ?? "").toUpperCase() === "TARGET_TIME" && /event/i.test(question.question ?? ""))
      ?? findQuestion(/target.*time|time.*event/i, "time");
    const goalDateQuestion = findSlug("GOAL_ACHIEVEMENT_DATE") ?? findQuestion(/goal.*achiev.*date|goal.*date/i, "date");
    const goalStartQuestion = findSlug("START_TRAINING_DATE") ?? findQuestion(/start.*training|training.*start/i, "date");
    const planGoalQuestion = findSlug("RUNNING_GOAL") ?? questions.find((question) =>
      question.isGoalQuestion === true || (question.type === "plan_selection" && /running goal|primary.*goal/i.test(question.question ?? ""))
    );
    const planTimeQuestion = findSlug("GOAL_TARGET_TIME") ?? questions.find((question) =>
      question.type === "time" && /goal[_\s-]*target[_\s-]*time|target.*time.*goal/i.test(`${question.question} ${question.slug ?? ""}`)
    );

    const eventTimeAnswer = answerFor(eventTimeQuestion);
    const eventDistanceAnswer = answerFor(eventDistanceQuestion);
    const planGoalAnswer = answerFor(planGoalQuestion);
    const planTimeAnswer = answerFor(planTimeQuestion);
    const eventCandidate = {
      kind: "event" as const,
      dateQuestion: eventDateQuestion,
      startQuestion: eventStartQuestion,
      distanceQuestion: eventDistanceQuestion,
      timeQuestion: eventTimeQuestion,
      date: answerFor(eventDateQuestion)?.value,
      startDate: answerFor(eventStartQuestion)?.value,
      goalTime: eventTimeAnswer?.value ?? eventTimeAnswer?.customValues?.targetTime ?? eventTimeAnswer?.customValues?.time
        ?? eventDistanceAnswer?.customValues?.targetTime ?? eventDistanceAnswer?.customValues?.time,
      distanceKm: distanceInKm(eventDistanceQuestion),
    };
    const planCandidate = {
      kind: "plan" as const,
      dateQuestion: goalDateQuestion,
      startQuestion: goalStartQuestion,
      distanceQuestion: planGoalQuestion,
      timeQuestion: planTimeQuestion ?? planGoalQuestion,
      date: answerFor(goalDateQuestion)?.value,
      startDate: answerFor(goalStartQuestion)?.value,
      goalTime: planTimeAnswer?.value ?? planTimeAnswer?.customValues?.time ?? planTimeAnswer?.customValues?.targetTime
        ?? planGoalAnswer?.customValues?.time ?? planGoalAnswer?.customValues?.targetTime,
      distanceKm: distanceInKm(planGoalQuestion),
    };
    const isCompleteCandidate = (candidate: typeof eventCandidate | typeof planCandidate) =>
      Boolean(candidate.date && candidate.startDate && candidate.distanceKm && typeof candidate.goalTime === "string" && timeToSeconds(candidate.goalTime) !== null);
    // Event registration can use goal-like slugs for its target-time question.
    // Identify the page by its event fields first so those slugs do not route
    // the event answers through the plan-selection candidate.
    const hasEventRegistrationQuestions = currentPageQuestions.some((question) =>
      /event.*name|name.*event/i.test(question.question ?? "")
      || String(question.slug ?? "").toUpperCase() === "EVENT_NAME"
    ) && currentPageQuestions.some((question) =>
      question.type === "date"
      && (/event.*date|when.*event|date.*event/i.test(question.question ?? "")
        || String(question.slug ?? "").toUpperCase() === "EVENT_DATE")
    );
    const isPlanSelectionPage = !hasEventRegistrationQuestions && currentPageQuestions.some((question) =>
      question.type === "plan_selection"
      || ["RUNNING_GOAL", "GOAL_ACHIEVEMENT_DATE", "START_TRAINING_DATE", "GOAL_TARGET_TIME"].includes(String(question.slug ?? "").toUpperCase())
      || /goal[_\s-]*target[_\s-]*time|primary.*running.*goal/i.test(`${question.question} ${question.slug ?? ""}`)
    );
    const candidate = isPlanSelectionPage
      ? (isCompleteCandidate(planCandidate) ? planCandidate : null)
      : (isCompleteCandidate(eventCandidate) ? eventCandidate : null);

    const requestId = ++racePredictionRequestId.current;
    // Never render a previous goal's validation result against the newly
    // selected time while the backend is checking the updated candidate.
    setRacePrediction(null);
    setRacePredictionError(null);
    setIsRacePredictionLoading(Boolean(assessmentId && candidate));
    const timer = setTimeout(async () => {
      if (requestId !== racePredictionRequestId.current) return;
      if (!assessmentId || !candidate) {
        setRacePrediction(null);
        setIsRacePredictionLoading(false);
        setRacePredictionError(null);
        return;
      }

      setIsRacePredictionLoading(true);
      setRacePredictionError(null);
      // Match iOS: send the answerable questions from the current page using
      // the same shape as answer submission, so backend validators see the
      // complete temporary page state (including selected custom options).
      const temporaryAnswers = currentPageQuestions.flatMap((question) => {
        if (question.type === "computed") return [];
        const answer = answerFor(question);
        if (!answer || answer.value === undefined || answer.value === null || answer.value === "") return [];

        let value = answer.value;
        if (typeof value === "string" && question.type === "time") {
          value = value.replace(/[: ]+$/, "").trim();
        }
        let customValues: Record<string, any> | null = answer.customValues ?? null;
        if (customValues && ("__goalOption" in customValues || "__goalSourceTime" in customValues)) {
          customValues = { ...customValues };
          delete customValues.__goalOption;
          delete customValues.__goalSourceTime;
        }
        const selectedOption = question.options?.find((option) => String(option.id) === String(value));
        if (selectedOption?.requires_input) {
          const distance = customValues?.distance ?? customValues?.targetDistance;
          const unit = customValues?.unit || "km";
          customValues = distance
            ? { [String(selectedOption.id)]: { value: String(distance), unit } }
            : null;
        } else if (customValues && Object.keys(customValues).length === 0) {
          customValues = null;
        }

        return [{
          question_id: Number(question.backendId ?? getNumericId(question.id)),
          value,
          unit: answer.unit ?? null,
          custom_values: customValues,
        }];
      });

      try {
        const response = await assessmentAPI.checkAPI(assessmentId, {
          goal_time: candidate.goalTime,
          temporary_answers: temporaryAnswers,
        });
        if (requestId !== racePredictionRequestId.current) return;
        const data = response.data?.prediction ?? response.data;
        setRacePrediction(data && typeof data === "object" ? data as RacePrediction : null);
      } catch (checkError: any) {
        if (requestId !== racePredictionRequestId.current) return;
        const data = checkError?.response?.data?.prediction ?? checkError?.response?.data;
        setRacePrediction(isRacePredictionResponse(data) ? data : null);
        if (!isRacePredictionResponse(data)) {
          const message = checkError?.response?.data?.detail ?? checkError?.response?.data?.message;
          setRacePredictionError(typeof message === "string" ? message : "Unable to check your goal time right now.");
        }
      } finally {
        if (requestId === racePredictionRequestId.current) setIsRacePredictionLoading(false);
      }
    }, 120);

    return () => clearTimeout(timer);
  }, [assessmentId, questions, currentPageQuestions, allAnswers, user?.profile?.distance_unit]);

  const backendConfiguredSelectionQuestion = currentPageQuestions.find((question) =>
    question.type === "multiple"
    && Boolean(
      question.selection_count_source_id
      || question.validate_consecutive_selections
      || question.selection_subset_source_id
    )
  );

  useEffect(() => {
    const question = backendConfiguredSelectionQuestion;
    const requestId = ++liveSelectionValidationRequest.current;
    if (liveSelectionValidationAssessmentId.current !== assessmentId) {
      liveSelectionValidationAssessmentId.current = assessmentId;
      liveSelectionValidationUnavailable.current = false;
    }
    if (!assessmentId || !question) {
      return;
    }
    if (liveSelectionValidationUnavailable.current) {
      return;
    }

    const questionKey = String(question.backendId ?? getNumericId(question.id));
    setLiveSelectionErrors((previous) => {
      const next = { ...previous };
      delete next[String(question.slug ?? "").toLowerCase()];
      delete next[questionKey.toLowerCase()];
      return next;
    });
    setIsLiveSelectionValidationPending(true);
    setIsLiveSelectionReady(false);

    const timer = setTimeout(async () => {
      const answers = currentPageQuestions.flatMap((item) => {
        if (item.type === "computed") return [];
        const key = String(item.backendId ?? getNumericId(item.id));
        const answer = currentPageAnswers[key];
        if (!answer && item.id !== question.id) return [];
        let value = answer?.value ?? (item.id === question.id ? [] : undefined);
        if (Array.isArray(value)) {
          value = value.map((entry) => /^\d+$/.test(String(entry)) ? Number(entry) : entry);
        } else if (typeof value === "string" && /^\d+$/.test(value)) {
          value = Number(value);
        }
        return [{
          question_id: Number(key),
          value,
          unit: answer?.unit ?? null,
          custom_values: answer?.customValues ?? null,
        }];
      });

      try {
        const response = await assessmentAPI.validateAnswers(assessmentId, answers);
        if (requestId !== liveSelectionValidationRequest.current) return;
        const data = response.data ?? {};
        const errors: Array<string | Record<string, any>> = Array.isArray(data.validation_errors)
          ? data.validation_errors
          : [];
        const mapped: Record<string, string[]> = {};
        errors.forEach((item) => {
          const validation = typeof item === "string" ? null : item;
          const target = String(
            validation?.target_question
              ?? validation?.question_slug
              ?? validation?.metadata?.target_question
              ?? validation?.metadata?.question_slug
              ?? question.slug
              ?? questionKey
          ).trim().toLowerCase();
          const message = typeof item === "string"
            ? item.trim()
            : String(item?.message ?? item?.error ?? item?.detail ?? "").trim();
          if (message) mapped[target] = [...(mapped[target] ?? []), message];
        });
        setLiveSelectionErrors(mapped);
        setIsLiveSelectionReady(data.ready !== false);
      } catch (validationError: any) {
        if (requestId !== liveSelectionValidationRequest.current) return;
        if (validationError?.response?.status === 404) {
          liveSelectionValidationUnavailable.current = true;
          setLiveSelectionErrors({});
          setIsLiveSelectionReady(true);
          setLiveValidationUnavailableFor(assessmentId);
          return;
        }
        const backendErrors = validationError?.response?.data?.validation_errors;
        const message = Array.isArray(backendErrors)
          ? typeof backendErrors[0] === "string"
            ? backendErrors[0].trim()
            : String(backendErrors[0]?.message ?? backendErrors[0]?.detail ?? "").trim()
          : "";
        setLiveSelectionErrors(message
          ? { [String(question.slug ?? questionKey).toLowerCase()]: [message] }
          : { [String(question.slug ?? questionKey).toLowerCase()]: ["Unable to validate this selection. Please try again."] });
        setIsLiveSelectionReady(false);
      } finally {
        if (requestId === liveSelectionValidationRequest.current) {
          setIsLiveSelectionValidationPending(false);
        }
      }
    }, 120);

    return () => clearTimeout(timer);
  }, [assessmentId, backendConfiguredSelectionQuestion, currentPageAnswers, currentPageQuestions]);

  const liveValidationNotice = liveValidationUnavailableFor === assessmentId
    ? "Live selection checks are unavailable. The server will validate your answers when you continue."
    : null;
  const isLiveSelectionCheckPending = Boolean(
    assessmentId && backendConfiguredSelectionQuestion && isLiveSelectionValidationPending,
  );
  const isLiveSelectionCheckReady = !assessmentId
    || !backendConfiguredSelectionQuestion
    || isLiveSelectionReady;

  if (isLoading) {
    return (
      <View style={[styles.centerContainer, { backgroundColor: "transparent" }]}>
        <AssessmentScreenBackground />
        <RunningLoader size={64} label="Loading assessment..." />
      </View>
    );
  }

  if (!currentNavigation || !questions.length) {
    if (!error) {
      return (
        <View style={[styles.centerContainer, { backgroundColor: "transparent" }]}>
          <AssessmentScreenBackground />
          <RunningLoader size={64} label="Loading assessment..." />
        </View>
      );
    }

    return (
      <View style={[styles.centerContainer, { paddingTop: insets.top, backgroundColor: "transparent" }]}>
        <AssessmentScreenBackground />
        <Text style={styles.errorText}>{error}</Text>
        <TouchableOpacity style={styles.retryButton} onPress={() => void reset()}>
          <Text style={styles.retryText}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const displayQuestions = currentPageQuestions;

  const allPageNumbers = Array.from(
    new Set(questions.map((q) => q.page_no).filter((page): page is number => typeof page === "number"))
  ).sort((a, b) => a - b);
  const totalPages = allPageNumbers.length || 1;

  // Handle answer - MERGES customValues
  const handleAnswer = (
    questionId: string,
    value: any,
    unit?: string | null,
    customValues?: any
  ) => {
    const numericId = getNumericId(questionId);
    const question = questions.find((item) => Number(item.backendId ?? getNumericId(item.id)) === numericId);
    const existingCustomValues = allAnswers[String(numericId)]?.customValues;
    if (
      customValues === undefined
      && existingCustomValues?.__goalOption
      && question
      && (question.assignment_role === "goal_time" || /goal.*time|time.*goal/i.test(`${question.slug ?? ""} ${question.question}`))
    ) {
      customValues = null;
    }
    setAnswer(questionId, value, unit, customValues);
  };

  const selectRacePlanTime = (
    questionId: string,
    time: string,
    option: "aggressive" | "system_predicted"
  ) => {
    const key = String(getNumericId(questionId));
    const existingAnswer = allAnswers[key];
    const sourceTime = existingAnswer?.customValues?.__goalSourceTime ?? existingAnswer?.value ?? time;
    handleAnswer(questionId, time, null, {
      __goalOption: option === "aggressive" ? "AGGRESSIVE" : "SYSTEM_PREDICTED",
      __goalSourceTime: String(sourceTime),
    });
  };

  // Handle custom change - MERGES customValues, never overwrites
  const handleCustomChange = (questionId: string, field: string, value: string) => {
    const numericId = getNumericId(questionId);
    const key = String(numericId);
    const existing = allAnswers[key]?.customValues || {};

    const updatedCustomValues = {
      ...existing,
      [field]: value,
    };

    const isEmptyCustom =
      Object.values(updatedCustomValues).every(
        (val) => val === undefined || val === null || String(val).trim() === ""
      );

    if (isEmptyCustom) {
      setAnswer(questionId, undefined, undefined, null);
      return;
    }

    setAnswer(questionId, undefined, undefined, updatedCustomValues);
  };

  const getRecentLongRunGroup = (questions: Question[]) => {
    const singleQuestion = questions.find(
      (q) => q.type === "single" && /long run|recent run/i.test(q.question)
    );
    const timeQuestion = questions.find((q) => q.type === "time");
    const computedQuestion = questions.find(
      (q) => q.type === "computed" && /pace/i.test(q.question)
    );
    if (singleQuestion && timeQuestion && computedQuestion) {
      return { singleQuestion, timeQuestion, computedQuestion };
    }
    return null;
  };

  const getEventRegistrationGroup = (questions: Question[]) => {
    // Detect all event-related questions
    const eventNameQuestion = questions.find(
      (q) => /event.*name|name.*event/i.test(q.question)
    );
    const eventDateQuestion = questions.find(
      (q) => /event.*date|when.*event|date.*event/i.test(q.question) && q.type === "date"
    );
    const trainingStartDateQuestion = questions.find(
      (q) => /start.*training|training.*start/i.test(q.question) && q.type === "date"
    );
    const distanceQuestion = questions.find(
      (q) => /event.*distance|distance.*event/i.test(q.question)
    );
    const targetTimeQuestion = questions.find(
      (q) => /target.*time|time.*event/i.test(q.question) && q.type === "time"
    );
    const paceQuestion = questions.find(
      (q) => q.type === "computed" && /pace/i.test(q.question)
    );

    // If we have at least event name + date, treat as event registration group
    if (eventNameQuestion && eventDateQuestion) {
      return {
        eventNameQuestion,
        eventDateQuestion,
        trainingStartDateQuestion,
        distanceQuestion,
        targetTimeQuestion,
        paceQuestion,
      };
    }
    return null;
  };

  const handleRecentLongRunCustomChange = (
    singleQuestionId: string,
    timeQuestionId: string,
    field: string,
    value: string
  ) => {
    const numericId = getNumericId(singleQuestionId);
    const key = String(numericId);
    const existing = allAnswers[key]?.customValues || {};
    const updatedCustomValues = {
      ...existing,
      [field]: value,
    };

    setAnswer(singleQuestionId, undefined, undefined, updatedCustomValues);

    if (field === "time") {
      setAnswer(timeQuestionId, value, null, null);
    }
  };

  const handleNext = async () => {
    setIsSubmitting(true);
    try {
      setPageTransitionDirection('forward');
      await goToNext();
    } catch {
      // error is already set in context
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePrevious = () => {
    setPageTransitionDirection('backward');
    goToPrevious();
  };

  const stepInfo = {
    current: currentNavigation.page_no || 1,
    total: totalPages,
    label: currentNavigation.page_title || `Page ${currentNavigation.page_no}`,
  };

  const isFirstAssessmentPage = stepInfo.current === 1;

  const getAnswerForQuestion = (question: Question) => {
    const key = String(question.backendId ?? getNumericId(question.id));
    return currentPageAnswers[key] || { value: undefined, unit: null, customValues: {} };
  };

  const getAnswerValueBySlug = (slug: string) => {
    const normalizedSlug = String(slug).toLowerCase();
    const question = displayQuestions.find(
      (q) => String(q.slug ?? q.id).toLowerCase() === normalizedSlug
    );
    if (!question) return undefined;
    return getAnswerForQuestion(question)?.value;
  };

  const parseSelectedDistance = (question: Question) => {
    const answerValue = getAnswerForQuestion(question).value;
    if (!answerValue) return undefined;

    const selectedOption = question.options?.find((opt) => String(opt.id) === String(answerValue));
    if (!selectedOption) return undefined;

    const numeric = Number(selectedOption.numeric_value ?? selectedOption.value);
    if (!Number.isNaN(numeric) && numeric > 0) {
      return numeric;
    }

    const label = String(selectedOption.label || selectedOption.text || "");
    const kmMatch = label.match(/(\d+(?:\.\d+)?)\s*(km|kilometers?)/i);
    if (kmMatch) {
      return Number(kmMatch[1]);
    }
    const mileMatch = label.match(/(\d+(?:\.\d+)?)\s*(mi|mile|miles)/i);
    if (mileMatch) {
      return Number(mileMatch[1]) * 1.60934;
    }
    if (/half/i.test(label)) {
      return 21.0975;
    }
    if (/full|marathon/i.test(label)) {
      return 42.195;
    }
    return undefined;
  };

  // Frontend availability rule: a runner can select shorter targets, plus the
  // next configured progression distance. The backend still validates the
  // submitted option as the source of truth.
  const maxTargetDistanceKm = (() => {
    const currentDistanceQuestion = questions.find((question) =>
      /current.*running.*distance|current.*distance|recent.*long.*run/i.test(
        `${question.question} ${question.slug ?? ""}`
      )
    );
    if (!currentDistanceQuestion) return null;

    const answer = allAnswers[String(currentDistanceQuestion.backendId ?? getNumericId(currentDistanceQuestion.id))];
    const option = currentDistanceQuestion.options?.find((item) => String(item.id) === String(answer?.value));
    let currentDistance = getDistanceInKilometers(option);
    if (!currentDistance && option?.requires_input) {
      const enteredDistance = Number(answer?.customValues?.distance ?? answer?.customValues?.targetDistance);
      if (Number.isFinite(enteredDistance) && enteredDistance > 0) {
        currentDistance = getDistanceUnitCode(answer?.customValues?.unit) === "mile"
          ? enteredDistance * 1.60934
          : enteredDistance;
      }
    }
    if (!currentDistance) return null;
    if (currentDistance <= 5) return 10;
    if (currentDistance <= 10) return 15;
    if (currentDistance <= 15) return 21.1;
    if (currentDistance <= 21.1) return 42.2;
    return 42.2;
  })();

  const getDerivedComputedValue = (question: Question) => {
    const normalizedSlug = String(question.slug ?? question.question ?? "").toLowerCase();

    if (normalizedSlug.includes("target_pace") || normalizedSlug.includes("target pace")) {
      const targetTime = getAnswerValueBySlug("TARGET_TIME");
      const eventDistanceQuestion = displayQuestions.find(
        (q) => String(q.slug ?? "").toLowerCase() === "eventdistance"
      );
      const distanceKm = eventDistanceQuestion ? parseSelectedDistance(eventDistanceQuestion) : undefined;

      if (typeof targetTime === "string" && distanceKm && distanceKm > 0) {
        const totalSeconds = timeToSeconds(targetTime);
        if (totalSeconds !== null) {
          return calculatePace(totalSeconds, distanceKm);
        }
      }
    }

    if (normalizedSlug.includes("remaining days") || /event_5k_3/i.test(normalizedSlug)) {
      const eventDate = getAnswerValueBySlug("Event_5K_1");
      const startDate = getAnswerValueBySlug("Event_5K_2");
      if (eventDate && startDate) {
        const start = new Date(String(startDate));
        const end = new Date(String(eventDate));
        if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
          const diffMs = end.getTime() - start.getTime();
          const diffDays = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
          return diffDays;
        }
      }
    }

    if (normalizedSlug.includes("average pace") || normalizedSlug.includes("exp_5") || /average pace/i.test(normalizedSlug)) {
      const recentDistanceQuestion = displayQuestions.find(
        (q) => /recent long run/i.test(q.question || "") || /recent long run/i.test(q.slug ?? ""));
      const recentTimeQuestion = displayQuestions.find(
        (q) => q.type === "time" && /long run|time you had taken|time/i.test(q.question ?? ""));
      if (recentDistanceQuestion && recentTimeQuestion) {
        const distanceKm = parseSelectedDistance(recentDistanceQuestion);
        const recentTime = getAnswerForQuestion(recentTimeQuestion).value;
        if (typeof recentTime === "string" && distanceKm && distanceKm > 0) {
          const totalSeconds = timeToSeconds(recentTime);
          if (totalSeconds !== null) {
            return calculatePace(totalSeconds, distanceKm);
          }
        }
      }
    }

    return undefined;
  };

  const recentLongRunGroup = getRecentLongRunGroup(displayQuestions);
  const recentLongRunQuestionIds = recentLongRunGroup
    ? new Set([
        recentLongRunGroup.singleQuestion.id,
        recentLongRunGroup.timeQuestion.id,
        recentLongRunGroup.computedQuestion.id,
      ])
    : new Set<string>();

  const eventRegistrationGroup = getEventRegistrationGroup(displayQuestions);
  const eventRegistrationQuestionIds = eventRegistrationGroup
    ? new Set<string>([
        eventRegistrationGroup.eventNameQuestion.id,
        eventRegistrationGroup.eventDateQuestion.id,
        ...(eventRegistrationGroup.trainingStartDateQuestion ? [eventRegistrationGroup.trainingStartDateQuestion.id] : []),
        ...(eventRegistrationGroup.distanceQuestion ? [eventRegistrationGroup.distanceQuestion.id] : []),
        ...(eventRegistrationGroup.targetTimeQuestion ? [eventRegistrationGroup.targetTimeQuestion.id] : []),
        ...(eventRegistrationGroup.paceQuestion ? [eventRegistrationGroup.paceQuestion.id] : []),
      ])
    : new Set<string>();

  const isRequiredQuestionComplete = (question: Question) => {
    if (question.type === "recent_long_run") {
      const answer = getAnswerForQuestion(question);
      const selectedOption = question.options?.find(
        (option) => String(option.id) === String(answer?.value)
      );
      if (!selectedOption) return false;

      let distanceKm = getDistanceInKilometers(selectedOption);
      if (selectedOption.requires_input || /custom/i.test(String(selectedOption.label ?? selectedOption.text ?? ""))) {
        const customDistance = Number(answer?.customValues?.distance ?? answer?.customValues?.targetDistance);
        if (!Number.isFinite(customDistance) || customDistance <= 0) return false;
        distanceKm = getDistanceUnitCode(answer?.customValues?.unit) === "mile"
          ? customDistance * 1.60934
          : customDistance;
      }

      return Boolean(distanceKm && distanceKm > 0)
        && timeToSeconds(String(answer?.customValues?.time ?? "")) !== null;
    }

    if (question.type === "event_registration" && question.isRequired) {
      const answer = getAnswerForQuestion(question)?.value;
      if (!answer || typeof answer !== "object") return false;

      const eventName = String(answer.eventName ?? "").trim();
      const eventDate = String(answer.eventDate ?? "").trim();
      const distance = Number(answer.targetDistance ?? answer.distance);
      const targetTime = String(answer.targetTime ?? "").trim();

      return Boolean(eventName && eventDate && Number.isFinite(Date.parse(eventDate)))
        && Number.isFinite(distance)
        && distance > 0
        && timeToSeconds(targetTime) !== null;
    }

    const isRequiredByAssessmentFlow = question.isRequired || /have you run before|do you have any upcoming running events|how many days per week.*run|which days of the week.*usually run|which of your running days.*long run/i.test(question.question);
    if (!isRequiredByAssessmentFlow || question.type === "computed") return true;

    const answer = getAnswerForQuestion(question);
    const value = answer?.value;
    if (
      value === undefined ||
      value === null ||
      value === "" ||
      (Array.isArray(value) && value.length === 0)
    ) {
      return false;
    }

    if (question.type === "time") {
      return timeToSeconds(String(value)) !== null;
    }

    const selectedOption = question.options?.find(
      (option) => String(option.id) === String(value)
    );
    const requiresCustomDistance =
      selectedOption?.requires_input === true ||
      /custom/i.test(String(selectedOption?.label ?? selectedOption?.text ?? ""));

    if (requiresCustomDistance) {
      const distance = answer?.customValues?.distance ?? answer?.customValues?.targetDistance;
      const distanceValue = Number(distance);
      if (!Number.isFinite(distanceValue) || distanceValue <= 0) return false;
      if (question.type === "plan_selection") {
        return timeToSeconds(String(answer?.customValues?.time ?? "")) !== null;
      }
      return true;
    }

    return true;
  };

  // Required fields and known metadata constraints are checked before submit;
  // backend validation remains authoritative for any additional rules.
  const isRecentLongRunGroupComplete = !recentLongRunGroup || (() => {
    const distanceAnswer = getAnswerForQuestion(recentLongRunGroup.singleQuestion);
    const selectedOption = recentLongRunGroup.singleQuestion.options?.find(
      (option) => String(option.id) === String(distanceAnswer?.value)
    );
    if (!selectedOption) return false;

    let distanceKm = getDistanceInKilometers(selectedOption);
    if (selectedOption.requires_input || /custom/i.test(String(selectedOption.label ?? selectedOption.text ?? ""))) {
      const customDistance = Number(distanceAnswer?.customValues?.distance ?? distanceAnswer?.customValues?.targetDistance);
      if (!Number.isFinite(customDistance) || customDistance <= 0) return false;
      distanceKm = getDistanceUnitCode(distanceAnswer?.customValues?.unit) === "mile"
        ? customDistance * 1.60934
        : customDistance;
    }

    const timeAnswer = getAnswerForQuestion(recentLongRunGroup.timeQuestion).value
      ?? distanceAnswer?.customValues?.time;
    return Boolean(distanceKm && distanceKm > 0)
      && timeToSeconds(String(timeAnswer ?? "")) !== null;
  })();

  const isPageReadyToSubmit = displayQuestions.every(isRequiredQuestionComplete)
    && isRecentLongRunGroupComplete;
  const isEventTargetTimeComplete = !eventRegistrationGroup?.targetTimeQuestion || (() => {
    const timeQuestion = eventRegistrationGroup.targetTimeQuestion;
    const answer = getAnswerForQuestion(timeQuestion);
    const timeValue = answer.value
      ?? answer.customValues?.targetTime
      ?? answer.customValues?.time
      ?? "";
    return timeToSeconds(String(timeValue)) !== null;
  })();
  const insufficientTrainingMessage = (() => {
    if (!eventRegistrationGroup) return null;
    const { eventDateQuestion, trainingStartDateQuestion, distanceQuestion } = eventRegistrationGroup;
    if (!trainingStartDateQuestion || !distanceQuestion) return null;

    const startDate = getAnswerForQuestion(trainingStartDateQuestion).value;
    const eventDate = getAnswerForQuestion(eventDateQuestion).value;
    const distanceAnswer = getAnswerForQuestion(distanceQuestion);
    const selectedOption = distanceQuestion.options?.find(
      (option) => String(option.id) === String(distanceAnswer.value)
    );
    let distanceKm = getDistanceInKilometers(selectedOption);
    if (selectedOption?.requires_input) {
      const customDistance = Number(
        distanceAnswer.customValues?.distance ?? distanceAnswer.customValues?.targetDistance
      );
      if (Number.isFinite(customDistance) && customDistance > 0) {
        distanceKm = getDistanceUnitCode(distanceAnswer.customValues?.unit) === "mile"
          ? customDistance * 1.60934
          : customDistance;
      }
    }

    return getInsufficientTrainingTimeMessage(
      typeof startDate === "string" ? startDate : null,
      typeof eventDate === "string" ? eventDate : null,
      distanceKm
    );
  })();
  const hasClientValidationErrors = currentPageQuestions.some((question) => {
    const key = String(question.backendId ?? getNumericId(question.id));
    return getQuestionClientValidationMessages(
      question,
      currentPageAnswers[key],
      undefined,
      question.isRequired || question.id === eventRegistrationGroup?.targetTimeQuestion?.id,
      question.id === eventRegistrationGroup?.eventDateQuestion.id ? availableEventDate : undefined
    ).length > 0;
  });
  const isNextDisabled = !isPageReadyToSubmit
    || !isEventTargetTimeComplete
    || hasClientValidationErrors
    || Boolean(insufficientTrainingMessage)
    || isRacePredictionLoading
    || isLiveSelectionCheckPending
    || !isLiveSelectionCheckReady
    || Object.values(liveSelectionErrors).some((messages) => messages.length > 0)
    || Boolean(racePredictionValidationMessage)
    || isSubmitting
    || isLoading;

  const recentLongRunSelectedValue = recentLongRunGroup
    ? currentPageAnswers[
        String(
          recentLongRunGroup.singleQuestion.backendId ??
            getNumericId(recentLongRunGroup.singleQuestion.id)
        )
      ]?.value
    : undefined;

  const recentLongRunSingleAnswer = recentLongRunGroup
    ? currentPageAnswers[
        String(
          recentLongRunGroup.singleQuestion.backendId ??
            getNumericId(recentLongRunGroup.singleQuestion.id)
        )
      ]
    : undefined;

  const recentLongRunTimeValue = recentLongRunGroup
    ? currentPageAnswers[
        String(
          recentLongRunGroup.timeQuestion.backendId ??
            getNumericId(recentLongRunGroup.timeQuestion.id)
        )
      ]?.value
    : undefined;

  const recentLongRunCustomValues = recentLongRunGroup
    ? {
        ...(recentLongRunSingleAnswer?.customValues || {}),
        time: recentLongRunTimeValue || recentLongRunSingleAnswer?.customValues?.time,
      }
    : undefined;

  return (
    <View style={[styles.container, { backgroundColor: "transparent" }]}>
      <AssessmentScreenBackground />
      <View style={[styles.progressHeader, { paddingTop: Math.max(22, insets.top + 8), backgroundColor: "transparent", borderBottomColor: colors.border }]}>
        <View style={styles.assessmentTitleRow}>
          {isFirstAssessmentPage ? (
            <TouchableOpacity
              style={styles.backButton}
              onPress={() => router.replace('/(app)/dashboard')}
              accessibilityRole="button"
              accessibilityLabel="Back to Dashboard"
            >
              <Feather name="arrow-left" size={22} color={BRAND_GREEN} />
            </TouchableOpacity>
          ) : <View style={styles.backButtonPlaceholder} />}
          <Text style={[styles.assessmentTitle, { color: colors.textPrimary }]}>Assessment</Text>
          <View style={styles.backButtonPlaceholder} />
        </View>
        <View style={styles.progressHeaderRow}>
          <Text style={[styles.progressHeaderText, { color: colors.textSecondary }]}>
            Page {stepInfo.current} of {stepInfo.total}
          </Text>
          <Text style={[styles.progressLabel, { color: colors.textSecondary }]}>{stepInfo.label}</Text>
        </View>
        <View style={[styles.progressBar, { backgroundColor: colors.surfaceRaised }]}>
          <AssessmentProgressFill
            progress={stepInfo.total > 0
              ? Math.min((stepInfo.current / stepInfo.total) * 100, 100)
              : 0}
          />
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContainer} nestedScrollEnabled={true}>
        <MotionEntrance
          key={stepInfo.current}
          direction={pageTransitionDirection === 'forward' ? 'right' : 'left'}
          style={styles.pageContainer}
        >
          {questionnaireNotice || liveValidationNotice ? (
            <View style={styles.noticeBanner}>
              <Text style={styles.noticeBannerText}>{questionnaireNotice || liveValidationNotice}</Text>
            </View>
          ) : null}
          {error && (
            <View style={styles.validationBanner}>
              <Text style={styles.validationBannerText}>{error}</Text>
            </View>
          )}
          {recentLongRunGroup && (
            <RecentLongRun
              options={recentLongRunGroup.singleQuestion.options || []}
              title={recentLongRunGroup.singleQuestion.title || recentLongRunGroup.singleQuestion.question}
              subtitle={recentLongRunGroup.singleQuestion.subTitle || recentLongRunGroup.singleQuestion.description || recentLongRunGroup.singleQuestion.helperText}
              distanceLabel={recentLongRunGroup.singleQuestion.fieldLabels?.distance || recentLongRunGroup.singleQuestion.label}
              timeLabel={recentLongRunGroup.timeQuestion.label}
              timeHint={recentLongRunGroup.timeQuestion.helperText || recentLongRunGroup.timeQuestion.placeholder}
              optionsHint={recentLongRunGroup.singleQuestion.fieldLabels?.optionsHint || recentLongRunGroup.singleQuestion.description}
              selectedValue={recentLongRunSelectedValue}
              customValues={recentLongRunCustomValues}
              onSelect={(val: string, customValues?: Record<string, any> | null) =>
                handleAnswer(
                  recentLongRunGroup.singleQuestion.id,
                  val,
                  undefined,
                  customValues
                )
              }
              onCustomChange={(field: string, val: string) =>
                handleRecentLongRunCustomChange(
                  recentLongRunGroup.singleQuestion.id,
                  recentLongRunGroup.timeQuestion.id,
                  field,
                  val
                )
              }
              distanceError={[
                ...getQuestionValidationMessages(recentLongRunGroup.singleQuestion),
                ...getQuestionClientValidationMessages(
                  recentLongRunGroup.singleQuestion,
                  recentLongRunSingleAnswer
                ),
              ].join(" ")}
              timeError={[
                ...getQuestionValidationMessages(recentLongRunGroup.timeQuestion),
                ...getQuestionClientValidationMessages(
                  recentLongRunGroup.timeQuestion,
                  { value: recentLongRunTimeValue },
                  undefined,
                  true
                ),
              ].join(" ")}
            />
          )}

          {eventRegistrationGroup && (
            <EventRegistration
              value={{
                eventName: currentPageAnswers[String(eventRegistrationGroup.eventNameQuestion.backendId ?? getNumericId(eventRegistrationGroup.eventNameQuestion.id))]?.value,
                eventDate: currentPageAnswers[String(eventRegistrationGroup.eventDateQuestion.backendId ?? getNumericId(eventRegistrationGroup.eventDateQuestion.id))]?.value,
                trainingStartDate: eventRegistrationGroup.trainingStartDateQuestion ? currentPageAnswers[String(eventRegistrationGroup.trainingStartDateQuestion.backendId ?? getNumericId(eventRegistrationGroup.trainingStartDateQuestion.id))]?.value : undefined,
                targetTime: eventRegistrationGroup.targetTimeQuestion ? currentPageAnswers[String(eventRegistrationGroup.targetTimeQuestion.backendId ?? getNumericId(eventRegistrationGroup.targetTimeQuestion.id))]?.value : undefined,
                targetPace: eventRegistrationGroup.paceQuestion ? computedResponses[eventRegistrationGroup.paceQuestion.slug ?? eventRegistrationGroup.paceQuestion.id] : undefined,
              }}
              options={eventRegistrationGroup.distanceQuestion?.options || []}
              selectedValue={eventRegistrationGroup.distanceQuestion ? currentPageAnswers[String(eventRegistrationGroup.distanceQuestion.backendId ?? getNumericId(eventRegistrationGroup.distanceQuestion.id))]?.value : undefined}
              customValues={eventRegistrationGroup.distanceQuestion ? currentPageAnswers[String(eventRegistrationGroup.distanceQuestion.backendId ?? getNumericId(eventRegistrationGroup.distanceQuestion.id))]?.customValues || {} : {}}
              maxDistanceKm={maxTargetDistanceKm}
              racePrediction={racePrediction}
              minimumEventDate={availableEventDate}
              isRacePredictionLoading={isRacePredictionLoading}
              racePredictionError={racePredictionError}
              validationMessages={{
                eventName: [
                  ...getQuestionValidationMessages(eventRegistrationGroup.eventNameQuestion),
                  ...getQuestionClientValidationMessages(
                    eventRegistrationGroup.eventNameQuestion,
                    currentPageAnswers[String(eventRegistrationGroup.eventNameQuestion.backendId ?? getNumericId(eventRegistrationGroup.eventNameQuestion.id))]
                  ),
                ],
                eventDate: [
                  ...getQuestionValidationMessages(eventRegistrationGroup.eventDateQuestion),
                  ...getQuestionClientValidationMessages(
                    eventRegistrationGroup.eventDateQuestion,
                    currentPageAnswers[String(eventRegistrationGroup.eventDateQuestion.backendId ?? getNumericId(eventRegistrationGroup.eventDateQuestion.id))],
                    undefined,
                    eventRegistrationGroup.eventDateQuestion.isRequired,
                    availableEventDate
                  ),
                  ...(insufficientTrainingMessage ? [insufficientTrainingMessage] : []),
                ],
                trainingStartDate: eventRegistrationGroup.trainingStartDateQuestion
                  ? [
                      ...getQuestionValidationMessages(eventRegistrationGroup.trainingStartDateQuestion),
                      ...getQuestionClientValidationMessages(
                        eventRegistrationGroup.trainingStartDateQuestion,
                        currentPageAnswers[String(eventRegistrationGroup.trainingStartDateQuestion.backendId ?? getNumericId(eventRegistrationGroup.trainingStartDateQuestion.id))]
                      ),
                    ]
                  : [],
                distance: eventRegistrationGroup.distanceQuestion
                  ? [
                      ...getQuestionValidationMessages(eventRegistrationGroup.distanceQuestion),
                      ...getQuestionClientValidationMessages(
                        eventRegistrationGroup.distanceQuestion,
                        currentPageAnswers[String(eventRegistrationGroup.distanceQuestion.backendId ?? getNumericId(eventRegistrationGroup.distanceQuestion.id))]
                      ),
                    ]
                  : [],
                targetTime: eventRegistrationGroup.targetTimeQuestion
                  ? [
                      ...getQuestionValidationMessages(eventRegistrationGroup.targetTimeQuestion),
                      ...getQuestionClientValidationMessages(
                        eventRegistrationGroup.targetTimeQuestion,
                        currentPageAnswers[String(eventRegistrationGroup.targetTimeQuestion.backendId ?? getNumericId(eventRegistrationGroup.targetTimeQuestion.id))],
                        undefined,
                        true
                      ),
                    ]
                  : [],
              }}
              labels={{
                eventName: eventRegistrationGroup.eventNameQuestion.label || eventRegistrationGroup.eventNameQuestion.question,
                eventNamePlaceholder: eventRegistrationGroup.eventNameQuestion.placeholder,
                eventDate: eventRegistrationGroup.eventDateQuestion.label || eventRegistrationGroup.eventDateQuestion.question,
                trainingStartDate: eventRegistrationGroup.trainingStartDateQuestion?.label || eventRegistrationGroup.trainingStartDateQuestion?.question,
                detailsTitle: eventRegistrationGroup.distanceQuestion?.title || eventRegistrationGroup.distanceQuestion?.question,
                detailsDescription: eventRegistrationGroup.distanceQuestion?.description,
                distance: eventRegistrationGroup.distanceQuestion?.fieldLabels?.distance || eventRegistrationGroup.distanceQuestion?.label,
                targetTime: eventRegistrationGroup.targetTimeQuestion?.label || eventRegistrationGroup.targetTimeQuestion?.question,
                timeHint: eventRegistrationGroup.targetTimeQuestion?.helperText || eventRegistrationGroup.targetTimeQuestion?.placeholder,
                optionsHint: eventRegistrationGroup.distanceQuestion?.fieldLabels?.optionsHint || eventRegistrationGroup.distanceQuestion?.description,
              }}
              onChange={(nextValue: Record<string, any>) => {
                // Set event name
                if (nextValue.eventName !== undefined) {
                  handleAnswer(eventRegistrationGroup.eventNameQuestion.id, nextValue.eventName);
                }
                // Set event date
                if (nextValue.eventDate !== undefined) {
                  handleAnswer(eventRegistrationGroup.eventDateQuestion.id, nextValue.eventDate);
                }
                // Set training start date
                if (nextValue.trainingStartDate !== undefined && eventRegistrationGroup.trainingStartDateQuestion) {
                  handleAnswer(eventRegistrationGroup.trainingStartDateQuestion.id, nextValue.trainingStartDate);
                }
                // Set distance option and custom values
                if (nextValue.eventDistanceValue !== undefined && eventRegistrationGroup.distanceQuestion) {
                  handleAnswer(
                    eventRegistrationGroup.distanceQuestion.id,
                    nextValue.eventDistanceValue,
                    null,
                    nextValue.eventDistanceCustomValues || null
                  );
                }
                // Set target time
                if (nextValue.targetTime !== undefined && eventRegistrationGroup.targetTimeQuestion) {
                  if (nextValue.goalOption) {
                    selectRacePlanTime(
                      eventRegistrationGroup.targetTimeQuestion.id,
                      nextValue.targetTime,
                      nextValue.goalOption === "AGGRESSIVE" ? "aggressive" : "system_predicted"
                    );
                  } else {
                    handleAnswer(eventRegistrationGroup.targetTimeQuestion.id, nextValue.targetTime);
                  }
                }
              }}
            />
          )}

          {displayQuestions
            .filter((question) => !recentLongRunQuestionIds.has(question.id))
            .filter((question) => !eventRegistrationQuestionIds.has(question.id))
            .filter((question) => !/training\s+days?\s+available/i.test(`${question.question} ${question.slug ?? ""}`))
            .filter((question) => !/goal[_\s-]*target[_\s-]*pace|goal.*target.*pace/i.test(`${question.question} ${question.slug ?? ""}`))
            .map((question) => {
              const numericKey = String(
                question.backendId ?? getNumericId(question.id)
              );
              const answerData = currentPageAnswers[numericKey] || {};
              const value = answerData.value;
              const unit = answerData.unit;
              const computedOverride =
                question.type === "computed"
                  ? getDerivedComputedValue(question)
                  : undefined;
              const customValues = {
                ...answerData.customValues,
                ...(computedOverride !== undefined ? { derivedValue: computedOverride } : {}),
              };
              const validationMessages = getQuestionValidationMessages(question);
              const localValidationMessages = getQuestionClientValidationMessages(question, answerData);
              const questionIdentifier = `${question.question} ${question.slug ?? ""}`;
              const isRunningDaysQuestion = question.type === "multiple"
                && /which days of the week.*usually run/i.test(question.question);
              const isPrimaryRunningGoal = question.isGoalQuestion === true
                || /primary\s+running\s+goal|what\s+is\s+your\s+goal/i.test(questionIdentifier);
              const isTargetFinishTime = /target\s+finish\s+time|goal[_\s-]*target[_\s-]*time|target.*time.*goal/i.test(questionIdentifier);
              const isRaceGoalTimeQuestion = question.type === "time"
                && /(?:goal|target).*(?:time|finish)|(?:time|finish).*event/i.test(`${question.question} ${question.slug ?? ""}`);

              return (
                <View key={question.id}>
                  <QuestionField
                    question={question}
                    value={value}
                    unit={unit}
                    customValues={customValues}
                    computedResponses={computedResponses}
                    goalPacePreview={goalPacePreview}
                    maxDistanceKm={maxTargetDistanceKm}
                    allQuestions={questions}
                    allAnswers={allAnswers}
                    racePrediction={racePrediction}
                    isRacePredictionLoading={isRacePredictionLoading}
                    racePredictionError={racePredictionError}
                    backendValidationMessages={isRunningDaysQuestion ? validationMessages : []}
                    localValidationMessages={localValidationMessages}
                    onAnswer={(
                      questionKey: string,
                      val: any,
                      unitVal?: string | null,
                      customValues?: any
                    ) => handleAnswer(questionKey, val, unitVal, customValues)}
                    onCustomChange={(questionKey: string, field: string, val: string) =>
                      handleCustomChange(questionKey, field, val)
                    }
                  />
                  {!isRunningDaysQuestion && validationMessages.map((message) => (
                    <Text key={message} style={styles.questionValidationText}>
                      {message}
                    </Text>
                  ))}
                  {!isTargetFinishTime
                    && !isPrimaryRunningGoal
                    && question.type !== "recent_long_run"
                    && question.type !== "plan_selection"
                    && localValidationMessages.map((message: string) => (
                    <Text key={`local-${message}`} style={styles.questionValidationText}>
                      {message}
                    </Text>
                  ))}
                  {isRaceGoalTimeQuestion && (
                    <RacePredictionCard
                      prediction={racePrediction}
                      isLoading={isRacePredictionLoading}
                      error={racePredictionError}
                      selectedPlanOption={
                        racePrediction?.plan_options?.aggressive?.target_time === String(value ?? "")
                          ? "aggressive"
                          : racePrediction?.plan_options?.system_predicted?.target_time === String(value ?? "")
                            ? "system_predicted"
                            : null
                      }
                      onSelectTime={(time, option) => selectRacePlanTime(question.id, time, option)}
                    />
                  )}
                </View>
              );
            })}
        </MotionEntrance>
      </ScrollView>

      <View style={[styles.buttonContainer, { paddingBottom: 12, backgroundColor: "transparent" }]}>
        {!isFirstAssessmentPage && (
          <TouchableOpacity
            style={[styles.button, styles.prevButton]}
            onPress={handlePrevious}
            disabled={!canGoBack || isLoading}
          >
            <Feather name="arrow-left" size={18} color={BRAND_GREEN} />
            <Text
              style={[
                styles.buttonText,
                styles.prevButtonText,
                (!canGoBack || isLoading) && styles.disabledText,
              ]}
            >
              Previous
            </Text>
          </TouchableOpacity>
        )}

        <AssessmentNextButton
          disabled={isNextDisabled}
          isSubmitting={isSubmitting}
          backgroundColor={isNextDisabled ? colors.surfaceRaised : BRAND_GREEN}
          disabledTextColor={colors.textTertiary}
          onPress={handleNext}
        />
      </View>

    </View>
  );
}

// Styles (unchanged - keep your existing styles)
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0B0D0E",
  },
  scrollContainer: {
    flexGrow: 1,
    paddingBottom: 20,
  },
  centerContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
    backgroundColor: "#0B0D0E",
  },
  loadingText: {
    marginTop: 12,
    fontSize: 16,
    color: "#666",
  },
  errorText: {
    fontSize: 16,
    color: "#ff4444",
    textAlign: "center",
    marginBottom: 16,
  },
  validationBanner: {
    backgroundColor: "#FFF5F5",
    borderColor: "#FF4D4F",
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 16,
  },
  validationBannerText: {
    color: "#D93025",
    fontSize: 14,
    fontWeight: "600",
  },
  noticeBanner: {
    backgroundColor: "rgba(48, 209, 88, 0.12)",
    borderColor: BRAND_GREEN,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 16,
  },
  noticeBannerText: {
    color: BRAND_GREEN,
    fontSize: 14,
    fontWeight: "600",
  },
  questionValidationText: {
    color: "#FF6B6B",
    fontSize: 14,
    fontWeight: "600",
    lineHeight: 20,
    marginTop: -16,
    marginBottom: 20,
    paddingHorizontal: 4,
  },
  validationTooltip: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#F2B8A5",
    backgroundColor: "#FFF1EC",
  },
  validationTooltipText: {
    flex: 1,
    color: "#8F2D14",
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "500",
  },
  retryButton: {
    paddingHorizontal: 24,
    paddingVertical: 12,
    backgroundColor: "#34C759",
    borderRadius: 12,
  },
  retryText: {
    color: "#1A1A1A",
    fontSize: 16,
    fontWeight: "600",
  },
  progressHeader: {
    paddingHorizontal: 24,
    paddingTop: 18,
    paddingBottom: 18,
    backgroundColor: "#0B0D0E",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  progressHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  progressHeaderText: {
    fontSize: 14,
    color: "#B5B6B9",
    fontWeight: "500",
  },
  progressLabel: {
    fontSize: 14,
    color: "rgba(255,255,255,0.6)",
    fontWeight: "400",
  },
  progressBar: {
    height: 7,
    backgroundColor: "#25282A",
    borderRadius: 999,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    backgroundColor: "#34C759",
    borderRadius: 999,
  },
  buttonContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 16,
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 12,
    backgroundColor: "#0B0D0E",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#303236",
  },
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 13,
    paddingHorizontal: 12,
    borderRadius: 15,
    flex: 1,
  },
  prevButton: {
    backgroundColor: "#303236",
  },
  nextButton: {
    backgroundColor: "#34C759",
  },
  buttonText: {
    fontSize: 15,
    fontWeight: "500",
    color: "#FFFFFF",
  },
  prevButtonText: {
    color: "#FFFFFF",
  },
  disabledText: {
    color: "#999",
  },
  pageContainer: {
    paddingHorizontal: 24,
    paddingTop: 8,
    paddingBottom: 16,
  },
  questionContainer: {
    marginBottom: 16,
    padding: 20,
    borderRadius: 20,
    backgroundColor: "#202124",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.18,
    shadowRadius: 14,
    elevation: 3,
  },
  questionText: {
    fontSize: 20,
    fontWeight: "700",
    lineHeight: 27,
    marginBottom: 16,
    color: "#F4F4F5",
  },
  requiredStar: {
    color: "#ff4444",
  },
  optionsContainer: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  dayOptionsContainer: {
    gap: 10,
  },
  optionButton: {
    maxWidth: "100%",
    flexShrink: 1,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#3D4044",
    backgroundColor: "#303236",
    marginBottom: 8,
  },
  dayOptionButton: {
    width: "100%",
    marginBottom: 0,
  },
  optionSelected: {
    borderColor: "#15803D",
    borderWidth: 2,
    backgroundColor: BRAND_GREEN,
  },
  optionContent: { flexDirection: "row", alignItems: "center", gap: 8 },
  optionContentFullWidth: { width: "100%", minWidth: 0, justifyContent: "space-between" },
  optionCheck: { flexShrink: 0 },
  optionText: {
    flexShrink: 1,
    flexWrap: "wrap",
    fontSize: 15,
    lineHeight: 20,
    color: "#F4F4F5",
  },
  optionTextFullWidth: { flex: 1, minWidth: 0 },
  optionSelectedText: { color: "#0D0D0D", fontWeight: "700" },
  textInput: {
    borderWidth: 1,
    borderColor: "#45474B",
    borderRadius: 14,
    padding: 16,
    fontSize: 16,
    backgroundColor: "#303236",
    color: "#F4F4F5",
  },
  dropdownContainer: {
    borderWidth: 1,
    borderColor: "#45474B",
    borderRadius: 14,
    overflow: "hidden",
  },
  dropdownItem: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#3D4044",
    backgroundColor: "#303236",
  },
  ratingContainer: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  ratingButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#45474B",
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#303236",
  },
  ratingText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#F4F4F5",
  },
  computedValue: {
    fontSize: 36,
    fontWeight: "700",
    color: "#34C759",
    textAlign: "center",
    paddingVertical: 20,
    borderRadius: 16,
    backgroundColor: "#202124",
  },
  computedValueContainer: {
    marginTop: 10,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#E8ECF1",
    backgroundColor: "#F8F9FB",
  },
  computedValueLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: "#6B7280",
    marginBottom: 4,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  computedValueText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#1A1A1A",
  },
  customFields: {
    marginTop: 12,
    gap: 8,
  },
  assessmentTitle: { color: "#F4F4F5", fontSize: 24, fontWeight: "700", textAlign: "center", marginBottom: 28 },
  assessmentTitleRow: { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  backButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: "#202A22", borderWidth: 1, borderColor: "#34C759" },
  backButtonPlaceholder: { width: 44, height: 44 },
});
