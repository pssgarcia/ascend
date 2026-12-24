import { useLocalSearchParams } from "expo-router";
import React, { useState } from "react";
import { View } from "react-native";
import { useApp } from "../core/AppProvider";
import { useCloud } from "../core/CloudProvider";
import { FeedbackFailed, submitFeedback, type FeedbackKind } from "../core/feedback";
import { useGoBack } from "../core/useGoBack";
import { t } from "../i18n";
import { isEmail } from "../lib/email";
import { Icon } from "../ui/graphics";
import { Button, Chip, NavHeader, Row, Screen, T, TextField } from "../ui/kit";
import { colors, space } from "../ui/theme";

const MAX = 4000;

/** Suggestions, problems and criticism, sent to the owner (D70). Opened from Settings and Profile. */
export default function Feedback() {
  const goBack = useGoBack();
  const { profile } = useApp();
  const cloud = useCloud();
  // Settings → Account opens this with the sync problem already written ("send report").
  const preset = useLocalSearchParams<{ kind?: string; message?: string }>();
  const [kind, setKind] = useState<FeedbackKind>(preset.kind === "problem" ? "problem" : "suggestion");
  const [message, setMessage] = useState(typeof preset.message === "string" ? preset.message.slice(0, MAX) : "");
  const [contact, setContact] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [sent, setSent] = useState(false);

  const kinds: Array<{ v: FeedbackKind; l: string }> = [
    { v: "suggestion", l: t("Suggestion") },
    { v: "problem", l: t("Problem") },
    { v: "criticism", l: t("Criticism") },
    { v: "praise", l: t("Praise") },
  ];
  const placeholder =
    kind === "problem" ? t("What happened, and what were you doing when it happened?") : kind === "praise" ? t("What do you like about the app?") : kind === "criticism" ? t("What bothers you? Be honest.") : t("What would make the app better for you?");

  const contactBad = !cloud.email && contact.trim() !== "" && !isEmail(contact);

  const send = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await submitFeedback({ kind, message, contact: cloud.email ? undefined : contact, language: profile.language });
      setSent(true);
    } catch (e) {
      const reason = e instanceof FeedbackFailed ? e.reason : "unavailable";
      setError(
        reason === "offline"
          ? t("No connection. Check your internet and try again.")
          : reason === "limit"
            ? t("You sent many messages today. Try again tomorrow.")
            : t("Could not send right now. Try again later."),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen padded={false}>
      <NavHeader title={t("Send feedback")} onBack={goBack} backIcon={<Icon name="arrowLeft" size={26} />} />
      {sent ? (
        <View style={{ padding: space.lg, gap: space.md, alignItems: "center", paddingTop: space.xxl }}>
          <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: colors.successSoft, alignItems: "center", justifyContent: "center" }}>
            <Icon name="check" size={36} color={colors.success} />
          </View>
          <T v="h2" style={{ textAlign: "center" }}>{t("Thank you!")}</T>
          <T color={colors.muted} style={{ textAlign: "center" }}>
            {cloud.email || contact.trim() ? t("Every message is read. If we need more details, we will write to you.") : t("Every message is read.")}
          </T>
          <Button label={t("Back")} kind="primary" onPress={goBack} style={{ alignSelf: "stretch" }} />
        </View>
      ) : (
        <View style={{ padding: space.lg, gap: space.md }}>
          <T color={colors.muted}>{t("Ideas, problems, criticism: everything helps make the app better. Every message is read.")}</T>
          <Row style={{ flexWrap: "wrap" }}>
            {kinds.map((k) => <Chip key={k.v} label={k.l} selected={kind === k.v} onPress={() => setKind(k.v)} />)}
          </Row>
          <TextField
            label={t("Message")}
            value={message}
            onChangeText={(v) => setMessage(v.slice(0, MAX))}
            placeholder={placeholder}
            multiline
            textAlignVertical="top"
            style={{ minHeight: 140 }}
            testID="feedback-message"
          />
          {cloud.email ? (
            <T v="small" color={colors.muted}>{t("Sent with your account e-mail ({email}) so we can reply.", { email: cloud.email })}</T>
          ) : (
            <TextField
              label={t("E-mail for a reply (optional)")}
              value={contact}
              onChangeText={setContact}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              maxLength={254}
              error={contactBad ? t("Check the e-mail address.") : undefined}
              testID="feedback-contact"
            />
          )}
          {error ? <T color={colors.danger}>{error}</T> : null}
          <Button label={busy ? t("Sending…") : t("Send")} kind="primary" disabled={busy || !message.trim() || contactBad} onPress={() => void send()} testID="feedback-send" />
          <T v="small" color={colors.faint}>{t("Your app version and phone type go with the message, to help find problems. Never your workouts or diet.")}</T>
        </View>
      )}
    </Screen>
  );
}
