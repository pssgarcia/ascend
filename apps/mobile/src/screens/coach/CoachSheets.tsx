import { EQUIPMENT, type Equipment, type Experience, type UserProfile } from "@ascend/domain";
import React, { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { CoachChat } from "../../core/coachChats";
import { fmtAgo, t } from "../../i18n";
import { L } from "../../i18n/labels";
import { Icon, type IconName } from "../../ui/graphics";
import { Button, Chip, Row, Sheet, T, TextField } from "../../ui/kit";
import { colors, radius, space } from "../../ui/theme";

const GOALS = ["Build muscle", "Get stronger", "Lose fat", "General fitness", "Athletic performance"];
const EXPERIENCE: Experience[] = ["beginner", "intermediate", "advanced"];

/** How the coach works: behind the help button, so the chat itself stays clean. */
export function HelpSheet({ visible, onClose, onEditAbout }: { visible: boolean; onClose: () => void; onEditAbout: () => void }) {
  const items: Array<{ icon: IconName; title: string; body: string }> = [
    { icon: "spark", title: t("Talk about your training"), body: t("The coach reads your logged workouts, goals and limits, and answers from that data. It asks when it needs more information.") },
    { icon: "check", title: t("Nothing changes without you"), body: t("The coach explains your data and the load suggested for each exercise. It can propose swapping one exercise; you apply or dismiss it, and every applied change becomes a new routine version you can restore.") },
    { icon: "history", title: t("Your history stays untouched"), body: t("Completed workouts are never edited by the coach.") },
    { icon: "list", title: t("Suggestions without AI"), body: t('"Check my training" looks at your loads and reps to say when to add weight and when to ease off. It works offline.') },
    { icon: "clock", title: t("Daily limit"), body: t("To keep costs low there is a daily limit of questions. Conversations are saved on this phone.") },
  ];
  return (
    <Sheet visible={visible} onClose={onClose} title={t("How the coach works")}>
      {items.map((it) => (
        <Row key={it.title} gap={space.md} style={{ alignItems: "flex-start" }}>
          <View style={{ width: 36, height: 36, borderRadius: radius.pill, backgroundColor: colors.accentSoft, alignItems: "center", justifyContent: "center" }}>
            <Icon name={it.icon} size={18} color={colors.accent} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <T v="h3">{it.title}</T>
            <T v="small" color={colors.muted}>{it.body}</T>
          </View>
        </Row>
      ))}
      <Button label={t("Adjust goals and limits")} kind="surface" onPress={onEditAbout} />
    </Sheet>
  );
}

/** Saved conversations: open one, delete one, or start a new one. */
export function ChatsSheet({ visible, onClose, chats, currentId, onOpen, onNew, onDelete }: { visible: boolean; onClose: () => void; chats: CoachChat[]; currentId?: string; onOpen: (id: string) => void; onNew: () => void; onDelete: (id: string) => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} title={t("Conversations")} tall>
      <Button label={t("New conversation")} kind="primary" onPress={onNew} />
      {chats.length === 0 ? <T v="small" color={colors.muted} style={{ textAlign: "center", paddingVertical: space.lg }}>{t("No conversations yet.")}</T> : null}
      {chats.map((c) => (
        <Row key={c.id} style={{ borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border, paddingVertical: space.sm }}>
          <Pressable onPress={() => onOpen(c.id)} accessibilityRole="button" accessibilityLabel={c.title} style={({ pressed }) => ({ flex: 1, gap: 2, opacity: pressed ? 0.6 : 1 })}>
            <T numberOfLines={1} style={{ fontWeight: c.id === currentId ? "700" : "500" }}>{c.title}</T>
            <T v="small" color={colors.faint}>{fmtAgo(c.updatedAt)}</T>
          </Pressable>
          <Pressable onPress={() => onDelete(c.id)} accessibilityRole="button" accessibilityLabel={t("Delete conversation {name}", { name: c.title })} hitSlop={10} style={{ padding: space.sm }}>
            <Icon name="trash" size={18} color={colors.faint} />
          </Pressable>
        </Row>
      ))}
    </Sheet>
  );
}

/** What the coach knows about the user: goals, experience, time, equipment, injuries and limits. */
export function AboutSheet({ visible, onClose, profile, onSave }: { visible: boolean; onClose: () => void; profile: UserProfile; onSave: (patch: Partial<UserProfile>) => void }) {
  const [constraint, setConstraint] = useState("");
  const label = (s: string) => <T v="tiny" color={colors.muted}>{s}</T>;
  return (
    <Sheet visible={visible} onClose={onClose} title={t("About you")} tall>
      <T v="small" color={colors.muted}>{t("The coach uses this to fit its answers to you.")}</T>
      {label(t("GOALS"))}
      <Row style={{ flexWrap: "wrap" }}>
        {GOALS.map((g) => (
          <Chip key={g} label={t(g)} selected={profile.goals.includes(g)} onPress={() => onSave({ goals: profile.goals.includes(g) ? profile.goals.filter((x) => x !== g) : [...profile.goals, g] })} />
        ))}
      </Row>
      {label(t("EXPERIENCE"))}
      <Row>
        {EXPERIENCE.map((x) => <Chip key={x} label={t(x)} selected={profile.experience === x} onPress={() => onSave({ experience: x })} />)}
      </Row>
      {label(t("DAYS PER WEEK"))}
      <Row style={{ flexWrap: "wrap" }}>
        {[2, 3, 4, 5, 6].map((d) => <Chip key={d} label={String(d)} selected={profile.trainingDaysPerWeek === d} onPress={() => onSave({ trainingDaysPerWeek: d })} />)}
      </Row>
      {label(t("TIME PER SESSION"))}
      <Row style={{ flexWrap: "wrap" }}>
        {[30, 45, 60, 75, 90].map((m) => <Chip key={m} label={`${m} min`} selected={profile.sessionMinutes === m} onPress={() => onSave({ sessionMinutes: m })} />)}
      </Row>
      {label(t("EQUIPMENT YOU HAVE"))}
      <Row style={{ flexWrap: "wrap" }}>
        {EQUIPMENT.filter((q) => q !== "none").map((q: Equipment) => (
          <Chip key={q} label={L.equipment(q)} selected={profile.availableEquipment.includes(q)} onPress={() => onSave({ availableEquipment: profile.availableEquipment.includes(q) ? profile.availableEquipment.filter((x) => x !== q) : [...profile.availableEquipment, q] })} />
        ))}
      </Row>
      {label(t("INJURIES AND LIMITS"))}
      {profile.constraints.map((c, i) => (
        <Row key={i} style={{ justifyContent: "space-between" }}>
          <T style={{ flex: 1 }}>{c}</T>
          <Pressable accessibilityLabel={t("Remove limit {name}", { name: c })} onPress={() => onSave({ constraints: profile.constraints.filter((_, k) => k !== i) })} hitSlop={8}>
            <Icon name="x" size={18} color={colors.faint} />
          </Pressable>
        </Row>
      ))}
      <Row>
        <View style={{ flex: 1 }}>
          <TextField placeholder={t("e.g. left shoulder pain on overhead work")} value={constraint} onChangeText={setConstraint} accessibilityLabel={t("Add an injury or limit")} />
        </View>
        <Button
          label={t("Add")}
          small
          disabled={!constraint.trim()}
          onPress={() => {
            onSave({ constraints: [...profile.constraints, constraint.trim()] });
            setConstraint("");
          }}
        />
      </Row>
    </Sheet>
  );
}

/** Dismissing a proposal, with an optional note for the coach. */
export function DismissSheet({ visible, onClose, onDismiss }: { visible: boolean; onClose: () => void; onDismiss: (note?: string) => void }) {
  const [text, setText] = useState("");
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={t("Dismiss suggestion")}
      footer={
        <Row>
          <Button label={t("Keep it")} onPress={onClose} style={{ flex: 1 }} />
          <Button
            label={t("Dismiss")}
            kind="danger"
            style={{ flex: 1 }}
            onPress={() => {
              onDismiss(text.trim() || undefined);
              setText("");
            }}
          />
        </Row>
      }
    >
      <T color={colors.muted}>{t("Tell the coach why (optional). Your note is saved with the suggestion.")}</T>
      <TextField value={text} onChangeText={setText} placeholder={t("e.g. too heavy, I was sick last week")} multiline />
    </Sheet>
  );
}
