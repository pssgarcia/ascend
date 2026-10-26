import { useRouter } from "expo-router";
import React, { useState } from "react";
import { View } from "react-native";
import { useApp } from "../core/AppProvider";
import { dismissInstallHint, installEnv, useInstallApp, type InstallPlatform } from "../core/installApp";
import { t } from "../i18n";
import { Icon, type IconName } from "../ui/graphics";
import { Button, Card, ListHeader, NavHeader, Screen, Segmented, T } from "../ui/kit";
import { colors, radius, space } from "../ui/theme";

interface Step {
  icon: IconName;
  title: string;
  hint: string;
}

function steps(platform: InstallPlatform, iosNotSafari: boolean): Step[] {
  if (platform === "ios") {
    return [
      iosNotSafari
        ? { icon: "share", title: t("Tap the Share button"), hint: t("In Chrome and Edge it is in the address bar, at the top right. If you cannot find it, open this page in Safari.") }
        : { icon: "share", title: t("Tap the Share button"), hint: t("The square with an arrow pointing up, in Safari's bottom bar. In newer versions it is inside the ··· menu.") },
      { icon: "addSquare", title: t('Tap "Add to Home Screen"'), hint: t('Scroll the list down. If it is missing, tap "Edit Actions" at the end and turn it on.') },
      { icon: "check", title: t('Keep "Open as Web App" on and tap Add'), hint: t("The Ascend icon appears on your home screen. From now on, open the app from it.") },
    ];
  }
  if (platform === "android") {
    return [
      { icon: "moreVertical", title: t("Open the browser menu"), hint: t("The three dots ⋮ at the top right of Chrome.") },
      { icon: "addSquare", title: t('Tap "Install app" or "Add to Home screen"'), hint: t("In Samsung Internet: menu ≡ at the bottom → Add page to → Home screen.") },
      { icon: "check", title: t("Confirm with Install"), hint: t("The Ascend icon appears next to your other apps. From now on, open the app from it.") },
    ];
  }
  return [
    { icon: "download", title: t("Click the install icon in the address bar"), hint: t("In Chrome and Edge it sits at the right end of the address bar.") },
    { icon: "moreVertical", title: t('Or open the browser menu and choose "Install"'), hint: t("Chrome: ⋮ → Cast, save and share → Install page as app. Safari on a Mac: File → Add to Dock.") },
    { icon: "check", title: t("Confirm with Install"), hint: t("Ascend opens in its own window, without the browser bars.") },
  ];
}

/** Tutorial for adding the web app to the home screen, with the browser's own install button when it offers one. */
export default function InstallApp() {
  const router = useRouter();
  const { toast } = useApp();
  const install = useInstallApp();
  const [env] = useState(installEnv);
  const [platform, setPlatform] = useState<InstallPlatform>(env.platform);

  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  const installNow = async () => {
    if (await install.prompt()) {
      dismissInstallHint();
      toast(t("Installed. Open Ascend from your home screen."));
    }
  };
  const benefit = (icon: IconName, title: string, body: string) => (
    <View style={{ flexDirection: "row", gap: space.md, alignItems: "flex-start" }}>
      <Icon name={icon} size={22} color={colors.accent} />
      <View style={{ flex: 1 }}>
        <T style={{ fontWeight: "600" }}>{title}</T>
        <T v="small" color={colors.muted}>{body}</T>
      </View>
    </View>
  );

  return (
    <Screen padded={false}>
      <NavHeader title={t("Add to home screen")} onBack={back} backIcon={<Icon name="arrowLeft" size={26} />} />
      <View style={{ padding: space.lg, gap: space.lg }}>
        <View style={{ alignItems: "center", gap: space.sm, paddingTop: space.md }}>
          <View style={{ width: 72, height: 72, borderRadius: 20, backgroundColor: colors.accentSoft, alignItems: "center", justifyContent: "center" }}>
            <Icon name="phone" size={36} color={colors.accent} />
          </View>
          <T v="title" style={{ textAlign: "center", fontSize: 26 }}>{install.installed ? t("Ascend is installed") : t("Install Ascend on your phone")}</T>
          <T color={colors.muted} style={{ textAlign: "center" }}>
            {install.installed ? t("You are using the installed app. Nothing else to do.") : t("It takes a few seconds and needs no app store.")}
          </T>
        </View>

        {!install.installed && install.canPrompt ? <Button label={t("Install now")} kind="primary" onPress={() => void installNow()} testID="install-now" /> : null}

        {!install.installed && env.inAppBrowser ? (
          <Card style={{ backgroundColor: colors.surface2, gap: space.xs }}>
            <T style={{ fontWeight: "600" }}>{t("Open this page in your browser first")}</T>
            <T v="small" color={colors.muted}>{t('The browser inside Instagram, WhatsApp and similar apps cannot install it. Tap the menu (··· or ⋮) and choose "Open in browser" or "Open in Safari".')}</T>
          </Card>
        ) : null}
      </View>

      {install.installed ? null : (
        <>
          <View style={{ paddingHorizontal: space.lg }}>
            <Segmented
              value={platform}
              onChange={setPlatform}
              options={[
                { value: "ios", label: "iPhone" },
                { value: "android", label: "Android" },
                { value: "desktop", label: t("Computer") },
              ]}
            />
          </View>
          <View style={{ padding: space.lg, gap: space.md }}>
            {steps(platform, platform === "ios" && env.iosNotSafari).map((s, i) => (
              <View key={s.title} style={{ flexDirection: "row", gap: space.md, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.surface }} testID={`install-step-${i + 1}`}>
                <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center" }}>
                  <T style={{ fontWeight: "700" }} color={colors.accentInk}>{String(i + 1)}</T>
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <T style={{ fontWeight: "600" }}>{s.title}</T>
                  <T v="small" color={colors.muted}>{s.hint}</T>
                </View>
                <Icon name={s.icon} size={24} color={colors.accent} />
              </View>
            ))}
          </View>
        </>
      )}

      <ListHeader title={t("Why install")} />
      <View style={{ paddingHorizontal: space.lg, paddingBottom: space.xxl, gap: space.lg }}>
        {benefit("home", t("Opens like any other app"), t("Full screen, with its own icon, and no address bar in the way during a workout."))}
        {benefit("database", t("Keeps your data safer"), t("Browsers may erase data of sites you have not opened in a while; the installed app keeps it. Sign in too, so a copy stays in your account."))}
        {benefit("download", t("Works without internet"), t("Log your workouts in the gym even with no signal."))}
        {install.installed ? null : <Button label={t("Not now")} kind="ghost" onPress={() => { dismissInstallHint(); back(); }} testID="install-later" />}
      </View>
    </Screen>
  );
}
