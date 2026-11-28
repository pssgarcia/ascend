import { useRouter } from "expo-router";
import React from "react";
import { Linking, Pressable, View } from "react-native";
import { t } from "../i18n";
import { Icon } from "../ui/graphics";
import { NavHeader, Screen, T } from "../ui/kit";
import { colors, space } from "../ui/theme";

const REPDB_CREDIT = "Exercise data by RepDB (repdb.co)";

/** Third-party content the app shows. The RepDB free-tier licence requires this visible link (D128). */
export default function Credits() {
  const router = useRouter();
  return (
    <Screen padded={false}>
      <NavHeader title={t("Credits")} onBack={() => router.back()} backIcon={<Icon name="arrowLeft" size={26} />} />
      <View style={{ padding: space.lg, gap: space.xs }}>
        <T v="small" color={colors.muted}>{t("Exercise images")}</T>
        <Pressable accessibilityRole="link" accessibilityLabel={REPDB_CREDIT} onPress={() => void Linking.openURL("https://repdb.co")}>
          <T color={colors.accent}>{REPDB_CREDIT}</T>
        </Pressable>
      </View>
    </Screen>
  );
}
