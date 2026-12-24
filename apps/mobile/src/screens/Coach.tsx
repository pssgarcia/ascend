import { swapInWorkout, type Recommendation } from "@ascend/domain";
import { GatewayError } from "@ascend/tutor";
import * as Crypto from "expo-crypto";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Animated, Keyboard, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { errorMessage, useAction, useApp, useData } from "../core/AppProvider";
import { chatTitle, type ChatMessage, type CoachChat } from "../core/coachChats";
import { questionForMessage, questionState, replyMetadata, retryReply, toHistory } from "../core/coachConversation";
import { useCloud } from "../core/CloudProvider";
import { useSession } from "../core/SessionProvider";
import { useGoBack } from "../core/useGoBack";
import { t, tn } from "../i18n";
import { exerciseName } from "../lib/names";
import { Icon } from "../ui/graphics";
import { Button, IconButton, Row, T, useConfirm } from "../ui/kit";
import { colors, radius, space, typeface } from "../ui/theme";
import { AboutSheet, ChatsSheet, DismissSheet, HelpSheet } from "./coach/CoachSheets";
import { CoachAnswer } from "./coach/Answer";
import { ProposalCard } from "./coach/ProposalCard";

// The coach as a chat (D63): questions on the right, answers on the left and, when asked for, an
// exercise-swap card inline, a composer at the bottom. Contract A: the coach analyzes and explains; loads come from the
// app's progression engine ("Check my training"), never from the AI. How it works sits behind the help button; past conversations behind the history button.

const newId = () => Crypto.randomUUID();

/** An answer tied to the coach question it answers: what the user's message stores (replyTo) and what the request sends (replyContext). */
type Reply = ReturnType<typeof replyMetadata>;

/** Suggested questions by theme: progression, balance, planning, history. */
function suggestionPool(): string[][] {
  return [
    [
      t("Look at my recent workouts and tell me where I'm progressing"),
      t("Explain why the app suggests these loads"),
      t("Has any lift stalled, and why?"),
      t("Which exercises are going backwards, and why?"),
    ],
    [t("Is my weekly volume balanced across muscle groups?"), t("Am I doing too much pushing and too little pulling?")],
    [
      t("How often am I training each muscle group?"),
      t("Am I missing any muscle group in my routines?"),
      t("Swap an exercise I can't do today"),
      t("I'm short on time. Which exercises matter most for me?"),
    ],
    [t("How much have my main lifts improved in the last weeks?"), t("What was my best workout recently, and why?")],
  ];
}

/** Three suggestions from three different themes, picked again for every new conversation. */
function pickSuggestions(random: () => number = Math.random): string[] {
  const pool = suggestionPool();
  const themes = pool.map((_, i) => i);
  for (let i = themes.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [themes[i], themes[j]] = [themes[j]!, themes[i]!];
  }
  return themes.slice(0, 3).map((i) => pool[i]![Math.floor(random() * pool[i]!.length)]!);
}

/** Keyboard height: the app draws edge to edge on Android, so the composer has to move up by itself. */
function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const show = Keyboard.addListener(showEvent, (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener(hideEvent, () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
}

export default function Coach() {
  const { rt, profile, bump, toast } = useApp();
  const act = useAction();
  const { session, run } = useSession();
  const router = useRouter();
  const goBack = useGoBack();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const cloud = useCloud();
  const { confirm, dialog } = useConfirm();
  const scroll = useRef<ScrollView>(null);
  const input = useRef<TextInput>(null);
  // Scrolling to the end belongs to ARRIVALS (a conversation opened, a message added, the typing indicator shown), not to
  // every size change: growing the composer must leave the reader where they are. An arrival
  // raises a flag; the next measured content size consumes it once.
  const scrollPending = useRef(false);
  const seen = useRef<{ chatId: string | null; lastId: string | null; waiting: boolean }>({ chatId: null, lastId: null, waiting: false });

  // The conversation on screen is an id into the store, which every screen and the app-level coordinator share: what is shown
  // is always the latest stored chat, never a snapshot taken when a request started.
  const [openChatId, setOpenChatId] = useState<string | null>(null);
  const openId = useRef<string | null>(null);
  const [storeRev, setStoreRev] = useState(0);
  useEffect(() => rt.chats.subscribe(() => setStoreRev((v) => v + 1)), [rt]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- storeRev re-reads the chat store when it changes.
  const chat = useMemo(() => (openChatId ? (rt.chats.get(openChatId) ?? null) : null), [rt, openChatId, storeRev]);
  const { ask } = useLocalSearchParams<{ ask?: string }>();
  /** `ask`: a question another screen wrote for the person, who still sends it. */
  const [draft, setDraft] = useState(ask ?? "");
  /** The coach question the next message answers (set by Reply, shown as a quote in the composer). Never carried to another conversation. */
  const [activeReply, setActiveReply] = useState<Reply | null>(null);
  /** Conversations waiting for an answer through the synchronous endpoint (the screen waits for those itself). */
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(new Set());
  /** Conversations whose answer is being produced in the background: the coordinator owns those, whatever screen is open. */
  // eslint-disable-next-line react-hooks/exhaustive-deps -- storeRev re-reads the coordinator when the store changes.
  const working = useMemo(() => rt.coordinator.workingChatIds(), [rt, storeRev]);
  const busy = (id: string) => waiting.has(id) || working.has(id);
  const pending = !!chat && busy(chat.id);
  const [status, setStatus] = useState<{ configured: boolean; generations?: boolean } | null>(null);
  const [rejectedLogin, setRejectedLogin] = useState(false);
  const [sheet, setSheet] = useState<"help" | "chats" | "about" | null>(null);
  const [dismissing, setDismissing] = useState<Recommendation | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- storeRev re-reads the chat store when it changes.
  const chats = useMemo(() => rt.chats.list(), [rt, storeRev]);
  // Leaving the screen while an answer is on its way, and coming back: the conversation is still there, still waiting or answered.
  useEffect(() => {
    const id = rt.chats.recallOpen();
    if (id && !openId.current) {
      openId.current = id;
      setOpenChatId(id);
      rt.coordinator.kick(id);
    }
    return () => {
      const open = openId.current;
      if (open && rt.coordinator.workingChatIds().has(open)) rt.chats.rememberOpen(open);
    };
  }, [rt]);
  const [suggestions, setSuggestions] = useState(() => pickSuggestions());

  // The AI coach answers signed-in users only (the server checks the account and a daily limit).
  const needsLogin = rejectedLogin || (cloud.configured && cloud.ready && !cloud.email);

  const { data } = useData(async (r) => {
    const [recs, routines, all] = await Promise.all([r.coach.list(), r.app.routines.list({ includeArchived: true }), r.app.exercises.all()]);
    return { recs, routines, names: Object.fromEntries(all.map((e) => [e.id, exerciseName(e.id, e.name)])) as Record<string, string> };
  });
  const recsById = useMemo(() => new Map((data?.recs ?? []).map((r) => [r.id, r])), [data]);
  const openCount = (data?.recs ?? []).filter((r) => r.status === "proposed").length;

  useEffect(() => {
    let alive = true;
    rt.coachServer.status().then((s) => alive && setStatus(s));
    return () => {
      alive = false;
    };
  }, [rt]);

  /** Answers from the fixed-rule actions ("Check my training", "Show open suggestions"): shown in the thread, never stored in the conversation history. */
  const [localMessages, setLocalMessages] = useState<ChatMessage[]>([]);
  const messages = useMemo(() => (localMessages.length ? [...(chat?.messages ?? []), ...localMessages] : (chat?.messages ?? [])), [chat, localMessages]);
  // The AI notice sits under the latest AI answer only: not under offline rule answers (local), nor under a failure.
  const lastAiAnswerId = useMemo(() => [...(chat?.messages ?? [])].reverse().find((m) => m.role === "coach" && !m.failed && !m.local)?.id, [chat]);
  const chatId = chat?.id ?? null;
  const lastId = messages[messages.length - 1]?.id ?? null;
  useLayoutEffect(() => {
    const prev = seen.current;
    if (chatId !== prev.chatId || lastId !== prev.lastId || (pending && !prev.waiting)) scrollPending.current = true;
    seen.current = { chatId, lastId, waiting: pending };
  }, [chatId, lastId, pending]);
  const onThreadSize = () => {
    if (!scrollPending.current) return;
    scrollPending.current = false;
    scroll.current?.scrollToEnd({ animated: true });
  };
  /** When this conversation came on screen: only answers that arrive after it, with the person watching, are revealed. */
  const openedAt = useRef(Date.now());

  const showChat = (c: CoachChat | null) => {
    openId.current = c?.id ?? null;
    openedAt.current = Date.now();
    setOpenChatId(c?.id ?? null);
    // Coming back to a conversation with an answer on its way: look at once instead of waiting for the next poll.
    if (c) rt.coordinator.kick(c.id);
  };
  /** The user moves to another conversation (or a new one): nothing of a reply being composed goes with them. */
  const openChat = (c: CoachChat | null) => {
    setLocalMessages([]);
    showChat(c);
    setActiveReply(null);
  };

  const setWaitingFor = (id: string, on: boolean) =>
    setWaiting((cur) => {
      const next = new Set(cur);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  /**
   * Adds messages to a conversation (creating it on the first message), merged by id into the LATEST stored chat, so nothing
   * written meanwhile is lost. A conversation deleted while waiting stays deleted. Returns the stored chat, or null when the
   * write was refused or failed (the user is told when it failed).
   */
  const append = (base: CoachChat | null, added: ChatMessage[]): CoachChat | null => {
    const firstUser = added.find((m) => m.role === "user");
    const id = base?.id ?? newId();
    const saved = rt.chats.append(id, added, base ? {} : { create: { title: chatTitle(firstUser?.text ?? t("Conversation")) } });
    if (!saved.ok) {
      if (saved.reason === "storage") toast(t("Could not save the conversation on this phone."), "error");
      return null;
    }
    if (!base) showChat(saved.value);
    return saved.value;
  };

  /**
   * Sends the user's own words. `association` says which coach question they answer: it is stored on the message and sent
   * beside the text; the question itself is never sent as the user's message.
   */
  const send = async (text: string, base: CoachChat | null = chat, association: Reply | null = null) => {
    const question = text.trim();
    if (!question || (base && busy(base.id))) return;
    setLocalMessages([]);
    const userMessage: ChatMessage = { id: newId(), role: "user", text: question, at: Date.now(), ...(association ? { replyTo: association.replyTo } : {}) };
    // Transport is chosen once, before the first request, from what the server says it can do. A background send is never
    // resent through the synchronous endpoint afterwards (that could answer, and count, the same question twice).
    const caps = status ?? (await rt.coachServer.status());
    // A phone whose chat storage would not survive a restart cannot promise "close the app and the answer waits": it uses the
    // synchronous endpoint, chosen here before any request.
    if (caps.generations && rt.coordinator.durable()) {
      const chatId = base?.id ?? newId();
      const sent = await rt.coordinator.send({ chatId, ...(base ? {} : { title: chatTitle(question) }), userMessage, history: toHistory(base?.messages ?? [], recsById), replyContext: association?.replyContext });
      if (!sent.ok) {
        if (sent.reason === "signed_out") setRejectedLogin(true);
        else if (sent.reason !== "busy") toast(t("Could not save the conversation on this phone."), "error");
        return;
      }
      setRejectedLogin(false);
      if (!base) showChat(rt.chats.get(chatId) ?? null);
      return;
    }
    const withQuestion = append(base, [userMessage]);
    if (!withQuestion) return;
    setWaitingFor(withQuestion.id, true);
    let reply: ChatMessage;
    try {
      const r = await rt.coach.ask(question, toHistory(withQuestion.messages.slice(0, -1), recsById), association?.replyContext);
      // A swap dropped for a compatibility reason is worth a line; one dropped because it was not asked for is not.
      const dropped = r.flags.filter((f) => f.startsWith("swap_dropped:") && f !== "swap_dropped:unsolicited").length;
      reply = { id: newId(), role: "coach", text: r.message, at: Date.now(), recommendationIds: r.recommendations.map((x) => x.id), followUp: r.followUp, answer: r.answer, discarded: dropped };
      setRejectedLogin(false);
      bump();
    } catch (e) {
      if (e instanceof GatewayError && e.code === "unauthorized") setRejectedLogin(true);
      reply = { id: newId(), role: "coach", text: errorMessage(e), at: Date.now(), failed: true };
    }
    append(withQuestion, [reply]);
    setWaitingFor(withQuestion.id, false);
  };

  /** Sends again the question a failed reply belongs to. */
  const retry = (failed: ChatMessage) => {
    if (!chat) return;
    const i = chat.messages.findIndex((m) => m.id === failed.id);
    const question = chat.messages[i - 1];
    if (i < 1 || question?.role !== "user") return;
    const earlier = chat.messages.slice(0, i - 1);
    // The server failed this very answer: retry exactly that attempt, same question bubble. The retry is saved before it is sent.
    const intent = chat.generations?.find((g) => g.userMessageId === question.id && g.terminal === "failed" && g.failedMessageId === failed.id);
    if (intent) {
      void rt.coordinator.retry({ chatId: chat.id, userMessageId: question.id, history: toHistory(earlier, recsById), replyContext: retryReply(earlier, question)?.replyContext }).then((r) => {
        if (!r.ok && r.reason === "signed_out") setRejectedLogin(true);
      });
      return;
    }
    // Anything else (a local end, an answer from the synchronous endpoint): ask again as a fresh question.
    rt.chats.removeMessages(chat.id, [question.id, failed.id]);
    void send(question.text, { ...chat, messages: earlier }, retryReply(earlier, question));
  };

  /** Sends what is in the composer, as a reply when one is active. */
  const submitDraft = () => {
    if (pending || !draft.trim()) return;
    const association = activeReply;
    setDraft("");
    setActiveReply(null);
    void send(draft, chat, association);
  };

  // A browser's textarea starts two lines tall and never grows by itself; the native input does it alone.
  useLayoutEffect(() => {
    if (Platform.OS !== "web" || !input.current) return;
    const field = input.current as unknown as HTMLTextAreaElement;
    field.style.height = "auto";
    if (draft) field.style.height = `${field.scrollHeight}px`;
  }, [draft, needsLogin]);

  /** Reply: prepares the composer (quote and focus); nothing is sent until Send. */
  const startReply = (messageId: string, q: NonNullable<ReturnType<typeof questionForMessage>>) => {
    setActiveReply(replyMetadata(messageId, q));
    input.current?.focus();
  };

  /** Fixed-rule suggestions (no AI, offline), posted as a reply in the chat. */
  const checkTraining = async () => {
    if (pending) return;
    // Question and answer are added together, so a failed check leaves no question without a reply.
    const created = await act(() => rt.coach.refreshRuleBased());
    if (!created) return;
    const open = (await rt.coach.list()).filter((r) => r.status === "proposed" && r.model?.provider === "rules");
    const text = created.length
      ? tn(created.length, "I found {n} new suggestion in your data:", "I found {n} new suggestions in your data:")
      : open.length
        ? t("Nothing new since last time. These suggestions are still open:")
        : t("No suggestions right now. Keep logging and check back.");
    setLocalMessages((cur) => [
      ...cur,
      { id: newId(), role: "user", text: t("Check my training"), at: Date.now(), local: true },
      { id: newId(), role: "coach", text, at: Date.now(), recommendationIds: open.map((r) => r.id), local: true },
    ]);
  };

  const showOpen = () => {
    const open = (data?.recs ?? []).filter((r) => r.status === "proposed");
    setLocalMessages((cur) => [
      ...cur,
      { id: newId(), role: "user", text: t("Show open suggestions"), at: Date.now(), local: true },
      { id: newId(), role: "coach", text: tn(open.length, "You have {n} open suggestion:", "You have {n} open suggestions:"), at: Date.now(), recommendationIds: open.map((r) => r.id), local: true },
    ]);
  };

  const apply = async (r: Recommendation) => {
    const ok = await confirm({ title: t("Apply this suggestion?"), body: t("Your routine will be updated to a new version. You can see and restore earlier versions, and your logged workouts stay exactly as they are."), confirmLabel: t("Apply") });
    if (!ok) return;
    const done = await act(() => rt.app.recommendations.apply(r.id));
    if (done) toast(t("Applied. A new routine version was created."));
  };

  const applyToWorkout = async (r: Recommendation) => {
    let done = false;
    await run(async () => {
      const applied = await rt.app.recommendations.applyToWorkout(r.id);
      done = true;
      return applied.session;
    });
    if (!done) return;
    bump();
    toast(t("Swapped in this workout. Your routine stays the same."));
  };

  const inWorkout = (r: Recommendation) => {
    const place = swapInWorkout(r, data?.routines ?? [], session);
    return place && place !== "logged" ? "free" : place;
  };

  const newChat = () => {
    openChat(null);
    setDraft("");
    setSheet(null);
    setSuggestions(pickSuggestions());
  };

  const empty = messages.length === 0;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <View style={styles.header}>
        <IconButton icon={<Icon name="x" size={24} />} label={t("Close")} onPress={goBack} />
        <T v="h3" style={{ flex: 1, textAlign: "center" }} numberOfLines={1}>{t("Coach")}</T>
        <Row gap={2}>
          <IconButton icon={<Icon name="help" size={22} />} label={t("How the coach works")} onPress={() => setSheet("help")} testID="coach-help" />
          <IconButton icon={<Icon name="history" size={22} />} label={t("Conversations")} onPress={() => setSheet("chats")} testID="coach-chats" />
          <IconButton icon={<Icon name="compose" size={22} color={empty ? colors.faint : colors.text} />} label={t("New conversation")} onPress={empty ? undefined : newChat} testID="coach-new" />
        </Row>
      </View>

      <ScrollView ref={scroll} testID="coach-thread" style={{ flex: 1 }} contentContainerStyle={[styles.thread, empty && { flexGrow: 1, justifyContent: "center" }]} keyboardShouldPersistTaps="handled" onContentSizeChange={onThreadSize}>
        {empty ? (
          <View style={{ gap: space.lg }}>
            <View style={{ alignItems: "center", gap: space.sm }}>
              <View style={styles.badge}>
                <Icon name="spark" size={26} color={colors.accent} />
              </View>
              <T v="h2" style={{ textAlign: "center" }}>{t("How can I help with your training?")}</T>
              <T v="small" color={colors.muted} style={{ textAlign: "center" }}>{t("Ask about your workouts, volume and progress. The coach also explains the load suggested for each exercise.")}</T>
            </View>
            <View style={{ gap: space.sm }}>
              {needsLogin ? null : suggestions.map((s) => <Suggestion key={s} label={s} onPress={() => void send(s)} testID="coach-suggestion" />)}
              <Suggestion label={t("Check my training")} hint={t("No AI, works offline")} icon="list" onPress={() => void checkTraining()} testID="check-training" />
              {openCount > 0 ? <Suggestion label={t("Show open suggestions ({n})", { n: openCount })} icon="layers" onPress={showOpen} /> : null}
            </View>
          </View>
        ) : (
          messages.map((m, mi) =>
            m.role === "user" ? (
              <View key={m.id} style={styles.userBubble}>
                {m.replyTo ? (
                  <View style={styles.answerQuote} testID={`coach-answer-quote-${m.id}`}>
                    <T v="tiny" color={colors.muted} numberOfLines={2}>{m.replyTo.question}</T>
                  </View>
                ) : null}
                <T>{m.text}</T>
              </View>
            ) : (
              <View key={m.id} style={{ gap: space.md }}>
                {m.failed ? <T style={{ lineHeight: 22 }} color={colors.danger}>{m.text}</T> : <CoachAnswer message={m} reveal={m.at >= openedAt.current} onOpenExercise={(e) => router.push(`/exercise/${encodeURIComponent(e)}`)} />}
                {(m.recommendationIds ?? []).map((id) => {
                  const r = recsById.get(id);
                  return r ? (
                    <ProposalCard
                      key={id}
                      rec={r}
                      routines={data?.routines ?? []}
                      names={data?.names ?? {}}
                      profile={profile}
                      inWorkout={inWorkout(r)}
                      onApply={() => void apply(r)}
                      onApplyToWorkout={() => void applyToWorkout(r)}
                      onDismiss={() => setDismissing(r)}
                      onOpenWorkout={(w) => router.push(`/history/${w}`)}
                      onOpenExercise={(e) => router.push(`/exercise/${encodeURIComponent(e)}`)}
                    />
                  ) : null;
                })}
                {m.discarded ? <T v="small" color={colors.faint}>{tn(m.discarded, "{n} exercise swap was discarded because it did not pass the compatibility checks.", "{n} exercise swaps were discarded because they did not pass the compatibility checks.")}</T> : null}
                <CoachQuestion message={m} state={questionState(messages, mi)} pending={pending} onAnswer={(q, option) => void send(option, chat, replyMetadata(m.id, q, option))} onReply={(q) => startReply(m.id, q)} />
                {m.failed && !needsLogin && !pending ? (
                  <Pressable onPress={() => retry(m)} accessibilityRole="button" hitSlop={6}>
                    <T v="small" color={colors.accent} style={{ fontWeight: "600" }}>{t("Try again")}</T>
                  </Pressable>
                ) : null}
                {m.id === lastAiAnswerId ? <T v="tiny" color={colors.faint} testID="coach-disclaimer">{t("The Coach is an AI and can make mistakes. Check important information.")}</T> : null}
              </View>
            ),
          )
        )}
        {pending ? <Typing /> : null}
      </ScrollView>

      <View testID="coach-composer" style={[styles.composerArea, { paddingBottom: keyboard ? keyboard + space.sm : Math.max(insets.bottom, space.sm) }]}>
        {needsLogin ? (
          <View style={styles.notice}>
            <T v="small" color={colors.muted} style={{ flex: 1 }}>{t("Sign in to your account to chat with the coach.")}</T>
            <Button label={t("Sign in")} kind="primary" small onPress={() => router.push("/login")} testID="coach-sign-in" />
          </View>
        ) : (
          <>
            {status && !status.configured ? <T v="small" color={colors.warn} style={{ paddingHorizontal: space.sm }}>{t("The AI coach is not connected. Set the coach server address in Settings.")}</T> : null}
            {activeReply ? (
              <View style={styles.replyQuote} testID="coach-reply-quote">
                <View style={{ flex: 1, gap: 2 }}>
                  <T v="tiny" color={colors.muted}>{t("Replying to")}</T>
                  <T v="small" numberOfLines={2}>{activeReply.replyTo.question}</T>
                </View>
                <IconButton icon={<Icon name="x" size={18} color={colors.muted} />} label={t("Cancel reply")} onPress={() => setActiveReply(null)} testID="coach-cancel-reply" />
              </View>
            ) : null}
            <View style={styles.composer}>
              <TextInput
                ref={input}
                value={draft}
                onChangeText={setDraft}
                placeholder={t("Message the coach")}
                placeholderTextColor={colors.faint}
                multiline
                {...(Platform.OS === "web" ? { rows: 1 } : {})}
                accessibilityLabel={t("Message the coach")}
                style={styles.input}
              />
              <Pressable
                onPress={submitDraft}
                disabled={pending || !draft.trim()}
                accessibilityRole="button"
                accessibilityLabel={t("Send")}
                testID="coach-send"
                style={[styles.send, { backgroundColor: pending || !draft.trim() ? colors.surface3 : colors.accent }]}
              >
                <Icon name="arrowUp" size={18} color={pending || !draft.trim() ? colors.faint : colors.accentInk} />
              </Pressable>
            </View>
          </>
        )}
      </View>

      <HelpSheet visible={sheet === "help"} onClose={() => setSheet(null)} onEditAbout={() => setSheet("about")} />
      <AboutSheet visible={sheet === "about"} onClose={() => setSheet(null)} profile={profile} onSave={(patch) => void act(() => rt.app.profile.save(patch))} />
      <ChatsSheet
        visible={sheet === "chats"}
        onClose={() => setSheet(null)}
        chats={chats}
        currentId={chat?.id}
        onNew={newChat}
        onOpen={(id) => {
          openChat(rt.chats.get(id) ?? null);
          setSheet(null);
        }}
        onDelete={(id) => {
          rt.chats.remove(id);
          if (chat?.id === id) openChat(null);
        }}
      />
      <DismissSheet
        visible={!!dismissing}
        onClose={() => setDismissing(null)}
        onDismiss={(note) => {
          const id = dismissing!.id;
          setDismissing(null);
          void act(() => rt.app.recommendations.reject(id, note));
        }}
      />
      {dialog}
    </View>
  );
}

/** The question a coach message asks: its text attached to the message, quick answers when closed, and Reply for a typed answer. */
function CoachQuestion({ message, state, pending, onAnswer, onReply }: { message: ChatMessage; state: ReturnType<typeof questionState>; pending: boolean; onAnswer: (q: NonNullable<ReturnType<typeof questionForMessage>>, option: string) => void; onReply: (q: NonNullable<ReturnType<typeof questionForMessage>>) => void }) {
  const q = questionForMessage(message);
  if (!q) return null;
  return (
    <View style={styles.question} testID={`coach-question-${message.id}`}>
      <T style={{ lineHeight: 22 }}>{q.question}</T>
      {q.kind === "closed" ? (
        <View style={styles.options}>
          {q.options!.map((o, i) => (
            <Pressable
              key={o}
              onPress={() => onAnswer(q, o)}
              disabled={pending || !state.interactive}
              accessibilityRole="button"
              accessibilityLabel={t("Answer: {option}", { option: o })}
              accessibilityState={{ disabled: pending || !state.interactive, selected: state.selected === o }}
              testID={`coach-option-${message.id}-${i}`}
              style={({ pressed }) => [styles.option, (pending || !state.interactive) && { opacity: state.selected === o ? 1 : 0.5 }, state.selected === o && { backgroundColor: colors.surface2 }, pressed && { backgroundColor: colors.surface2 }]}
            >
              <T v="small" color={colors.accent} style={{ fontWeight: "600" }}>{o}</T>
            </Pressable>
          ))}
        </View>
      ) : null}
      {state.interactive ? <Pressable onPress={() => onReply(q)} accessibilityRole="button" accessibilityLabel={t("Reply")} testID={`coach-reply-${message.id}`} hitSlop={6} style={styles.replyAction}>
        <Icon name="compose" size={16} color={colors.accent} />
        <T v="small" color={colors.accent} style={{ fontWeight: "600" }}>{t("Reply")}</T>
      </Pressable> : null}
    </View>
  );
}

function Suggestion({ label, hint, icon, onPress, testID }: { label: string; hint?: string; icon?: "list" | "layers"; onPress: () => void; testID?: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} testID={testID} style={({ pressed }) => [styles.suggestion, pressed && { backgroundColor: colors.surface2 }]}>
      {icon ? <Icon name={icon} size={18} color={colors.muted} /> : null}
      <View style={{ flex: 1 }}>
        <T>{label}</T>
        {hint ? <T v="small" color={colors.faint}>{hint}</T> : null}
      </View>
      <Icon name="chevronRight" size={16} color={colors.faint} />
    </Pressable>
  );
}

/** Three pulsing dots and what is going on, while the coach is answering. */
function Typing() {
  const dots = useRef([0, 1, 2].map(() => new Animated.Value(0.3))).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.stagger(
        160,
        dots.map((d) => Animated.sequence([Animated.timing(d, { toValue: 1, duration: 320, useNativeDriver: true }), Animated.timing(d, { toValue: 0.3, duration: 320, useNativeDriver: true })])),
      ),
    );
    loop.start();
    return () => loop.stop();
  }, [dots]);
  return (
    <View accessible accessibilityLabel={t("Looking at your workouts…")} style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: space.sm }}>
      {dots.map((d, i) => (
        <Animated.View key={i} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.muted, opacity: d }} />
      ))}
      <T v="small" color={colors.muted} style={{ marginLeft: space.xs }}>{t("Looking at your workouts…")}</T>
    </View>
  );
}

const styles = {
  get header() {
    return { flexDirection: "row" as const, alignItems: "center" as const, paddingHorizontal: space.sm, minHeight: 52, gap: space.xs };
  },
  get thread() {
    return { padding: space.lg, gap: space.lg, paddingBottom: space.xl };
  },
  get badge() {
    return { width: 56, height: 56, borderRadius: radius.pill, backgroundColor: colors.accentSoft, alignItems: "center" as const, justifyContent: "center" as const, marginBottom: space.xs };
  },
  get userBubble() {
    return { alignSelf: "flex-end" as const, maxWidth: "85%" as const, backgroundColor: colors.surface2, borderRadius: 20, borderBottomRightRadius: 6, paddingHorizontal: space.md + 2, paddingVertical: space.sm + 2 };
  },
  get question() {
    return { gap: space.sm, alignItems: "flex-start" as const, borderLeftWidth: 2, borderLeftColor: colors.accentSoft, paddingLeft: space.md };
  },
  get options() {
    return { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: space.xs };
  },
  get option() {
    return { minHeight: 44, justifyContent: "center" as const, paddingHorizontal: space.lg, borderRadius: radius.pill, backgroundColor: colors.accentSoft };
  },
  get replyAction() {
    return { flexDirection: "row" as const, alignItems: "center" as const, gap: 6, minHeight: 44, alignSelf: "flex-start" as const };
  },
  get answerQuote() {
    return { borderLeftWidth: 2, borderLeftColor: colors.faint, paddingLeft: space.sm, marginBottom: space.xs };
  },
  get replyQuote() {
    return { flexDirection: "row" as const, alignItems: "center" as const, gap: space.sm, backgroundColor: colors.surface, borderRadius: radius.lg, borderLeftWidth: 3, borderLeftColor: colors.accent, paddingLeft: space.md, paddingRight: 2, paddingVertical: 2 };
  },
  get suggestion() {
    return { flexDirection: "row" as const, alignItems: "center" as const, gap: space.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.surface3, borderRadius: radius.lg, paddingHorizontal: space.lg, paddingVertical: space.md };
  },
  get composerArea() {
    return { paddingHorizontal: space.md, paddingTop: space.sm, gap: space.xs, backgroundColor: colors.bg };
  },
  get composer() {
    return { flexDirection: "row" as const, alignItems: "flex-end" as const, gap: space.sm, backgroundColor: colors.surface, borderRadius: 24, paddingLeft: space.lg, paddingRight: 6, paddingVertical: 6 };
  },
  get input() {
    return { flex: 1, color: colors.text, fontSize: 16, maxHeight: 120, paddingTop: 8, paddingBottom: 8, ...typeface() };
  },
  get send() {
    return { width: 36, height: 36, borderRadius: 18, alignItems: "center" as const, justifyContent: "center" as const };
  },
  get notice() {
    return { flexDirection: "row" as const, alignItems: "center" as const, gap: space.md, backgroundColor: colors.surface, borderRadius: radius.lg, padding: space.md };
  },
};
