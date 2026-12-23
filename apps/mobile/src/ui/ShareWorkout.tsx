import { routineEvolution, type CompletedWorkout } from "@ascend/domain";
import * as Crypto from "expo-crypto";
import * as DocumentPicker from "expo-document-picker";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, useWindowDimensions, View, type ViewStyle } from "react-native";
import Svg, { Defs, G, Image as SvgImage, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { errorMessage, useApp, useData } from "../core/AppProvider";
import { useCloud } from "../core/CloudProvider";
import { useEntitlement } from "../core/EntitlementProvider";
import { copyText, makePicture, openShareApp, opensShareSheet, savePicture, shareApps, sharePicture, sharesText, type ShareApp, type SharePicture } from "../core/shareImage";
import { publishWorkout, sharedWorkoutUrl } from "../core/sharedWorkout";
import { t } from "../i18n";
import { shareDeckOf, type ShareCard } from "../lib/shareCards";
import { AppIcon } from "./appIcons";
import { Icon } from "./graphics";
import { Row, Sheet, T } from "./kit";
import { Shapes } from "./PlatePile";
import { CARD_HEIGHT, CARD_WIDTH, drawCard, PHOTO_COLOR, type Backdrop, type CardDrawing } from "./shareShapes";
import { colors, space } from "./theme";

/** The person may still be swiping: wait before drawing the full-size picture. */
const SETTLE_MS = 150;

// React Native Web's ScrollView has no snapToInterval; the browser does it.
const web = (style: object) => (Platform.OS === "web" ? (style as ViewStyle) : undefined);

const CHECKS = Array.from({ length: 16 * 9 }, (_, i) => i)
  .filter((i) => (Math.floor(i / 9) + (i % 9)) % 2 === 0)
  .map((i) => `M${(i % 9) * 120} ${Math.floor(i / 9) * 120}h120v120h-120Z`)
  .join("");

function Picture({ id, height, drawing: { layers, background, fade }, photo, svg }: { id: number; height: number; drawing: CardDrawing; photo?: string; svg?: React.RefObject<Svg | null> }) {
  return (
    <Svg ref={svg} width={(height * CARD_WIDTH) / CARD_HEIGHT} height={height} viewBox={`0 0 ${CARD_WIDTH} ${CARD_HEIGHT}`}>
      {background ? <Rect width={CARD_WIDTH} height={CARD_HEIGHT} fill={background} /> : null}
      {photo ? <SvgImage href={{ uri: photo }} width={CARD_WIDTH} height={CARD_HEIGHT} preserveAspectRatio="xMidYMid slice" /> : null}
      {fade ? (
        <>
          <Defs>
            <LinearGradient id={`photo-fade-${id}`} gradientUnits="userSpaceOnUse" x1="0" y1={fade.from} x2="0" y2={fade.to}>
              <Stop offset="0" stopColor={PHOTO_COLOR} stopOpacity="0" />
              <Stop offset="1" stopColor={PHOTO_COLOR} stopOpacity="0.9" />
            </LinearGradient>
          </Defs>
          <Rect width={CARD_WIDTH} height={CARD_HEIGHT} fill={`url(#photo-fade-${id})`} />
        </>
      ) : null}
      {layers.map((l, i) => (
        <G key={i} transform={`translate(${l.x} ${l.y}) scale(${l.scale})`}>
          <Shapes shapes={l.shapes} />
        </G>
      ))}
    </Svg>
  );
}

const cardName = (card: ShareCard): string =>
  ({
    pile: t("Pile of plates"),
    exercises: t("Exercises and muscles"),
    numbers: t("Numbers of the workout"),
    record: t("Weight record"),
    progress: t("Before and today"),
    total: t("Total weight"),
    growth: t("Growth in the routine"),
    simple: t("Only the numbers"),
  })[card.kind];

/** The workout as a picture for stories and chats (docs/specs/pro.md 2.5): made on the device. */
export function ShareWorkout({ workout, visible, onClose }: { workout: CompletedWorkout; visible: boolean; onClose: () => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} title={t("Share your workout")} tall>
      {visible ? <ShareForm workout={workout} /> : null}
    </Sheet>
  );
}

function ShareForm({ workout }: { workout: CompletedWorkout }) {
  const { profile, toast } = useApp();
  const { email, syncNow } = useCloud();
  const [token] = useState(() => Crypto.randomUUID());
  const { entitlement } = useEntitlement();
  const pro = !!entitlement?.proAvailable && entitlement.features.fullPostWorkoutSummary;
  const { data: deck } = useData(async (rt) => {
    const all = await rt.app.history.list();
    return shareDeckOf(all, workout, profile, pro ? routineEvolution(all, workout) : undefined);
  }, [workout.id, pro]);
  // The choices below the pictures must fit on a small phone too.
  const height = Math.round(Math.max(220, Math.min(340, useWindowDimensions().height * 0.32)));
  const pictureWidth = (height * CARD_WIDTH) / CARD_HEIGHT;
  const step = pictureWidth + space.md;
  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(0);
  const [backdrop, setBackdrop] = useState<Backdrop>("dark");
  const [photo, setPhoto] = useState<string>();
  const [picture, setPicture] = useState<SharePicture>();
  const list = useRef<ScrollView>(null);
  const svg = useRef<Svg>(null);

  const drawings = useMemo(() => {
    const words = { numbers: t("Workout done."), record: { title: t("My record"), plate: t("My heaviest ever") }, progress: t("Before and today"), total: t("Today I lifted") };
    return deck?.cards.map((card) => drawCard(deck, card, backdrop, words));
  }, [deck, backdrop]);
  const chosen = drawings?.[index];
  const background = backdrop === "photo" ? photo : undefined;

  useEffect(() => {
    if (!chosen) return;
    let on = true;
    setPicture(undefined);
    const timer = setTimeout(() => {
      makePicture({ drawing: chosen, photo: background, svg }).then(
        (made) => on && setPicture(made),
        () => {
          if (!on) return;
          toast(background ? t("This photo could not be used. Try another one.") : t("The picture could not be created."), "error");
          if (!background) return;
          setPhoto(undefined);
          setBackdrop("dark");
        },
      );
    }, SETTLE_MS);
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, [chosen, background, toast]);

  const pickPhoto = async () => {
    const res = await DocumentPicker.getDocumentAsync({ type: "image/*", copyToCacheDirectory: true });
    if (res.canceled || !res.assets[0]) return;
    setPhoto(res.assets[0].uri);
    setBackdrop("photo");
  };
  const run = async (action: () => Promise<void>, done?: string) => {
    try {
      await action();
      if (done) toast(done);
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };
  // Everything here must start right from the tap, so the link goes out while its page is being created.
  const publish = (): { link: string; ready: Promise<unknown> } | undefined => {
    if (!email || (typeof navigator !== "undefined" && navigator.onLine === false)) return undefined;
    const ready = publishWorkout(token, workout.id, deck!.facts).then(
      () => void syncNow(),
      () => toast(t("The link could not be created. Share it again."), "error"),
    );
    return { link: sharedWorkoutUrl(token), ready };
  };
  const message = (link = "https://ascendlift.app") => `${t("See my workout on Ascend!")}\n${link}`;
  const openApp = (app: ShareApp) => {
    const page = app === "Instagram" ? undefined : publish();
    void run(async () => {
      const { copied } = await openShareApp(app, picture!, message(page?.link), page?.ready);
      if (copied) toast(t("Picture copied. Paste it in {app}.", { app }));
    });
  };
  const more = () => {
    const page = sharesText ? publish() : undefined;
    void run(() => sharePicture(picture!, page && message(page.link)));
  };
  const copy = () => void run(() => copyText!(`${deck!.text}\n${publish()?.link ?? "ascendlift.app"}`), t("Text copied."));

  return (
    <View style={{ gap: space.md }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <ScrollView
        ref={list}
        horizontal
        testID="share-pictures"
        showsHorizontalScrollIndicator={false}
        snapToInterval={step}
        decelerationRate="fast"
        scrollEventThrottle={16}
        onScroll={(e) => setIndex(Math.max(0, Math.min((drawings?.length ?? 1) - 1, Math.round(e.nativeEvent.contentOffset.x / step))))}
        style={[{ height, flexGrow: 0 }, web({ scrollSnapType: "x mandatory" })]}
        contentContainerStyle={{ gap: space.md, paddingHorizontal: Math.max(0, (width - pictureWidth) / 2) }}
      >
        {drawings?.map((drawing, i) => (
          <Pressable
            key={i}
            accessibilityRole="button"
            accessibilityLabel={cardName(deck!.cards[i]!)}
            accessibilityState={{ selected: i === index }}
            onPress={() => list.current?.scrollTo({ x: i * step, animated: true })}
            style={[{ width: pictureWidth, height, borderRadius: 14, borderWidth: 1, borderColor: colors.border, overflow: "hidden", opacity: i === index ? 1 : 0.5 }, web({ scrollSnapAlign: "center" })]}
          >
            {drawing.background ? null : (
              <Svg style={{ position: "absolute" }} width={pictureWidth} height={height} viewBox={`0 0 ${CARD_WIDTH} ${CARD_HEIGHT}`}>
                <Rect width={CARD_WIDTH} height={CARD_HEIGHT} fill="#3A474D" />
                <Path d={CHECKS} fill="#2C383E" />
              </Svg>
            )}
            <Picture id={i} height={height} drawing={drawing} photo={background} svg={i === index ? svg : undefined} />
          </Pressable>
        ))}
      </ScrollView>
      <Row gap={7} style={{ justifyContent: "center" }}>
        {drawings?.map((_, i) => <View key={i} style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: i === index ? colors.accent : colors.surface3 }} />)}
      </Row>
      <Row gap={space.lg} style={{ justifyContent: "center", alignItems: "flex-start" }}>
        <Swatch label={t("Dark")} on={backdrop === "dark"} color="#0A1013" onPress={() => setBackdrop("dark")} />
        <Swatch label={t("Light")} on={backdrop === "light"} color="#F2F6F5" onPress={() => setBackdrop("light")} />
        <Swatch label={t("My photo")} on={backdrop === "photo"} icon="camera" onPress={() => void pickPhoto()} />
        <Swatch label={t("No background")} on={backdrop === "none"} icon="layers" onPress={() => setBackdrop("none")} />
      </Row>
      <Row gap={space.xl} style={{ justifyContent: "center", alignItems: "flex-start", opacity: picture ? 1 : 0.5 }}>
        {shareApps().map((app) => <AppIcon key={app} app={app} disabled={!picture} onPress={() => openApp(app)} />)}
      </Row>
      <Row gap={space.xl} style={{ justifyContent: "center", alignItems: "flex-start", opacity: picture ? 1 : 0.5 }}>
        {opensShareSheet() ? <Action icon="share" label={t("Other apps")} disabled={!picture} onPress={more} /> : null}
        <Action icon="download" label={t("Download")} disabled={!picture} onPress={() => void run(() => savePicture(picture!))} />
        {copyText ? <Action icon="copy" label={t("Copy text")} disabled={!deck} onPress={copy} /> : null}
      </Row>
      <T v="small" color={colors.muted} style={{ textAlign: "center" }}>
        {backdrop === "photo" ? t("The picture is made on your device. Your photo is not sent to Ascend.") : shareApps().includes("Instagram") ? t("Instagram: choose it in the window that opens. WhatsApp and X: paste the picture.") : t("The app opens with the picture copied: just paste it.")}
      </T>
    </View>
  );
}

function Swatch({ label, on, color, icon, onPress }: { label: string; on: boolean; color?: string; icon?: "camera" | "layers"; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: on }} onPress={onPress} style={{ alignItems: "center", gap: 6, width: 68 }}>
      <View style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 2, borderColor: on ? colors.accent : colors.surface3, backgroundColor: color ?? colors.surface2, alignItems: "center", justifyContent: "center" }}>
        {icon ? <Icon name={icon} size={20} color={colors.text} /> : null}
      </View>
      <T v="small" color={on ? colors.text : colors.muted} style={{ textAlign: "center" }}>{label}</T>
    </Pressable>
  );
}

function Action({ icon, label, disabled, onPress }: { icon: "share" | "download" | "copy"; label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={({ pressed }) => ({ alignItems: "center", gap: 6, width: 72, transform: [{ scale: pressed ? 0.92 : 1 }] })}>
      <View style={{ width: 60, height: 48, borderRadius: 14, backgroundColor: colors.surface3, alignItems: "center", justifyContent: "center" }}>
        <Icon name={icon} size={24} color={colors.text} />
      </View>
      <T v="small" style={{ textAlign: "center" }}>{label}</T>
    </Pressable>
  );
}
