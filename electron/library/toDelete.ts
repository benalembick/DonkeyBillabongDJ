/**
 * Moves an unwanted duplicate's audio file into a "ToDelete" folder. Nothing is deleted: the person
 * empties that folder themselves once they're happy.
 */
import { constants, promises as fs } from "node:fs";
import path from "node:path";

export interface MoveResult { ok: boolean; path?: string; error?: string }

/** Refuses unless the copy being kept exists and is a different file, so the only copy can't be moved away. */
export async function moveToDelete(file: string, keep: string, folder: string): Promise<MoveResult> {
  try {
    const [from, kept] = await Promise.all([fs.stat(file, { bigint: true }), fs.stat(keep, { bigint: true }).catch(() => null)]);
    if (!kept?.isFile()) return { ok: false, error: `The copy you're keeping can't be found: ${keep}` };
    if (!from.isFile()) return { ok: false, error: `Not a file: ${file}` };
    if (from.dev === kept.dev && from.ino === kept.ino) return { ok: false, error: "Both entries point to the same file, so it wasn't moved. Use Remove instead." };
    await fs.mkdir(folder, { recursive: true });
    const { name, ext } = path.parse(file);
    for (let n = 1; n < 1000; n++) {
      const target = path.join(folder, n === 1 ? `${name}${ext}` : `${name} (${n})${ext}`);
      if (await fs.stat(target).then(() => true, () => false)) continue;
      try {
        await fs.rename(file, target);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
        // Another drive: copy, then remove the original only once the copy is complete.
        await fs.copyFile(file, target, constants.COPYFILE_EXCL);
        await fs.unlink(file).catch(async (err) => { await fs.unlink(target).catch(() => undefined); throw err; });
      }
      return { ok: true, path: target };
    }
    return { ok: false, error: `Too many files called ${name}${ext} in ${folder}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
