const appJson = require("./app.json");
const { withAndroidManifest } = require("expo/config-plugins");
const withWorkoutVolumeSplit = require("./plugins/with-workout-volume-split");

module.exports = () => {
  const expo = appJson.expo;
  const apiUrl = process.env.EXPO_PUBLIC_API_URL || expo.extra.apiUrl;
  const googleMapsApiKey = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || expo.extra.googleMapsApiKey;

  return {
    ...expo,
    android: {
      ...expo.android,
      googleServicesFile: "./google-services.json",
    },
    extra: {
      ...expo.extra,
      apiUrl,
      googleMapsApiKey,
    },
    plugins: [
      withWorkoutVolumeSplit,
      [
        "expo-audio",
        {
          enableBackgroundPlayback: true,
          enableBackgroundRecording: false,
          recordAudioAndroid: false,
          microphonePermission: false,
        },
      ],
      (config) =>
        withAndroidManifest(config, (manifestConfig) => {
          const application = manifestConfig.modResults.manifest.application?.[0];
          const mainActivity = application?.activity?.find(
            (activity) => activity.$?.["android:name"] === ".MainActivity"
          );
          if (mainActivity) {
            const intentFilters = mainActivity["intent-filter"] ?? (mainActivity["intent-filter"] = []);
            const hasGarminScheme = intentFilters.some((intentFilter) =>
              intentFilter.data?.some((item) => item.$?.["android:scheme"] === "garmin")
            );
            if (!hasGarminScheme) {
              intentFilters.push({
                action: [{ $: { "android:name": "android.intent.action.VIEW" } }],
                category: [
                  { $: { "android:name": "android.intent.category.DEFAULT" } },
                  { $: { "android:name": "android.intent.category.BROWSABLE" } },
                ],
                data: [{ $: { "android:scheme": "garmin" } }],
              });
            }
          }
          const channelMetadata = application?.["meta-data"]?.find(
            (metadata) =>
              metadata.$?.["android:name"] ===
              "com.google.firebase.messaging.default_notification_channel_id"
          );

          if (!channelMetadata) {
            throw new Error("Firebase default notification channel metadata was not found.");
          }

          channelMetadata.$["tools:replace"] = "android:value";

          const colorMetadata = application?.["meta-data"]?.find(
            (metadata) =>
              metadata.$?.["android:name"] ===
              "com.google.firebase.messaging.default_notification_color"
          );

          if (!colorMetadata) {
            throw new Error("Firebase default notification color metadata was not found.");
          }

          colorMetadata.$["tools:replace"] = "android:resource";
          return manifestConfig;
        }),
      ...expo.plugins.map((plugin) => {
        if (Array.isArray(plugin) && plugin[0] === "react-native-maps") {
          return [plugin[0], { ...plugin[1], androidGoogleMapsApiKey: googleMapsApiKey }];
        }
        return plugin;
      }),
    ],
  };
};
