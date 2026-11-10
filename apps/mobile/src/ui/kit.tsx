import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useContentColumn, useWide } from "../core/device";
import type { SetType } from "@ascend/domain";
import { t } from "../i18n";
import { colors, currentScheme, font, MIN_TOUCH, radius, space, thumbRadius, typeface } from "./theme";

// Styles depend on the live palette, so they are rebuilt when the scheme changes.
let cache: { scheme: string; s: ReturnType<typeof build> } | undefined;
function build() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.bg },
    header: { flexDirection: "row", alignItems: "center", gap: space.md },
    card: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.cardBorder, borderRadius: radius.lg, padding: space.lg, gap: space.sm },
    button: { borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
    chip: { paddingHorizontal: space.md, paddingVertical: 7, borderRadius: radius.pill, backgroundColor: colors.surface },
    input: { backgroundColor: colors.surface, color: colors.text, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, paddingHorizontal: space.md, minHeight: MIN_TOUCH, fontSize: 16, ...typeface("400") },
    cell: { backgroundColor: colors.surface, color: colors.text, borderWidth: 1, borderColor: "transparent", borderRadius: 10, minHeight: 40, minWidth: 52, paddingHorizontal: 8, fontSize: 16, ...typeface("600") },
    backdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: "flex-end" },
    sheet: { backgroundColor: colors.card, borderTopLeftRadius: radius.lg + 4, borderTopRightRadius: radius.lg + 4, padding: space.lg },
    grab: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: colors.surface3, marginBottom: space.md },
    // Desktop layout (D77): sheets become dialogs centred in the window.
    backdropWide: { justifyContent: "center", alignItems: "center", padding: space.xl },
    sheetWide: { width: "100%", maxWidth: 520, borderRadius: radius.lg + 4 },
  });
}
export function getStyles() {
  if (!cache || cache.scheme !== currentScheme) cache = { scheme: currentScheme, s: build() };
  return cache.s;
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

type Variant = keyof typeof font;
export function T({ v = "body", color, style, children, ...rest }: { v?: Variant; color?: string; style?: StyleProp<TextStyle>; children?: React.ReactNode } & Omit<React.ComponentProps<typeof Text>, "style">) {
  // The weight asked for (by the variant or the caller's style) picks the Manrope file.
  const weight = StyleSheet.flatten([font[v], style])?.fontWeight;
  return (
    <Text {...rest} style={[font[v], { color: color ?? colors.text }, style, typeface(weight)]}>
      {children}
    </Text>
  );
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

/** Space kept between a focused field and the top of the keyboard. */
const KEYBOARD_GAP = 12;
/** Inputs inside a KeyboardScrollView report focus here, so the list can bring them above the keyboard. */
const KeyboardScrollCtx = React.createContext<((input: TextInput) => void) | null>(null);

/**
 * ScrollView that keeps the focused field visible: while the keyboard is open it adds the keyboard height below the
 * content and scrolls the field to just above the keyboard (on open, and whenever focus moves to another field).
 * The app draws edge to edge on Android, so the window is not resized for the keyboard and the list must do it.
 * `keyboardPadding={false}` when the container already moves above the keyboard (sheets): it only scrolls the field.
 */
export function KeyboardScrollView({ children, contentContainerStyle, onScroll, keyboardPadding = true, ...rest }: React.ComponentProps<typeof ScrollView> & { keyboardPadding?: boolean }) {
  const scroll = useRef<ScrollView>(null);
  const offset = useRef(0);
  const keyboardTop = useRef<number | null>(null);
  const focused = useRef<TextInput | null>(null);
  const [keyboard, setKeyboard] = useState(0);

  const reveal = useRef(() => {
    const input = focused.current;
    const top = keyboardTop.current;
    if (!input || top === null) return;
    input.measureInWindow((_x, y, _w, h) => {
      const overflow = y + h + KEYBOARD_GAP - top;
      if (overflow > 0) scroll.current?.scrollTo({ y: offset.current + overflow, animated: true });
    });
  }).current;

  useEffect(() => {
    // The padding has to be laid out before the list can scroll that far, hence the short delay.
    const show = Keyboard.addListener("keyboardDidShow", (e) => {
      keyboardTop.current = e.endCoordinates.screenY;
      setKeyboard(e.endCoordinates.height);
      setTimeout(reveal, 60);
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => {
      keyboardTop.current = null;
      setKeyboard(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, [reveal]);

  const onFieldFocus = useRef((input: TextInput) => {
    focused.current = input;
    if (keyboardTop.current !== null) setTimeout(reveal, 0);
  }).current;

  const basePadding = Number(StyleSheet.flatten(contentContainerStyle)?.paddingBottom ?? 0);
  return (
    <KeyboardScrollCtx.Provider value={onFieldFocus}>
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        {...rest}
        onScroll={(e) => {
          offset.current = e.nativeEvent.contentOffset.y;
          onScroll?.(e);
        }}
        contentContainerStyle={[contentContainerStyle, keyboard && keyboardPadding ? { paddingBottom: basePadding + keyboard } : null]}
      >
        {children}
      </ScrollView>
    </KeyboardScrollCtx.Provider>
  );
}

/**
 * `fullWidth` leaves the desktop column (D77) to the screen itself, e.g. a list that should scroll from anywhere in
 * the window and centres its own content.
 */
export function Screen({ children, scroll = true, padded = true, fullWidth, style, footer }: { children: React.ReactNode; scroll?: boolean; padded?: boolean; fullWidth?: boolean; style?: StyleProp<ViewStyle>; footer?: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const column = useContentColumn();
  const body = [padded ? { padding: space.lg, gap: space.md, paddingBottom: space.xxl } : undefined, fullWidth ? undefined : column];
  return (
    <View style={[getStyles().screen, { paddingTop: insets.top }, style]}>
      {scroll ? (
        <KeyboardScrollView contentContainerStyle={body} style={{ flex: 1 }}>
          {children}
        </KeyboardScrollView>
      ) : (
        <View style={[{ flex: 1 }, body]}>{children}</View>
      )}
      {footer ? <View style={fullWidth ? undefined : column}>{footer}</View> : null}
    </View>
  );
}

export function Header({ title, right, left, subtitle }: { title: string; right?: React.ReactNode; left?: React.ReactNode; subtitle?: string }) {
  return (
    <View style={getStyles().header}>
      {left}
      <View style={{ flex: 1 }}>
        <T v="title" numberOfLines={1}>{title}</T>
        {subtitle ? <T v="small" color={colors.muted}>{subtitle}</T> : null}
      </View>
      {right}
    </View>
  );
}

export function Card({ children, style, onPress, accessibilityLabel }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; accessibilityLabel?: string }) {
  const styles = getStyles();
  if (onPress) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} style={({ pressed }) => [styles.card, pressed && { backgroundColor: colors.surface2 }, style]}>
        {children}
      </Pressable>
    );
  }
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Row({ children, style, gap = space.sm }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) {
  return <View style={[{ flexDirection: "row", alignItems: "center", gap }, style]}>{children}</View>;
}

export function Section({ title, right, children }: { title: string; right?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <View style={{ gap: space.sm }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: space.sm }}>
        <T v="h2">{title}</T>
        {right}
      </View>
      {children}
    </View>
  );
}

export function Divider() {
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />;
}

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: React.ReactNode }) {
  return (
    <View style={{ alignItems: "center", gap: space.sm, padding: space.xl }}>
      <T v="h3" style={{ textAlign: "center" }}>{title}</T>
      {body ? <T v="small" color={colors.muted} style={{ textAlign: "center" }}>{body}</T> : null}
      {action}
    </View>
  );
}

/** Loading indicator: a spinning circle in the brand colour (screen readers hear "Loading…"). */
export function Spinner({ size = "large" }: { size?: "small" | "large" }) {
  return (
    <View style={{ padding: space.xl, alignItems: "center" }} accessibilityRole="progressbar" accessibilityLabel={t("Loading…")} testID="spinner">
      <ActivityIndicator color={colors.accent} size={size} />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

type ButtonKind = "primary" | "secondary" | "surface" | "surfaceDanger" | "ghost" | "danger";
export function Button({
  label,
  onPress,
  kind = "secondary",
  disabled,
  small,
  style,
  testID,
  accessibilityLabel,
  icon,
}: {
  label: string;
  onPress?: () => void;
  kind?: ButtonKind;
  disabled?: boolean;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  accessibilityLabel?: string;
  /** Drawn before the label; takes the label's colour from the caller. */
  icon?: React.ReactNode;
}) {
  const bg = kind === "primary" ? colors.accent : kind === "danger" ? colors.dangerSoft : kind === "ghost" ? "transparent" : kind === "surface" || kind === "surfaceDanger" ? colors.surface : colors.accentSoft;
  const fg = kind === "primary" ? colors.accentInk : kind === "danger" || kind === "surfaceDanger" ? colors.danger : kind === "surface" ? colors.text : colors.accent;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [getStyles().button, icon ? { flexDirection: "row", gap: space.sm } : null, { backgroundColor: bg, minHeight: small ? 36 : MIN_TOUCH, paddingHorizontal: small ? space.md : space.lg, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 }, style]}
    >
      {icon}
      <T v={small ? "small" : "h3"} color={fg} style={{ fontWeight: kind === "surface" || kind === "surfaceDanger" ? "500" : "700" }}>{label}</T>
    </Pressable>
  );
}

export function Chip({ label, selected, onPress, tone }: { label: string; selected?: boolean; onPress?: () => void; tone?: "accent" | "warn" | "danger" | "info" }) {
  const toneColor = tone === "warn" ? colors.warn : tone === "danger" ? colors.danger : tone === "info" ? colors.info : colors.accent;
  const toneBg = tone === "warn" ? colors.warnSoft : tone === "danger" ? colors.dangerSoft : tone === "info" ? colors.infoSoft : colors.accentSoft;
  const solid = selected && !tone;
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : "text"}
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      disabled={!onPress}
      style={[getStyles().chip, solid ? { backgroundColor: colors.accent } : tone ? { backgroundColor: toneBg } : null]}
    >
      <T v="small" color={solid ? colors.accentInk : tone ? toneColor : colors.muted} style={{ fontWeight: "600" }}>
        {label}
      </T>
    </Pressable>
  );
}

/** Segmented control, used for in-screen tabs and options. */
export function Segmented<V extends string>({ options, value, onChange }: { options: Array<{ value: V; label: string }>; value: V; onChange: (v: V) => void }) {
  return (
    <View style={{ flexDirection: "row", backgroundColor: colors.surface, borderRadius: radius.md, padding: 3 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => onChange(o.value)} style={{ flex: 1, paddingVertical: 8, borderRadius: radius.sm + 2, alignItems: "center", backgroundColor: on ? colors.accent : "transparent" }}>
            <T v="small" color={on ? colors.accentInk : colors.muted} style={{ fontWeight: "700" }}>{o.label}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

export function TextField({ label, error, style, onFocus, onBlur, ...rest }: TextInputProps & { label?: string; error?: string }) {
  const input = useRef<TextInput>(null);
  const reportFocus = React.useContext(KeyboardScrollCtx);
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      {label ? <T v="tiny" color={colors.muted}>{label.toUpperCase()}</T> : null}
      <TextInput
        ref={input}
        placeholderTextColor={colors.faint}
        accessibilityLabel={label}
        {...rest}
        onFocus={(e) => {
          setFocused(true);
          if (input.current) reportFocus?.(input.current);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        style={[getStyles().input, focused ? { borderColor: colors.accent } : null, error ? { borderColor: colors.danger } : null, style]}
      />
      {error ? <T v="small" color={colors.danger}>{error}</T> : null}
    </View>
  );
}

/** Numeric/text cell that keeps its own draft and commits on blur, so typing never fights async state. */
let activeCell: (() => void) | null = null;

/**
 * Commits the cell being edited, if any. Lists keep taps while the keyboard is open (`keyboardShouldPersistTaps`),
 * so tapping a button does not blur the field: call this before acting on the values (e.g. completing a set),
 * or the typed value arrives after the action and the action sees the placeholder instead.
 */
export function commitActiveCell(): void {
  activeCell?.();
}

export function CellInput({
  value,
  placeholder,
  placeholderColor,
  onCommit,
  align = "center",
  keyboardType = "decimal-pad",
  testID,
  editable = true,
  accessibilityLabel,
}: {
  value: string;
  placeholder?: string;
  /** Overrides the faint placeholder colour (e.g. a rep goal in the accent colour). */
  placeholderColor?: string;
  onCommit: (text: string) => void;
  align?: "center" | "left";
  keyboardType?: TextInputProps["keyboardType"];
  testID?: string;
  editable?: boolean;
  accessibilityLabel?: string;
}) {
  const [text, setText] = useState(value);
  const [editing, setEditing] = useState(false);
  const editingRef = useRef(false);
  const input = useRef<TextInput>(null);
  const reportFocus = React.useContext(KeyboardScrollCtx);
  useEffect(() => {
    if (!editingRef.current) setText(value);
  }, [value]);
  // Text already sent by a flush while the field kept focus, so the blur does not send it again.
  const sentRef = useRef<string | null>(null);
  const commit = () => {
    if (!editingRef.current) return;
    editingRef.current = false;
    setEditing(false);
    if (activeCell === flush) activeCell = null;
    if (text !== (sentRef.current ?? value)) onCommit(text);
    sentRef.current = null;
  };
  // Sends the typed text without leaving the field: blurring would close the keyboard and re-lay out the list on
  // every tap of a set's check, and the user usually goes on typing in the next set.
  const send = () => {
    if (!editingRef.current || text === (sentRef.current ?? value)) return;
    sentRef.current = text;
    onCommit(text);
  };
  const sendRef = useRef(send);
  sendRef.current = send;
  // Stable per cell, so `activeCell === flush` identifies this cell across renders.
  const flush = useRef(() => sendRef.current()).current;
  useEffect(() => () => {
    if (activeCell === flush) activeCell = null;
  }, [flush]);
  // On Android an EditText claims a drag that starts on it (it scrolls its own text out of view, so the value looks
  // erased, and the list does not scroll). Until the cell is focused, a transparent layer on top takes the touch: a
  // drag scrolls the list, a tap focuses the field. The field itself stays mounted, so focusing it does not make the
  // ScrollView jump (a field mounted already focused has no position yet, and the list scrolled to the top).
  return (
    <View>
      <TextInput
        ref={input}
        testID={testID}
        accessibilityLabel={accessibilityLabel}
        editable={editable}
        value={text}
        placeholder={placeholder}
        placeholderTextColor={placeholderColor ?? colors.faint}
        keyboardType={keyboardType}
        selectTextOnFocus
        onFocus={() => {
          editingRef.current = true;
          sentRef.current = null;
          setEditing(true);
          activeCell = flush;
          if (input.current) reportFocus?.(input.current);
        }}
        onChangeText={setText}
        onBlur={commit}
        onSubmitEditing={commit}
        style={[getStyles().cell, { textAlign: align }, editing ? { borderColor: colors.accent, borderWidth: 1.5 } : null]}
      />
      {editing || !editable ? null : <Pressable accessible={false} onPress={() => input.current?.focus()} style={StyleSheet.absoluteFill} />}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Overlays
// ---------------------------------------------------------------------------

/**
 * Android draws edge to edge, so a modal is not resized for the keyboard: how far a sheet has to rise (the part of
 * the modal under the keyboard) and the height left above the keyboard. Measured, so a window that does resize gets 0.
 */
function useAndroidKeyboardLift(active: boolean) {
  const insets = useSafeAreaInsets();
  const backdrop = useRef<View>(null);
  const [state, setState] = useState({ lift: 0, room: 0 });
  useEffect(() => {
    if (Platform.OS !== "android" || !active) return;
    const show = Keyboard.addListener("keyboardDidShow", (e) => {
      backdrop.current?.measureInWindow((_x, y, _w, h) => {
        const lift = Math.max(0, Math.round(y + h - e.endCoordinates.screenY));
        setState({ lift, room: Math.max(0, h - lift - insets.top - space.sm) });
      });
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => setState({ lift: 0, room: 0 }));
    return () => {
      show.remove();
      hide.remove();
      setState({ lift: 0, room: 0 });
    };
  }, [active, insets.top]);
  return { backdrop, ...state };
}

/**
 * Bottom sheet (a centred dialog on desktop). `scroll={false}` hands scrolling to the content, e.g. a virtualized list
 * under a fixed search field: a list inside the sheet's own scroll view cannot virtualize and mounts every row.
 */
export function Sheet({ visible, onClose, title, children, footer, tall, scroll = true }: { visible: boolean; onClose: () => void; title?: string; children: React.ReactNode; footer?: React.ReactNode; tall?: boolean; scroll?: boolean }) {
  const insets = useSafeAreaInsets();
  const wide = useWide();
  const styles = getStyles();
  const lift = useAndroidKeyboardLift(visible);
  // Android: the sheet rises above the keyboard and shrinks to the room left, and its list scrolls the field into view.
  const raised = lift.lift > 0 ? { marginBottom: lift.lift, maxHeight: lift.room, ...(tall ? { height: lift.room } : null) } : null;
  return (
    <Modal visible={visible} transparent animationType={wide ? "fade" : "slide"} onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={[styles.backdrop, wide && styles.backdropWide]}>
        <View ref={lift.backdrop} collapsable={false} pointerEvents="none" style={StyleSheet.absoluteFill} />
        <Pressable style={wide ? StyleSheet.absoluteFill : { flex: 1 }} onPress={onClose} accessibilityLabel={t("Close")} />
        <View style={[styles.sheet, wide && styles.sheetWide, tall && { height: "85%" }, { paddingBottom: Math.max(insets.bottom, space.lg) }, raised]}>
          {wide ? null : <View style={styles.grab} />}
          {title ? <T v="h2" style={{ marginBottom: space.md }}>{title}</T> : null}
          {scroll ? (
            <KeyboardScrollView keyboardPadding={false} style={tall ? { flex: 1 } : { maxHeight: 520, flexShrink: 1 }} contentContainerStyle={{ gap: space.md }}>
              {children}
            </KeyboardScrollView>
          ) : (
            <View style={[{ gap: space.md }, tall ? { flex: 1 } : { maxHeight: 520, flexShrink: 1 }]}>{children}</View>
          )}
          {footer ? <View style={{ marginTop: space.md }}>{footer}</View> : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export interface ConfirmOptions {
  title: string;
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export function ConfirmSheet({ options, onResult }: { options?: ConfirmOptions; onResult: (ok: boolean) => void }) {
  return (
    <Sheet visible={!!options} onClose={() => onResult(false)} title={options?.title}>
      {options?.body ? <T color={colors.muted}>{options.body}</T> : null}
      <Row>
        <Button label={options?.cancelLabel ?? t("Cancel")} onPress={() => onResult(false)} style={{ flex: 1 }} />
        <Button label={options?.confirmLabel ?? t("OK")} kind={options?.danger ? "danger" : "primary"} onPress={() => onResult(true)} style={{ flex: 1 }} />
      </Row>
    </Sheet>
  );
}

/** Promise-based confirm: `const ok = await confirm({...})`. Render `dialog` once in the screen. */
export function useConfirm() {
  const [opts, setOpts] = useState<ConfirmOptions | undefined>();
  const resolver = useRef<(ok: boolean) => void>(undefined);
  const confirm = (o: ConfirmOptions) =>
    new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setOpts(o);
    });
  const dialog = (
    <ConfirmSheet
      options={opts}
      onResult={(ok) => {
        setOpts(undefined);
        resolver.current?.(ok);
      }}
    />
  );
  return { confirm, dialog };
}

// ---------------------------------------------------------------------------
// Screen chrome and grouped lists (layout follows docs/UI-REFERENCE.md)
// ---------------------------------------------------------------------------

/** Large left-aligned screen title with optional action icons on the right. */
export function TitleBar({ title, right }: { title: string; right?: React.ReactNode }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 48 }}>
      <T v="title" numberOfLines={1} style={{ flex: 1 }}>{title}</T>
      {right ? <Row gap={space.lg}>{right}</Row> : null}
    </View>
  );
}

/** Round icon-only button for headers and overflow menus. */
export function IconButton({ icon, onPress, label, size = 24, testID }: { icon: React.ReactNode; onPress?: () => void; label: string; size?: number; testID?: string }) {
  return (
    <Pressable testID={testID} onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={10} style={({ pressed }) => ({ minWidth: size + 12, minHeight: size + 12, alignItems: "center", justifyContent: "center", borderRadius: radius.pill, opacity: pressed ? 0.6 : 1 })}>
      {icon}
    </Pressable>
  );
}

/** Stack-screen header: back arrow on the left, centered title, optional right slot. Full-bleed. */
export function NavHeader({ title, onBack, right, backIcon }: { title: string; onBack: () => void; right?: React.ReactNode; backIcon: React.ReactNode }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingHorizontal: space.sm, backgroundColor: colors.header, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
      <View style={{ width: 56, alignItems: "flex-start" }}>
        <IconButton icon={backIcon} onPress={onBack} label={t("Back")} />
      </View>
      <T v="h3" numberOfLines={1} style={{ flex: 1, textAlign: "center", fontSize: 18, fontWeight: "500" }}>{title}</T>
      <View style={{ width: 56, alignItems: "flex-end" }}>{right}</View>
    </View>
  );
}

/** Full-width surface button with a leading icon and left-aligned label. */
export function SurfaceButton({ label, icon, onPress, style, testID }: { label: string; icon?: React.ReactNode; onPress?: () => void; style?: StyleProp<ViewStyle>; testID?: string }) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", gap: space.md, backgroundColor: pressed ? colors.surface2 : colors.surface, borderRadius: radius.md, minHeight: 52, paddingHorizontal: space.lg }, style]}
    >
      {icon}
      <T v="h3" numberOfLines={1} style={{ flex: 1, fontWeight: "500" }}>{label}</T>
    </Pressable>
  );
}

/** Grey section label on the page background, used between grouped list blocks. */
export function ListHeader({ title }: { title: string }) {
  return (
    <View style={{ paddingHorizontal: space.lg, paddingTop: space.xl, paddingBottom: space.sm }}>
      <T color={colors.muted}>{title}</T>
    </View>
  );
}

/** Full-bleed list row on the surface colour: leading icon, label (+ hint), trailing control or chevron. */
export function ListRow({
  icon,
  label,
  hint,
  right,
  onPress,
  chevron,
  last,
  children,
}: {
  icon?: React.ReactNode;
  label: string;
  hint?: string;
  right?: React.ReactNode;
  onPress?: () => void;
  chevron?: React.ReactNode;
  last?: boolean;
  children?: React.ReactNode;
}) {
  const body = (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.lg, minHeight: 56 }}>
        {icon ? <View style={{ width: 24, alignItems: "center" }}>{icon}</View> : null}
        <View style={{ flex: 1, paddingVertical: space.sm }}>
          <T>{label}</T>
          {hint ? <T v="small" color={colors.muted}>{hint}</T> : null}
        </View>
        {right}
        {onPress ? chevron : null}
      </View>
      {children ? <View style={{ gap: space.md, paddingBottom: space.md, paddingLeft: icon ? 24 + space.lg : 0 }}>{children}</View> : null}
    </>
  );
  const style = { backgroundColor: colors.card, paddingHorizontal: space.lg, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth, borderColor: colors.border };
  if (onPress) {
    return (
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [style, pressed && { backgroundColor: colors.surface2 }]}>
        {body}
      </Pressable>
    );
  }
  return <View style={style}>{body}</View>;
}

/** Initials on a grey square; stands in for exercise thumbnails (we ship no exercise media). */
export function Initials({ text, size = 44 }: { text: string; size?: number }) {
  const letters = text
    .replace(/\(.*?\)/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return (
    <View style={{ width: size, height: size, borderRadius: thumbRadius(size), backgroundColor: colors.surface2, alignItems: "center", justifyContent: "center" }}>
      <T color={colors.muted} style={{ fontWeight: "600", fontSize: size * 0.36 }}>{letters}</T>
    </View>
  );
}

export interface SheetAction {
  label: string;
  icon?: React.ReactNode;
  onPress: () => void;
  danger?: boolean;
  testID?: string;
}

/** Bottom sheet with a centered title and one grouped block of icon rows (overflow menus). */
export function ActionSheet({ visible, onClose, title, actions }: { visible: boolean; onClose: () => void; title?: string; actions: SheetAction[] }) {
  const insets = useSafeAreaInsets();
  const wide = useWide();
  const styles = getStyles();
  return (
    <Modal visible={visible} transparent animationType={wide ? "fade" : "slide"} onRequestClose={onClose}>
      <View style={[styles.backdrop, wide && styles.backdropWide]}>
        <Pressable style={wide ? StyleSheet.absoluteFill : { flex: 1 }} onPress={onClose} accessibilityLabel={t("Close")} />
        <View style={[{ backgroundColor: colors.groupBg, borderTopLeftRadius: radius.lg + 8, borderTopRightRadius: radius.lg + 8, paddingTop: space.sm, paddingBottom: Math.max(insets.bottom, space.lg) }, wide && styles.sheetWide, wide && { paddingTop: space.lg }]}>
          {wide ? null : <View style={styles.grab} />}
          {title ? (
            <View style={{ paddingBottom: space.md, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border, marginBottom: space.lg }}>
              <T v="h3" numberOfLines={1} style={{ textAlign: "center", fontWeight: "500", paddingHorizontal: space.lg }}>{title}</T>
            </View>
          ) : null}
          <View style={{ marginHorizontal: space.lg, borderRadius: radius.lg, overflow: "hidden", backgroundColor: colors.card }}>
            {actions.map((a, i) => (
              <Pressable
                key={a.label}
                testID={a.testID}
                onPress={() => {
                  onClose();
                  a.onPress();
                }}
                accessibilityRole="button"
                accessibilityLabel={a.label}
                style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space.lg, minHeight: 60, paddingHorizontal: space.lg, backgroundColor: pressed ? colors.surface : colors.card, borderTopWidth: i === 0 ? 0 : StyleSheet.hairlineWidth, borderColor: colors.border })}
              >
                {a.icon}
                <T color={a.danger ? colors.danger : colors.text} style={{ fontSize: 17, flex: 1 }}>{a.label}</T>
              </Pressable>
            ))}
          </View>
        </View>
      </View>
    </Modal>
  );
}

/** Colour of a set label: warm-up yellow, drop set blue, failure red, back-off and cluster (the technique sets) the accent. */
export function setTypeColor(type: SetType): string {
  return type === "warmup" ? colors.warn : type === "dropset" ? colors.info : type === "failure" ? colors.danger : type === "backoff" || type === "cluster" ? colors.accent : colors.text;
}
