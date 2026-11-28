import { Directory, File, Paths } from "expo-file-system";
import { ASCEND_PUBLIC_BASE_URL } from "../core/publicBaseUrl";
import type { ExerciseMediaStore } from "./exerciseMedia";

/**
 * Phone: each image is downloaded from our own web origin on first use and kept in the document directory,
 * which the system never clears (the cache directory can be emptied when storage runs low).
 */
export function createExerciseMediaStore(): ExerciseMediaStore {
  const folder = () => new Directory(Paths.document, "exercise-media");
  return {
    peek(file) {
      try {
        const local = new File(folder(), file);
        return local.exists ? local.uri : undefined;
      } catch {
        return undefined;
      }
    },
    async fetch(file) {
      try {
        const dir = folder();
        if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
        const target = new File(dir, file);
        if (target.exists) return target.uri;
        // Android streams into the destination, so a failed download would leave half a file under the real name.
        const partial = new File(dir, `${file}.part`);
        await File.downloadFileAsync(`${ASCEND_PUBLIC_BASE_URL}/exercise-media/${file}`, partial, { idempotent: true });
        partial.rename(file);
        return new File(dir, file).uri;
      } catch {
        return undefined;
      }
    },
  };
}
