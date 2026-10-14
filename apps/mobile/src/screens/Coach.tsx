import { EQUIPMENT, type Equipment, type EvidenceRef, type Experience, type Recommendation, type Routine, type UserProfile } from "@ascend/domain";
import type { CoachReply } from "@ascend/tutor";
import { useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { errorMessage, useApp, useAction, useData } from "../core/AppProvider";
import { t, tn } from "../i18n";
import { L } from "../i18n/labels";
import { describeChanges } from "../lib/describe";
import { exerciseName } from "../lib/names";
import { Icon } from "../ui/graphics";
import { Button, Card, Chip, EmptyState, Header, IconButton, Row, Screen, Section, Sheet, T, TextField, useConfirm } from "../ui/kit";
import { colors, space } from "../ui/theme";

const GOALS = ["Build muscle", "Get stronger", "Lose fat", "General fitness", "Athletic performance"];
const EXPERIENCE: Experience[] = ["beginner", "intermediate", "advanced"];

const kindLabel = (k: Recommendation["kind"]): string =>
  ({ new_routine: t("New routine"), modify_routine: t("Routine change"), progression: t("Progression"), deload: t("Deload"), swap_exercise: t("Exercise swap"), note: t("Note") })[k];

export default function Coach() {
  const { rt, profile, toast, bump } = useApp();
  const act = useAction();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [reply, setReply] = useState<CoachReply | null>(null);
  const [status, setStatus] = useState<{ configured: boolean; model?: string } | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [constraint, setConstraint] = useState("");
  const [feedbackFor, setFeedbackFor] = useState<Recommendation | null>(null);
  const [feedbackText, setFeedbackText] = useState("");
  const [showClosed, setShowClosed] = useState(false);

  const { data } = useData(async (r) => {
    const [recs, routines, all] = await Promise.all([r.coach.list(), r.app.routines.list({ includeArchived: true }), r.app.exercises.all()]);
    return { recs, routines, names: Object.fromEntries(all.map((e) => [e.id, exerciseName(e.id, e.name)])) as Record<string, string> };
  });

  useEffect(() => {
    let alive = true;
    rt.gateway.status().then((s) => alive && setStatus(s));
    return () => {
      alive = false;
    };
  }, [rt]);

  const saveProfile = (patch: Partial<UserProfile>) => act(() => rt.app.profile.save(patch), { silent: false });

  const refresh = async () => {
    const created = await act(() => rt.coach.refreshRuleBased());
    if (created) toast(created.length ? tn(created.length, "{n} new suggestion from your data", "{n} new suggestions from your data") : t("No new suggestions right now. Keep logging and check back."));
  };

  const ask = async () => {
    const q = question.trim();
    if (!q || asking) return;
    setAsking(true);
    try {
      const r = await rt.coach.ask(q);
      setReply(r);
      setQuestion("");
      bump();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setAsking(false);
    }
  };

  const open = data?.recs.filter((r) => r.status === "proposed") ?? [];
  const closed = data?.recs.filter((r) => r.status !== "proposed") ?? [];

  return (
    <Screen>
      <Header title={t("Coach")} subtitle={t("Suggestions based on your logged training")} right={<IconButton icon={<Icon name="x" size={26} />} label={t("Close")} onPress={() => router.back()} />} />
      <Card style={{ backgroundColor: colors.infoSoft, borderColor: colors.info }}>
        <Row>
          <Icon name="info" size={18} color={colors.info} />
          <T v="h3">{t("How this works")}</T>
        </Row>
        <T v="small" color={colors.muted}>
          {t("The coach reads your recorded workouts and proposes changes to your routines. Nothing changes until you accept it, every accepted change becomes a new routine version, and your completed workouts are never edited by the coach.")}
        </T>
      </Card>

      <Section title={t("About you")} right={<Chip label={aboutOpen ? t("Hide") : t("Edit")} onPress={() => setAboutOpen(!aboutOpen)} />}>
        <Card>
          <T color={colors.muted}>
            {profile.goals.length ? profile.goals.map((g) => t(g)).join(", ") : t("No goals set")} · {t(profile.experience)}
            {profile.trainingDaysPerWeek ? ` · ${t("{n} days/week", { n: profile.trainingDaysPerWeek })}` : ""}
            {profile.sessionMinutes ? ` · ${profile.sessionMinutes} min` : ""}
          </T>
          {profile.constraints.length ? <T v="small" color={colors.warn}>{t("Limits: {list}", { list: profile.constraints.join("; ") })}</T> : null}
          {aboutOpen ? (
            <View style={{ gap: space.md, marginTop: space.sm }}>
              <T v="tiny" color={colors.muted}>{t("GOALS")}</T>
              <Row style={{ flexWrap: "wrap" }}>
                {GOALS.map((g) => (
                  <Chip key={g} label={t(g)} selected={profile.goals.includes(g)} onPress={() => saveProfile({ goals: profile.goals.includes(g) ? profile.goals.filter((x) => x !== g) : [...profile.goals, g] })} />
                ))}
              </Row>
              <T v="tiny" color={colors.muted}>{t("EXPERIENCE")}</T>
              <Row>
                {EXPERIENCE.map((x) => <Chip key={x} label={t(x)} selected={profile.experience === x} onPress={() => saveProfile({ experience: x })} />)}
              </Row>
              <T v="tiny" color={colors.muted}>{t("DAYS PER WEEK")}</T>
              <Row style={{ flexWrap: "wrap" }}>
                {[2, 3, 4, 5, 6].map((d) => <Chip key={d} label={String(d)} selected={profile.trainingDaysPerWeek === d} onPress={() => saveProfile({ trainingDaysPerWeek: d })} />)}
              </Row>
              <T v="tiny" color={colors.muted}>{t("TIME PER SESSION")}</T>
              <Row style={{ flexWrap: "wrap" }}>
                {[30, 45, 60, 75, 90].map((m) => <Chip key={m} label={`${m} min`} selected={profile.sessionMinutes === m} onPress={() => saveProfile({ sessionMinutes: m })} />)}
              </Row>
              <T v="tiny" color={colors.muted}>{t("EQUIPMENT YOU HAVE")}</T>
              <Row style={{ flexWrap: "wrap" }}>
                {EQUIPMENT.filter((q) => q !== "none").map((q: Equipment) => (
                  <Chip key={q} label={L.equipment(q)} selected={profile.availableEquipment.includes(q)} onPress={() => saveProfile({ availableEquipment: profile.availableEquipment.includes(q) ? profile.availableEquipment.filter((x) => x !== q) : [...profile.availableEquipment, q] })} />
                ))}
              </Row>
              <T v="tiny" color={colors.muted}>{t("INJURIES AND LIMITS")}</T>
              {profile.constraints.map((c, i) => (
                <Row key={i} style={{ justifyContent: "space-between" }}>
                  <T style={{ flex: 1 }}>{c}</T>
                  <Pressable accessibilityLabel={t("Remove limit {name}", { name: c })} onPress={() => saveProfile({ constraints: profile.constraints.filter((_, k) => k !== i) })} hitSlop={8}>
                    <Icon name="x" size={18} color={colors.faint} />
                  </Pressable>
                </Row>
              ))}
              <Row>
                <View style={{ flex: 1 }}>
                  <TextField placeholder={t("e.g. left shoulder pain on overhead work")} value={constraint} onChangeText={setConstraint} accessibilityLabel={t("Add an injury or limit")} />
                </View>
                <Button label={t("Add")} small disabled={!constraint.trim()} onPress={async () => { await saveProfile({ constraints: [...profile.constraints, constraint.trim()] }); setConstraint(""); }} />
              </Row>
            </View>
          ) : null}
        </Card>
      </Section>

      <Section title={t("Suggestions from your data")}>
        <Button label={t("Check my training for suggestions")} kind="primary" onPress={refresh} testID="refresh-suggestions" />
        <T v="small" color={colors.faint}>{t("Uses fixed, explainable rules (double progression, plateau detection). Works offline, no AI needed.")}</T>
      </Section>

      <Section title={t("Ask the coach")}>
        <Card>
          {status && !status.configured ? (
            <T v="small" color={colors.warn}>{t("The AI coach is not connected. Set the coach server address in Settings (and add your API key on that server). Rule-based suggestions above still work.")}</T>
          ) : (
            <T v="small" color={colors.muted}>{t("The AI coach can build or adapt routines using your history, goals and limits. It will ask if it needs more information.")}</T>
          )}
          <TextField placeholder={t("e.g. Build me a 4-day upper/lower routine")} value={question} onChangeText={setQuestion} multiline accessibilityLabel={t("Ask the coach")} />
          <Button label={asking ? t("Thinking…") : t("Ask")} kind="primary" disabled={asking || !question.trim()} onPress={ask} testID="ask-coach" />
        </Card>
        {reply ? (
          <Card>
            <T v="tiny" color={colors.accent}>{t("COACH")}</T>
            <T>{reply.message}</T>
            {reply.followUpQuestions.length ? (
              <View style={{ gap: 4 }}>
                <T v="tiny" color={colors.muted}>{t("QUESTIONS FOR YOU")}</T>
                {reply.followUpQuestions.map((q, i) => <T key={i} color={colors.warn}>• {q}</T>)}
              </View>
            ) : null}
            {reply.rejected.length ? <T v="small" color={colors.faint}>{tn(reply.rejected.length, "{n} proposal was discarded because it did not pass safety checks.", "{n} proposals were discarded because they did not pass safety checks.")}</T> : null}
          </Card>
        ) : null}
      </Section>

      <Section title={t("Open suggestions ({n})", { n: open.length })}>
        {open.length === 0 ? <EmptyState title={t("No open suggestions")} body={t("Tap the button above, or ask the coach.")} /> : null}
        {open.map((r) => (
          <RecommendationCard
            key={r.id}
            rec={r}
            routines={data?.routines ?? []}
            names={data?.names ?? {}}
            profile={profile}
            onOpenWorkout={(id) => router.push(`/history/${id}`)}
            onOpenExercise={(id) => router.push(`/exercise/${encodeURIComponent(id)}`)}
            onAccept={async () => {
              const ok = await confirm({ title: t("Apply this suggestion?"), body: t("Your routine will be updated to a new version. You can see and restore earlier versions, and your logged workouts stay exactly as they are."), confirmLabel: t("Apply") });
              if (ok) {
                const done = await act(() => rt.app.recommendations.apply(r.id));
                if (done) toast(t("Applied. A new routine version was created."));
              }
            }}
            onDismiss={() => { setFeedbackFor(r); setFeedbackText(""); }}
          />
        ))}
      </Section>

      {closed.length > 0 ? (
        <Section title={t("Earlier suggestions ({n})", { n: closed.length })} right={<Chip label={showClosed ? t("Hide") : t("Show")} onPress={() => setShowClosed(!showClosed)} />}>
          {showClosed
            ? closed.map((r) => (
                <Card key={r.id}>
                  <Row style={{ justifyContent: "space-between" }}>
                    <T v="h3" style={{ flex: 1 }}>{r.title}</T>
                    <Chip label={r.status === "applied" ? t("Applied") : r.status === "rejected" ? t("Dismissed") : r.status} tone={r.status === "applied" ? "accent" : r.status === "rejected" ? "danger" : "warn"} />
                  </Row>
                  {r.feedback ? <T v="small" color={colors.muted}>{t("Your note: {text}", { text: r.feedback })}</T> : null}
                </Card>
              ))
            : null}
        </Section>
      ) : null}

      <Sheet
        visible={!!feedbackFor}
        onClose={() => setFeedbackFor(null)}
        title={t("Dismiss suggestion")}
        footer={
          <Row>
            <Button label={t("Keep it")} onPress={() => setFeedbackFor(null)} style={{ flex: 1 }} />
            <Button label={t("Dismiss")} kind="danger" style={{ flex: 1 }} onPress={async () => { const id = feedbackFor!.id; setFeedbackFor(null); await act(() => rt.app.recommendations.reject(id, feedbackText.trim() || undefined)); }} />
          </Row>
        }
      >
        <T color={colors.muted}>{t("Tell the coach why (optional). Your note is saved with the suggestion.")}</T>
        <TextField value={feedbackText} onChangeText={setFeedbackText} placeholder={t("e.g. too heavy, I was sick last week")} multiline />
      </Sheet>
      {dialog}
    </Screen>
  );
}

function RecommendationCard({
  rec,
  routines,
  names,
  profile,
  onAccept,
  onDismiss,
  onOpenWorkout,
  onOpenExercise,
}: {
  rec: Recommendation;
  routines: Routine[];
  names: Record<string, string>;
  profile: UserProfile;
  onAccept: () => void;
  onDismiss: () => void;
  onOpenWorkout: (id: string) => void;
  onOpenExercise: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const lines = describeChanges(rec.changes, { routines, names, profile });
  const stale = Object.entries(rec.basedOn).some(([id, v]) => {
    const r = routines.find((x) => x.id === id);
    return !r || r.version !== v;
  });
  return (
    <Card>
      <Row style={{ justifyContent: "space-between" }}>
        <Chip label={kindLabel(rec.kind)} tone="info" />
        <T v="small" color={colors.faint}>{rec.model?.provider === "rules" ? t("Rule-based") : `AI · ${rec.model?.model ?? ""}`} · {t("{level} confidence", { level: t(rec.confidence) })}</T>
      </Row>
      <T v="h3">{rec.title}</T>
      <T color={colors.muted}>{rec.summary}</T>
      {lines.length > 0 ? (
        <View style={{ gap: 4, backgroundColor: colors.surface2, borderRadius: 10, padding: space.md }}>
          <T v="tiny" color={colors.muted}>{t("PROPOSED CHANGES")}</T>
          {lines.map((l, i) => <T key={i} v="small">• {l}</T>)}
        </View>
      ) : null}
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityLabel={open ? t("Hide the reasoning") : t("Show the reasoning")}>
        <T v="small" color={colors.accent}>{open ? t("Hide reasoning") : t("Why? Show the reasoning and data")}</T>
      </Pressable>
      {open ? (
        <View style={{ gap: space.sm }}>
          <T>{rec.rationale}</T>
          {rec.assumptions.length ? (
            <View>
              <T v="tiny" color={colors.muted}>{t("ASSUMPTIONS")}</T>
              {rec.assumptions.map((a, i) => <T key={i} v="small" color={colors.muted}>• {a}</T>)}
            </View>
          ) : null}
          <T v="tiny" color={colors.muted}>{t("BASED ON (RECORDED DATA)")}</T>
          <Row style={{ flexWrap: "wrap" }}>
            {rec.evidence.map((e, i) => <EvidenceChip key={i} e={e} names={names} onWorkout={onOpenWorkout} onExercise={onOpenExercise} />)}
          </Row>
        </View>
      ) : null}
      {stale ? <T v="small" color={colors.warn}>{t("Your routine changed after this was suggested; refresh suggestions to get an up-to-date one.")}</T> : null}
      <Row>
        <Button label={t("Dismiss")} onPress={onDismiss} style={{ flex: 1 }} />
        {rec.changes.length > 0 ? <Button label={t("Apply")} kind="primary" onPress={onAccept} disabled={stale} style={{ flex: 1 }} testID={`apply-${rec.id}`} /> : null}
      </Row>
    </Card>
  );
}

function EvidenceChip({ e, names, onWorkout, onExercise }: { e: EvidenceRef; names: Record<string, string>; onWorkout: (id: string) => void; onExercise: (id: string) => void }) {
  if (e.type === "workout") return <Chip label={t("Workout")} onPress={() => onWorkout(e.workoutId)} />;
  if (e.type === "exercise_trend") return <Chip label={t("{name} trend", { name: names[e.exerciseId] ?? t("Exercise") })} onPress={() => onExercise(e.exerciseId)} />;
  if (e.type === "record") return <Chip label={t("{name} record", { name: names[e.exerciseId] ?? t("Exercise") })} onPress={() => onExercise(e.exerciseId)} />;
  return <Chip label={t("Your {field}", { field: t(e.field) })} />;
}
