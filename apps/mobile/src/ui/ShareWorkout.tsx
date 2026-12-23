import type { CompletedWorkout } from "@ascend/domain";
import * as DocumentPicker from "expo-document-picker";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import Svg, { Defs, G, Image as SvgImage, LinearGradient, Rect, Stop } from "react-native-svg";
import { errorMessage, useApp, useData } from "../core/AppProvider";
import { makePicture, opensShareSheet, sharePicture, type SharePicture } from "../core/shareImage";
import { t } from "../i18n";
import { shareCardOf } from "../lib/pile";
import { Button, Sheet, T } from "./kit";
import { CARD_COLOR, CARD_HEIGHT, CARD_WIDTH, drawCard, type CardDrawing } from "./pileShapes";
import { Shapes } from "./PlatePile";
import { colors, space } from "./theme";

const PREVIEW_HEIGHT = 340;

function Picture({ drawing: { layers, fade }, photo, svg }: { drawing: CardDrawing; photo?: string; svg: React.RefObject<Svg | null> }) {
  return (
    <Svg ref={svg} width={(PREVIEW_HEIGHT * CARD_WIDTH) / CARD_HEIGHT} height={PREVIEW_HEIGHT} viewBox={`0 0 ${CARD_WIDTH} ${CARD_HEIGHT}`}>
      <Rect width={CARD_WIDTH} height={CARD_HEIGHT} fill={CARD_COLOR} />
      {photo ? <SvgImage href={{ uri: photo }} width={CARD_WIDTH} height={CARD_HEIGHT} preserveAspectRatio="xMidYMid slice" /> : null}
      {fade ? (
        <>
          <Defs>
            <LinearGradient id="photo-fade" gradientUnits="userSpaceOnUse" x1="0" y1={fade.from} x2="0" y2={fade.to}>
              <Stop offset="0" stopColor={CARD_COLOR} stopOpacity="0" />
              <Stop offset="1" stopColor={CARD_COLOR} stopOpacity="0.9" />
            </LinearGradient>
          </Defs>
          <Rect width={CARD_WIDTH} height={CARD_HEIGHT} fill="url(#photo-fade)" />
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

/** The workout as a picture for stories and chats (#71): made on the device, over the person's photo if they want. */
export function ShareWorkout({ workout, visible, onClose }: { workout: CompletedWorkout; visible: boolean; onClose: () => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} title={t("Share your workout")}>
      {visible ? <ShareForm workout={workout} /> : null}
    </Sheet>
  );
}

function ShareForm({ workout }: { workout: CompletedWorkout }) {
  const { profile, toast } = useApp();
  const { data: card } = useData(async (rt) => shareCardOf(await rt.app.history.list(), workout, profile), [workout.id]);
  const [photo, setPhoto] = useState<string>();
  const [picture, setPicture] = useState<SharePicture>();
  const svg = useRef<Svg>(null);
  const drawing = useMemo(() => (card ? drawCard(card, !!photo) : undefined), [card, photo]);

  useEffect(() => {
    if (!drawing) return;
    let on = true;
    setPicture(undefined);
    makePicture({ drawing, photo, svg }).then(
      (made) => on && setPicture(made),
      () => {
        if (!on) return;
        toast(photo ? t("This photo could not be used. Try another one.") : t("The picture could not be created."), "error");
        setPhoto(undefined);
      },
    );
    return () => {
      on = false;
    };
  }, [drawing, photo, toast]);

  const pickPhoto = async () => {
    const res = await DocumentPicker.getDocumentAsync({ type: "image/*", copyToCacheDirectory: true });
    if (!res.canceled && res.assets[0]) setPhoto(res.assets[0].uri);
  };
  const share = async () => {
    try {
      await sharePicture(picture!);
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  return (
    <View style={{ gap: space.md }}>
      <View style={{ alignSelf: "center", height: PREVIEW_HEIGHT, borderRadius: 14, overflow: "hidden" }} accessible accessibilityRole="image" accessibilityLabel={card ? `${card.headline.value} ${card.headline.unit}. ${card.headline.text}` : undefined}>
        {drawing ? <Picture drawing={drawing} photo={photo} svg={svg} /> : null}
      </View>
      {photo ? <Button label={t("Remove the photo")} onPress={() => setPhoto(undefined)} /> : <Button label={t("Use a photo of mine")} onPress={() => void pickPhoto()} />}
      <Button label={opensShareSheet() ? t("Share") : t("Download the picture")} kind="primary" disabled={!picture} onPress={() => void share()} testID="share-picture" />
      <T v="small" color={colors.muted} style={{ textAlign: "center" }}>{t("The picture is made on your device. Your photo is not sent to Ascend.")}</T>
    </View>
  );
}
