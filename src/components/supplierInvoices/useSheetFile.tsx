import { useCallback, useRef } from 'react'
import { useToast } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { SheetFileInfo } from '@/lib/sheetPdf'
import type { SheetShareOutcome } from '@/lib/sheetShare'

/** How long a sheet may take to lay out before the share gives up. */
const SHEET_READY_TIMEOUT_MS = 60_000

export interface SheetReady {
  root: HTMLElement
  info: SheetFileInfo
}

/**
 * «مشاركة عبر الواتس» (owner 2026-12-17): the meeting point between a sheet
 * mounted for a file (its `onReady`) and the code that waits for it to make
 * the PDF. `wait` is called before the sheet mounts; `onReady` goes to the
 * sheet; a sheet that never gets ready fails the wait.
 */
export function useSheetReady(): {
  wait: () => Promise<SheetReady>
  onReady: (root: HTMLElement, info: SheetFileInfo) => void
} {
  const resolver = useRef<((ready: SheetReady) => void) | null>(null)
  const wait = useCallback(
    () =>
      new Promise<SheetReady>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          resolver.current = null
          reject(new Error('sheet_timeout'))
        }, SHEET_READY_TIMEOUT_MS)
        resolver.current = (ready) => {
          window.clearTimeout(timer)
          resolver.current = null
          resolve(ready)
        }
      }),
    [],
  )
  const onReady = useCallback((root: HTMLElement, info: SheetFileInfo) => {
    resolver.current?.({ root, info })
  }, [])
  return { wait, onReady }
}

/**
 * What the employee sees after the file is made: nothing when the share
 * sheet opened or was closed; «نُزل الملف، ارفقه في محادثة الواتس.» after a
 * download (a browser that cannot share files); and when the browser wants a
 * fresh tap before opening the share sheet, «الملف جاهز للمشاركة.» with the
 * action «مشاركة الملف», whose tap shares the same file.
 */
export function useAnnounceShare(): (outcome: SheetShareOutcome) => void {
  const { t } = useI18n()
  const toast = useToast()
  return useCallback(
    (outcome: SheetShareOutcome) => {
      const downloaded = () =>
        toast({ title: t('sheetShareDownloaded'), tone: 'success' })
      if (outcome.result === 'downloaded') downloaded()
      if (outcome.result === 'needs_tap')
        toast({
          title: t('sheetShareReady'),
          tone: 'success',
          duration: 20_000,
          action: {
            label: t('sheetShareNow'),
            onClick: () =>
              void outcome.again().then((result) => {
                if (result === 'downloaded') downloaded()
              }),
          },
        })
    },
    [t, toast],
  )
}
