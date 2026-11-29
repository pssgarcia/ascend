import type { SkippedDoc } from "@ascend/storage";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import { errorMessage, useApp } from "../core/AppProvider";
import { useCloud } from "../core/CloudProvider";
import { fmtTime, t, tn } from "../i18n";
import { Icon } from "./graphics";
import { Button, ListHeader, ListRow, Row, Sheet, T, useConfirm } from "./kit";
import { colors } from "./theme";

/** Settings block for the cloud account: sync status, name, sign out, delete the account. */
export function AccountSection() {
  const cloud = useCloud();
  const { profile, toast } = useApp();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [signingOut, setSigningOut] = useState(false);
  // The last sync before the sign-out failed: signing out now would lose the changes not in the account yet.
  const [unsynced, setUnsynced] = useState(false);
  const closeSignOut = () => {
    setSigningOut(false);
    setUnsynced(false);
  };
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
          <ListRow icon={<Icon name="x" />} label={t("Sign out")} onPress={() => setSigningOut(true)} chevron={chevron} last />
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
          <ListRow icon={<Icon name="x" color={colors.danger} />} label={t("Sign out")} onPress={() => setSigningOut(true)} chevron={chevron} />
          <ListRow icon={<Icon name="trash" color={colors.danger} />} label={t("Delete account")} onPress={() => router.push("/delete-account")} chevron={chevron} last />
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
      <SignOutSheet
        visible={signingOut}
        foreign={cloud.status === "foreign"}
        unsynced={unsynced}
        onClose={closeSignOut}
        onConfirm={() =>
          void cloud.signOut({ discardUnsynced: unsynced }).then(
            (result) => (result === "not_backed_up" ? setUnsynced(true) : closeSignOut()),
            (e: unknown) => toast(t("Could not sign out: {error}", { error: errorMessage(e) }), "error"),
          )
        }
      />
    </>
  );
}

/**
 * Signing out removes the account's data from this device after backing it up (D127). When that backup fails, the sheet
 * says so and signing out has to be confirmed again. Another account's data is not this account's and stays.
 */
function SignOutSheet({ visible, foreign, unsynced, onClose, onConfirm }: { visible: boolean; foreign: boolean; unsynced: boolean; onClose: () => void; onConfirm: () => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} title={t("Sign out")}>
      {foreign ? (
        <T color={colors.muted}>{t("The data on this device belongs to another account and stays here.")}</T>
      ) : unsynced ? (
        <T testID="signout-unsynced" color={colors.warn}>
          {t("Your latest changes could not be backed up to your account (no connection?). Signing out now deletes them for good.")}
        </T>
      ) : (
        <T color={colors.muted}>{t("Your latest changes are backed up to your account, then your workouts, diet and profile are removed from this device. Sign in again to get them back.")}</T>
      )}
      <Row>
        <Button label={t("Cancel")} onPress={onClose} style={{ flex: 1 }} />
        <Button testID="signout-confirm" label={unsynced ? t("Sign out anyway") : t("Sign out")} kind={unsynced ? "danger" : "primary"} onPress={onConfirm} style={{ flex: 1 }} />
      </Row>
    </Sheet>
  );
}

/** Plain-text report of the documents a sync left out: kinds and ids only, never the content. */
function skippedReport(skipped: readonly SkippedDoc[]): string {
  const lines = skipped.slice(0, 20).map((s) => `${s.key} (${s.direction === "pull" ? "cloud" : "phone"}, ${s.reason}${s.message ? `: ${s.message}` : ""})`);
  return `Sync skipped ${skipped.length} item(s):\n${lines.join("\n")}`;
}
