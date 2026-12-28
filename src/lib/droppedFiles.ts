/**
 * The files of a drop that may hold FOLDERS (owner 2026-12-28, «اقدر ارفع
 * مجلد من ويندوز وهو يستخرج الصور؟», «اضفها»): a folder dragged from the
 * computer is walked, sub-folders included, and only the files `wanted`
 * accepts are taken from it (the photos); anything else inside it is left
 * out without a word. A file dropped on its own is passed on as it is, so
 * the caller still lists a refused one with its reason. The entries come
 * from `DataTransferItem.webkitGetAsEntry()` (Chrome, Edge, Firefox, Safari
 * on a computer), which must be called inside the drop event itself.
 */
export interface DroppedEntry {
  isFile: boolean
  isDirectory: boolean
  name: string
}

interface DroppedFileEntry<F> extends DroppedEntry {
  file(done: (file: F) => void, fail: (error: unknown) => void): void
}

interface DroppedDirectoryEntry extends DroppedEntry {
  createReader(): {
    readEntries(done: (entries: DroppedEntry[]) => void, fail: (error: unknown) => void): void
  }
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })

function fileOf<F>(entry: DroppedEntry): Promise<F | null> {
  return new Promise((resolve) => {
    try {
      ;(entry as DroppedFileEntry<F>).file(resolve, () => resolve(null))
    } catch {
      resolve(null)
    }
  })
}

/** Every child of a folder: `readEntries` hands them out in batches. */
function childrenOf(entry: DroppedEntry): Promise<DroppedEntry[]> {
  return new Promise((resolve) => {
    const all: DroppedEntry[] = []
    try {
      const reader = (entry as DroppedDirectoryEntry).createReader()
      const next = () =>
        reader.readEntries(
          (batch) => {
            if (batch.length === 0) resolve(all)
            else {
              all.push(...batch)
              next()
            }
          },
          () => resolve(all),
        )
      next()
    } catch {
      resolve(all)
    }
  })
}

async function folderFiles<F>(entry: DroppedEntry, wanted: (file: F) => boolean): Promise<F[]> {
  const children = (await childrenOf(entry)).sort(byName)
  const files: F[] = []
  // A folder's own photos first, then its sub-folders.
  for (const child of children) {
    if (!child.isFile) continue
    const file = await fileOf<F>(child)
    if (file && wanted(file)) files.push(file)
  }
  for (const child of children) {
    if (child.isDirectory) files.push(...(await folderFiles(child, wanted)))
  }
  return files
}

/**
 * `entries` in the order dropped (null where the browser gives no entry),
 * `loose` = `dataTransfer.files`, the answer when no entry can be read.
 */
export async function collectDroppedFiles<F>(
  entries: readonly (DroppedEntry | null)[],
  loose: readonly F[],
  wanted: (file: F) => boolean,
): Promise<F[]> {
  if (entries.length === 0 || entries.some((entry) => entry === null)) return [...loose]
  const files: F[] = []
  for (const entry of entries as readonly DroppedEntry[]) {
    if (entry.isDirectory) files.push(...(await folderFiles(entry, wanted)))
    else if (entry.isFile) {
      const file = await fileOf<F>(entry)
      if (file) files.push(file)
    }
  }
  return files
}
