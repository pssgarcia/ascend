import { isRunningInExpoGo } from "expo";
import { forgottenPromptFireAt } from "@ascend/domain";
import type * as NotificationsModule from "expo-notifications";
import { useRouter } from "expo-router";
import { useEffect, useRef } from "react";
import { AppState, Platform } from "react-native";
import { t } from "../i18n";
import { useApp } from "./AppProvider";
import { createForgottenAlert } from "./forgottenAlert";
import { useSession } from "./SessionProvider";
import { workoutNotice } from "./workoutNotice";

// Android only: an ongoing notification while a workout is in progress (next set, or the end of the rest) and an
// alert when the rest is over, which also reaches the phone when the app is in the background.
const ONGOING_ID = "workout-ongoing";
const REST_ID = "workout-rest-over";
const FORGOTTEN_ID = "workout-forgotten";
const ONGOING_CHANNEL = "workout";
// An Android channel's sound can't change after creation, so the channel that plays the app's own beep got a new id
// ("rest-beep"); the old silent-default one ("rest") is deleted in ensureSetup so users don't see two "Rest timer" rows.
const REST_CHANNEL = "rest-beep";
const LEGACY_REST_CHANNEL = "rest";
// Raw resource copied into the APK by the expo-notifications plugin (app.json `sounds`); same cue as restBeep.native.ts.
const REST_SOUND = "rest_beep.wav";
const FORGOTTEN_CHANNEL = "forgotten";
// Expo Go on Android throws as soon as expo-notifications is imported (its push-token listener is gone since SDK 53),
// so the module is only loaded in a real build; in Expo Go there are no workout notifications.
const enabled = Platform.OS === "android" && !isRunningInExpoGo();
const Notifications: typeof NotificationsModule = enabled ? require("expo-notifications") : (undefined as never);

if (enabled) {
  // In the foreground the app shows the workout itself: notifications only go to the shade, without a banner or sound.
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
}

let setup: Promise<boolean> | undefined;
/** Creates the channels and asks for permission (Android 13+) once; resolves to whether notifications may be shown. */
function ensureSetup(): Promise<boolean> {
  setup ??= (async () => {
    await Notifications.setNotificationChannelAsync(ONGOING_CHANNEL, {
      name: t("Workout in progress"),
      importance: Notifications.AndroidImportance.LOW,
      showBadge: false,
    });
    await Notifications.deleteNotificationChannelAsync(LEGACY_REST_CHANNEL).catch(() => undefined);
    await Notifications.setNotificationChannelAsync(REST_CHANNEL, {
      name: t("Rest timer"),
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 400, 200, 400],
      sound: REST_SOUND,
      showBadge: false,
    });
    await Notifications.setNotificationChannelAsync(FORGOTTEN_CHANNEL, {
      name: t("Long workout"),
      importance: Notifications.AndroidImportance.DEFAULT,
      showBadge: false,
    });
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    if (!current.canAskAgain) return false;
    return (await Notifications.requestPermissionsAsync()).granted;
  })().catch(() => false);
  return setup;
}

export function WorkoutNotification() {
  const router = useRouter();
  const { profile } = useApp();
  const { session, restTimer, placeholder, forgottenNextSeconds } = useSession();
  const shown = useRef<string | null>(null);

  // Tapping either notification opens the workout.
  useEffect(() => {
    if (!enabled) return;
    const sub = Notifications.addNotificationResponseReceivedListener((r) => {
      const id = r.notification.request.identifier;
      if (id === ONGOING_ID || id === REST_ID || id === FORGOTTEN_ID) router.push("/workout");
    });
    return () => sub.remove();
  }, [router]);

  const restEndsAt = restTimer && restTimer.endAt > Date.now() ? restTimer.endAt : undefined;
  const notice = session ? workoutNotice(session, { restEndsAt, placeholder, units: profile }) : null;
  const key = notice ? `${notice.title}\n${notice.body}` : null;

  // Ongoing notification: replaced (same identifier) whenever its text changes, removed when the workout ends.
  useEffect(() => {
    if (!enabled || key === shown.current) return;
    shown.current = key;
    void (async () => {
      if (!notice) {
        await Notifications.dismissNotificationAsync(ONGOING_ID).catch(() => undefined);
        return;
      }
      if (!(await ensureSetup())) return;
      await Notifications.scheduleNotificationAsync({
        identifier: ONGOING_ID,
        content: { title: notice.title, body: notice.body, sticky: true, autoDismiss: false, data: { url: "/workout" } },
        trigger: { channelId: ONGOING_CHANNEL },
      }).catch(() => undefined);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` carries the notice text.
  }, [key]);

  // Rest-over alert, scheduled for the end of the rest so it fires even with the screen off.
  const restEnd = restTimer?.endAt;
  useEffect(() => {
    if (!enabled) return;
    void (async () => {
      await Notifications.cancelScheduledNotificationAsync(REST_ID).catch(() => undefined);
      await Notifications.dismissNotificationAsync(REST_ID).catch(() => undefined);
      if (!restEnd || restEnd <= Date.now() || !(await ensureSetup())) return;
      await Notifications.scheduleNotificationAsync({
        identifier: REST_ID,
        content: { title: t("Rest over"), body: t("Time for the next set."), sound: REST_SOUND, data: { url: "/workout" } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: restEnd, channelId: REST_CHANNEL },
      }).catch(() => undefined);
    })();
  }, [restEnd]);

  // "Forgot to finish?" alert for when the active duration reaches the next prompt point (3 h, then 4 h). Reconciled
  // whenever the clock changes (start, pause, resume, duration correction, "keep going") and removed when the workout
  // ends. Runs are serialized and stale ones are dropped, so a slow permission/setup can never schedule an orphan.
  const latest = useRef({ session, forgottenNextSeconds });
  latest.current = { session, forgottenNextSeconds };
  const alert = useRef<ReturnType<typeof createForgottenAlert>>(undefined);
  alert.current ??= createForgottenAlert(
    {
      cancelScheduled: () => Notifications.cancelScheduledNotificationAsync(FORGOTTEN_ID),
      dismissPresented: () => Notifications.dismissNotificationAsync(FORGOTTEN_ID),
      ensureSetup,
      schedule: async (fireAt) => {
        await Notifications.scheduleNotificationAsync({
          identifier: FORGOTTEN_ID,
          content: { title: t("Long workout"), body: t("Did you forget to finish your workout? Tap to review it."), data: { url: "/workout" } },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: fireAt, channelId: FORGOTTEN_CHANNEL },
        });
      },
    },
    () => {
      const { session: current, forgottenNextSeconds: next } = latest.current;
      return { active: !!current, fireAt: current ? forgottenPromptFireAt(current, Date.now(), next) : null };
    },
  );
  const hasSession = !!session;
  const lastEvent = session?.timeEvents.at(-1)?.at;
  const adjust = session?.durationAdjustSeconds;
  const startedAt = session?.startedAt;
  const sessionId = session?.id;
  useEffect(() => {
    if (!enabled) return;
    void alert.current?.sync();
    // The values above are exactly what changes the moment the clock would reach the prompt.
  }, [hasSession, sessionId, lastEvent, adjust, startedAt, forgottenNextSeconds]);
  useEffect(() => () => alert.current?.dispose(), []);

  // When the app comes back to the foreground the rest-over alert has done its job.
  useEffect(() => {
    if (!enabled) return;
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") return;
      void Notifications.dismissNotificationAsync(REST_ID).catch(() => undefined);
      void Notifications.dismissNotificationAsync(FORGOTTEN_ID).catch(() => undefined);
    });
    return () => sub.remove();
  }, []);

  return null;
}
