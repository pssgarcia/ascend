import type { SkippedDoc } from "@ascend/storage";
import { useRouter } from "expo-router";
import React from "react";
import { useApp } from "../core/AppProvider";
import { useCloud } from "../core/CloudProvider";
import { fmtTime, t, tn } from "../i18n";
import { Icon } from "./graphics";
import { ListHeader, ListRow, useConfirm } from "./kit";
import { colors } from "./theme";

/** Settings block for the cloud account: sign in with an e-mailed code, sync status, sign out. */
export function AccountSection() {
  const cloud = useCloud();
  const { profile } = useApp();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const chevron = <Icon name="chevronRight" size={20} color={colors.faint} />;
  if (!cloud.configured) return null;
  const skipped = cloud.lastReport?.skipped ?? [];

  const status =
    cloud.status === "syncing"
      ? t("Syncing…")
      : cloud.status === "error"
        ? t("Sync failed: {error}", { error: cloud.lastError ?? "" })
        : cloud.lastSyncAt
          ? t("Backed up at {time}", { time: fmtTime(cloud.lastSyncAt) })
          : t("Not synced yet");

  return (
    <>
      <ListHeader title={t("Account")} />
      {cloud.email && cloud.status === "foreign" ? (
        <>
          <ListRow icon={<Icon name="info" color={colors.warn} />} label={t("This phone has another account's data")} hint={t("To keep both accounts private, nothing syncs until you choose. Erasing removes this phone's workouts and routines and downloads the ones from {email}.", { email: cloud.email })} />
          <ListRow
            icon={<Icon name="trash" color={colors.danger} />}
            label={t("Erase this phone's data and use this account")}
            onPress={async () => {
              if (await confirm({ title: t("Erase this phone's data?"), body: t("Workouts, routines and settings saved only on this phone will be deleted."), confirmLabel: t("Erase"), danger: true })) await cloud.adoptDevice();
            }}
            chevron={chevron}
          />
          <ListRow icon={<Icon name="x" />} label={t("Sign out")} onPress={() => void cloud.signOut()} chevron={chevron} last />
        </>
      ) : cloud.email ? (
        <>
          <ListRow icon={<Icon name="edit" />} label={profile.displayName ? t("Name: {name}", { name: profile.displayName }) : t("Add your name")} onPress={() => router.push("/your-name")} chevron={chevron} />
          <ListRow icon={<Icon name="user" />} label={cloud.email} hint={status} right={cloud.status === "error" ? <Icon name="info" color={colors.danger} /> : <Icon name="check" color={colors.success} />} />
          {skipped.length > 0 ? (
            <ListRow
              icon={<Icon name="info" color={colors.warn} />}
              label={tn(skipped.length, "{n} item could not be synced", "{n} items could not be synced")}
              hint={t("Everything else is backed up. Tap to send a report so it can be fixed.")}
              onPress={() => router.push({ pathname: "/feedback", params: { kind: "problem", message: skippedReport(skipped) } })}
              chevron={chevron}
            />
          ) : null}
          <ListRow icon={<Icon name="history" />} label={t("Sync now")} onPress={() => void cloud.syncNow()} chevron={chevron} />
          <ListRow icon={<Icon name="x" color={colors.danger} />} label={t("Sign out")} onPress={() => void cloud.signOut()} chevron={chevron} last />
        </>
      ) : (
        <ListRow
          icon={<Icon name="user" />}
          label={t("Sign in or create an account")}
          hint={t("Your workouts are saved to your account and come back if you reinstall the app or change phones.")}
          onPress={() => router.push("/login")}
          chevron={chevron}
          last
        />
      )}
      {dialog}
    </>
  );
}


/** Plain-text report of the documents a sync left out: kinds and ids only, never the content. */
function skippedReport(skipped: readonly SkippedDoc[]): string {
  const lines = skipped.slice(0, 20).map((s) => `${s.key} (${s.direction === "pull" ? "cloud" : "phone"}, ${s.reason}${s.message ? `: ${s.message}` : ""})`);
  return `Sync skipped ${skipped.length} item(s):\n${lines.join("\n")}`;
}
