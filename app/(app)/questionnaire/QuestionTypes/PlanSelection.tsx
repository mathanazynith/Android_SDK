import React from "react";
import { Feather } from "@expo/vector-icons";
import { View } from "react-native";
import DistanceTimePaceSelector from "./DistanceTimePaceSelector";
import { RacePredictionCard, type RacePrediction } from "../components/QuestionTypes/EventRegistration";

interface PlanOption {
  id: string;
  label: string;
  value: string;
}

interface PlanSelectionProps {
  options: PlanOption[];
  title?: string;
  subtitle?: string;
  distanceLabel?: string;
  timeLabel?: string;
  timeHint?: string;
  optionsHint?: string;
  selectedValue?: string;
  onSelect: (value: any, customValues?: Record<string, any> | null) => void;
  customValues?: {
    distance?: string;
    time?: string;
    pace?: string;
    unit?: string;
  };
  onCustomChange?: (field: string, value: string) => void;
  racePrediction?: RacePrediction | null;
  onSelectSuggestedTime?: (time: string) => void;
  isRacePredictionLoading?: boolean;
  racePredictionError?: string | null;
  distanceError?: string;
  timeError?: string;
}

const PlanSelection: React.FC<PlanSelectionProps> = ({
  options,
  title = "What is your primary running goal?",
  subtitle = "Pick a preset distance or enter your own details",
  distanceLabel = "Distance",
  timeLabel = "What is your target finish time for this goal?",
  timeHint = "Enter HH:MM:SS",
  optionsHint = "Select a common distance or custom option",
  selectedValue,
  onSelect,
  customValues,
  onCustomChange,
  racePrediction,
  onSelectSuggestedTime,
  isRacePredictionLoading,
  racePredictionError,
  distanceError,
  timeError,
}) => {
  return (
    <View style={{ gap: 14 }}>
      <DistanceTimePaceSelector
        title={title}
        subtitle={subtitle}
        icon={<Feather name="flag" size={18} color="#34C759" />}
        options={options}
        selectedValue={selectedValue}
        onSelect={onSelect}
        customValues={customValues}
        onCustomChange={onCustomChange}
        distanceError={distanceError}
        timeError={timeError}
        distanceField="distance"
        timeField="time"
        paceField="pace"
        distanceLabel={distanceLabel}
        timeLabel={timeLabel}
        customDistanceLabel="Enter Distance"
        timeHint={timeHint}
        optionsHint={optionsHint}
      />
      <RacePredictionCard
        prediction={racePrediction}
        isLoading={isRacePredictionLoading}
        error={racePredictionError}
        onSelectTime={onSelectSuggestedTime}
      />
    </View>
  );
};

export default PlanSelection;
