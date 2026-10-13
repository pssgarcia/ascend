import { useRouter } from "expo-router";
import React from "react";
import { useCloud } from "../core/CloudProvider";
import { fmtTime, t } from "../i18n";
import { Icon } from "./graphics";
import { ListHeader, ListRow } from "./kit";
import { colors } from "./theme";

/** Settings block for the cloud account: sign in with an e-mailed code, sync status, sign out. */
export function AccountSection() {
  const cloud = useCloud();
  const router = useRouter();
  const chevron = <Icon name="chevronRight" size={20} color={colors.faint} />;
  if (!cloud.configured) return null;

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
      {cloud.email ? (
        <>
          <ListRow icon={<Icon name="user" />} label={cloud.email} hint={status} right={cloud.status === "error" ? <Icon name="info" color={colors.danger} /> : <Icon name="check" color={colors.success} />} />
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
    </>
  );
}

