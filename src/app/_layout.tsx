import { AuthProvider } from "@/context/auth-context";
import { AppLockProvider } from "@/context/app-lock-context";
import { AppLockGate } from "@/components/auth/app-lock-gate";
import { OfflineProvider } from "@/context/offline-context";
import { OfflineBanner } from "@/components/ui/offline-banner";
import { WorkspaceProvider } from "@/context/workspace-context";
import { Stack } from "expo-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useFonts } from "expo-font";
import * as SplashScreen from "expo-splash-screen";
import React, { useEffect } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { View } from "react-native";
import { ReduceMotion, ReducedMotionConfig } from "react-native-reanimated";
import { StatusBar } from "expo-status-bar";
import { createExpoNotificationDriver } from "@/features/reminders/expo-notification-driver";
import { setNotificationDriver } from "@/hooks/use-reminders";
import { useAppearanceHydrated } from "@/store/use-appearance-store";
import { ThemeProvider, useTheme } from "@/theme/theme-context";
import "@/theme/global.css";

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

const queryClient = new QueryClient();

function ThemedShell() {
  const { palette } = useTheme();

  return (
    <View style={{ backgroundColor: palette.canvas, flex: 1 }}>
      <OfflineBanner />
      <Stack
        screenOptions={{
          animation: "fade",
          contentStyle: { backgroundColor: palette.canvas },
          headerShown: false,
        }}>
        <Stack.Screen name="onboarding" />
        <Stack.Screen name="index" />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      </Stack>
    </View>
  );
}

function StatusBarSync() {
  const { isDark } = useTheme();
  return <StatusBar style={isDark ? "light" : "dark"} />;
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    AtkinsonHyperlegible: require("../assets/fonts/AtkinsonHyperlegible-Regular.ttf"),
    "AtkinsonHyperlegible-Bold": require("../assets/fonts/AtkinsonHyperlegible-Bold.ttf"),
    "BricolageGrotesque-Bold": require("../assets/fonts/BricolageGrotesque-Bold.ttf"),
    "BricolageGrotesque-Medium": require("../assets/fonts/BricolageGrotesque-Medium.ttf"),
    "BricolageGrotesque-SemiBold": require("../assets/fonts/BricolageGrotesque-SemiBold.ttf"),
    "InstrumentSans-Bold": require("../assets/fonts/InstrumentSans-Bold.ttf"),
    "InstrumentSans-Italic": require("../assets/fonts/InstrumentSans-Italic.ttf"),
    "InstrumentSans-Medium": require("../assets/fonts/InstrumentSans-Medium.ttf"),
    "InstrumentSans-Regular": require("../assets/fonts/InstrumentSans-Regular.ttf"),
    "InstrumentSans-SemiBold": require("../assets/fonts/InstrumentSans-SemiBold.ttf"),
    "Newsreader-Italic": require("../assets/fonts/Newsreader-Italic.ttf"),
    SpaceMono: require("../assets/fonts/SpaceMono-Regular.ttf"),
    "SpaceMono-Bold": require("../assets/fonts/SpaceMono-Bold.ttf"),
  });
  // Wait for the saved theme so the first frame is never the wrong colour.
  const appearanceReady = useAppearanceHydrated();

  useEffect(() => {
    setNotificationDriver(createExpoNotificationDriver());
  }, []);

  useEffect(() => {
    if (fontsLoaded && appearanceReady) {
      void SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [appearanceReady, fontsLoaded]);

  if (!fontsLoaded || !appearanceReady) return null;

  return (
    <ThemeProvider>
      <ReducedMotionConfig mode={ReduceMotion.System} />
      <StatusBarSync />
      <QueryClientProvider client={queryClient}>
        <SafeAreaProvider>
          <AuthProvider>
            <WorkspaceProvider>
              <OfflineProvider>
                <AppLockProvider>
                  <AppLockGate>
                    <ThemedShell />
                  </AppLockGate>
                </AppLockProvider>
              </OfflineProvider>
            </WorkspaceProvider>
          </AuthProvider>
        </SafeAreaProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
