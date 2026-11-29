import { type AppTheme, useStyles, useTheme } from "@/theme/theme-context";
import { spacing } from "@/theme/tokens";
import React from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

type LoadingStateProps = {
  label?: string;
};

export function LoadingState({ label = "Loading data" }: LoadingStateProps) {
  const { palette } = useTheme();
  const styles = useStyles(createStyles);

  return (
    <View style={styles.container}>
      <ActivityIndicator color={palette.textMuted} size="small" />
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const createStyles = ({ palette, fonts, fs, lh }: AppTheme) =>
  StyleSheet.create({
  container: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: spacing[10],
  },
  label: {
    color: palette.textMuted,
    fontFamily: fonts.body,
    fontSize: fs(14),
    lineHeight: lh(14, 20),
    marginTop: spacing[3],
    textAlign: "center",
  },
});
