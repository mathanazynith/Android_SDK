import { Stack } from "expo-router";
import TabZoomTransition from "../../../components/navigation/TabZoomTransition";
import { getTabLaunchOrigin } from "../../../components/navigation/dashboardLaunchTransition";

export default function ProfileLayout() {
  return (
    <Stack
      screenOptions={{ headerShown: false, animation: "none" }}
      screenLayout={({ route, children }) => {
        const launchOrigin = getTabLaunchOrigin(route.params);
        return (
          <TabZoomTransition
            key={route.key}
            launchOrigin={launchOrigin}
            manualClose={route.name === "info"}
            animate={Boolean(launchOrigin) || route.name !== "index"}
          >
            {children}
          </TabZoomTransition>
        );
      }}
    >
      <Stack.Screen
        name="index"
        options={{
          title: "Profile",
        }}
      />
      <Stack.Screen
        name="info"
        options={{
          title: "Info",
          presentation: "transparentModal",
          contentStyle: { backgroundColor: "transparent" },
          gestureEnabled: false,
        }}
      />

      <Stack.Screen
        name="edit"
        options={{
          title: "Edit Profile",
        }}
      />
      <Stack.Screen name="subscription" />
    </Stack>
  );
}
