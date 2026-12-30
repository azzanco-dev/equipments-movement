import { useCallback, useEffect, useRef, useState } from 'react'
import { Eye, FileText, ImageIcon, RefreshCw, Trash2, UploadCloud } from 'lucide-react'
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  IconButton,
  Lightbox,
  Notice,
  SectionHeader,
  Skeleton,
  useConfirm,
  useToast,
} from '@/components/ui'
import { usePermissions } from '@/auth/PermissionsContext'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  DRIVER_DOCUMENTS_MANAGE,
  DRIVER_DOCUMENTS_VIEW,
  DRIVER_DOCUMENT_ACCEPT,
  currentDriverDocuments,
  driverDocumentFileError,
  driverDocumentKindName,
  isImageDriverDocument,
  type DriverDocument,
  type DriverDocumentKind,
} from '@/lib/driverDocuments'
import {
  deleteDriverDocument,
  driverDocumentMessageKey,
  driverDocumentUrl,
  fetchDriverDocumentKinds,
  fetchDriverDocuments,
  uploadDriverDocument,
} from '@/lib/driverDocumentsData'
import { formatDocumentSize } from '@/lib/partyDocuments'

/**
 * «المستندات» of a driver (owner 2026-12-29, migration 0309): one row per
 * kind of `driver_document_kinds`, each with its one current file. Drawn only
 * for `drivers.documents.view`; upload, replace and delete follow
 * `drivers.documents.manage` (RLS and the Storage policies decide). A picked
 * file is uploaded at once; replacing asks first, since the older file is
 * deleted for good after the new one is saved.
 */
export function DriverDocumentsCard({ driverId }: { driverId: string }) {
  const { can } = usePermissions()
  if (!can(DRIVER_DOCUMENTS_VIEW)) return null
  // A new driver starts from nothing: no file of another one is ever shown.
  return (
    <DocumentsCard
      key={driverId}
      driverId={driverId}
      canManage={can(DRIVER_DOCUMENTS_MANAGE)}
    />
  )
}

function DocumentsCard({ driverId, canManage }: { driverId: string; canManage: boolean }) {
  const { t, lang } = useI18n()
  const toast = useToast()
  const { confirm, confirmDialog } = useConfirm()
  const [kinds, setKinds] = useState<DriverDocumentKind[]>([])
  const [documents, setDocuments] = useState<DriverDocument[]>([])
  const [state, setState] = useState<'loading' | 'failed' | 'ready'>('loading')
  const [actionError, setActionError] = useState<TranslationKey | null>(null)
  /** The kind whose file is being uploaded, opened or deleted. */
  const [busy, setBusy] = useState<{ kindId: string; upload: boolean } | null>(null)
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const targetRef = useRef<DriverDocumentKind | null>(null)
  const requestRef = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    requestRef.current?.abort()
    const controller = new AbortController()
    requestRef.current = controller
    setState('loading')
    try {
      const [kindRows, documentRows] = await Promise.all([
        fetchDriverDocumentKinds(controller.signal),
        fetchDriverDocuments(driverId, controller.signal),
      ])
      if (controller.signal.aborted) return
      setKinds(kindRows)
      setDocuments(documentRows)
      setState('ready')
    } catch {
      if (!controller.signal.aborted) setState('failed')
    }
  }, [driverId])

  useEffect(() => {
    void load()
    return () => requestRef.current?.abort()
  }, [load])

  const current = currentDriverDocuments(documents)

  const choose = (kind: DriverDocumentKind) => {
    targetRef.current = kind
    inputRef.current?.click()
  }

  const upload = async (kind: DriverDocumentKind, file: File) => {
    const name = driverDocumentKindName(kind, lang)
    setActionError(null)
    const fileError = driverDocumentFileError(file)
    if (fileError) {
      setActionError(fileError)
      return
    }
    if (
      current.has(kind.id) &&
      !(await confirm({
        title: t('driverDocReplaceTitle').replace('{name}', name),
        description: t('driverDocReplaceQuestion'),
        confirmLabel: t('partyDocReplace'),
      }))
    )
      return
    setBusy({ kindId: kind.id, upload: true })
    try {
      const { document, olderRemoved } = await uploadDriverDocument({
        driverId,
        kindId: kind.id,
        file,
      })
      setDocuments((rows) => [
        document,
        ...rows.filter((row) => row.kind_id !== kind.id),
      ])
      if (olderRemoved)
        toast({ title: t('driverDocUploadedToast').replace('{name}', name), tone: 'success' })
      else
        toast({ title: t('driverDocOlderLeft').replace('{name}', name), tone: 'warning' })
    } catch (error) {
      setActionError(driverDocumentMessageKey(error, 'driverDocErrUploadFailed'))
    }
    setBusy(null)
  }

  const view = async (document: DriverDocument) => {
    setActionError(null)
    // A PDF opens in a tab opened by the click itself, so no pop-up blocker
    // stops it; the link arrives a moment later.
    const image = isImageDriverDocument(document)
    const tab = image ? null : window.open('', '_blank')
    setBusy({ kindId: document.kind_id, upload: false })
    try {
      const url = await driverDocumentUrl(document)
      if (image) setPreview({ src: url, alt: document.file_name })
      else if (tab) {
        tab.opener = null
        tab.location.href = url
      } else window.open(url, '_blank', 'noopener')
    } catch (error) {
      tab?.close()
      setActionError(driverDocumentMessageKey(error, 'driverDocErrOpenFailed'))
    }
    setBusy(null)
  }

  const remove = async (kind: DriverDocumentKind, document: DriverDocument) => {
    const name = driverDocumentKindName(kind, lang)
    setActionError(null)
    if (
      !(await confirm({
        title: t('driverDocDeleteTitle').replace('{name}', name),
        description: t('driverDocDeleteQuestion'),
        confirmLabel: t('delete'),
        tone: 'danger',
      }))
    )
      return
    setBusy({ kindId: kind.id, upload: false })
    try {
      const filesGone = await deleteDriverDocument(document)
      setDocuments((rows) => rows.filter((row) => row.kind_id !== kind.id))
      if (filesGone)
        toast({ title: t('driverDocDeletedToast').replace('{name}', name), tone: 'success' })
      else
        toast({ title: t('driverDocDeletedFileLeft').replace('{name}', name), tone: 'warning' })
    } catch (error) {
      const key = driverDocumentMessageKey(error, 'driverDocErrDeleteFailed')
      setActionError(key)
      // Replaced or deleted by someone else meanwhile: show what is stored now.
      if (key === 'driverDocErrDeleteNone') void load()
    }
    setBusy(null)
  }

  return (
    <Card className="space-y-3">
      <SectionHeader
        title={t('driverDocsTitle')}
        description={canManage ? t('driverDocsLimits') : undefined}
      />
      {actionError && (
        <Notice tone="danger" size="compact" onDismiss={() => setActionError(null)}>
          {t(actionError)}
        </Notice>
      )}
      {state === 'failed' ? (
        <ErrorState title={t('driverDocErrLoadFailed')} onRetry={() => void load()} />
      ) : state === 'loading' ? (
        <div className="space-y-2" aria-busy="true">
          <span className="sr-only" role="status">
            {t('loading')}
          </span>
          {[0, 1].map((index) => (
            <Skeleton key={index} className="h-[90px] w-full" />
          ))}
        </div>
      ) : kinds.length === 0 ? (
        <EmptyState icon={<FileText size={22} />} title={t('driverDocsNoKinds')} />
      ) : (
        <ul className="space-y-2">
          {kinds.map((kind) => {
            const document = current.get(kind.id)
            const name = driverDocumentKindName(kind, lang)
            const working = busy?.kindId === kind.id
            return (
              <li
                key={kind.id}
                className="flex flex-wrap items-center gap-3 rounded-xl border bg-bg p-3"
              >
                <Thumb key={document?.id ?? 'none'} document={document} />
                <div className="min-w-0 flex-1 basis-32">
                  <p className="text-sm font-medium text-fg">{name}</p>
                  {document ? (
                    <p className="mt-0.5 text-xs text-muted">
                      <bdi dir="ltr" className="break-all">
                        {document.file_name}
                      </bdi>{' '}
                      · {formatDocumentSize(document.size_bytes, t)}
                    </p>
                  ) : (
                    <p className="mt-0.5 text-xs text-muted">{t('partyDocNotUploaded')}</p>
                  )}
                </div>
                <div className="ms-auto flex shrink-0 items-center gap-1">
                  {document && (
                    <IconButton
                      label={`${t('partyDocView')} · ${name}`}
                      icon={<Eye size={16} aria-hidden="true" />}
                      disabled={busy !== null}
                      onClick={() => void view(document)}
                    />
                  )}
                  {canManage && (
                    <Button
                      aria-label={`${t(document ? 'partyDocReplace' : 'partyDocUpload')} · ${name}`}
                      icon={
                        document ? (
                          <RefreshCw size={15} aria-hidden="true" />
                        ) : (
                          <UploadCloud size={15} aria-hidden="true" />
                        )
                      }
                      loading={working && busy?.upload}
                      disabled={busy !== null}
                      onClick={() => choose(kind)}
                    >
                      {t(document ? 'partyDocReplace' : 'partyDocUpload')}
                    </Button>
                  )}
                  {canManage && document && (
                    <IconButton
                      label={`${t('delete')} · ${name}`}
                      icon={<Trash2 size={16} aria-hidden="true" />}
                      disabled={busy !== null}
                      onClick={() => void remove(kind, document)}
                    />
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {canManage && (
        <input
          ref={inputRef}
          type="file"
          accept={DRIVER_DOCUMENT_ACCEPT}
          className="hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            const file = event.target.files?.[0]
            // Cleared, so picking the same file again is a change too.
            event.target.value = ''
            if (file && targetRef.current) void upload(targetRef.current, file)
          }}
        />
      )}
      <Lightbox
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open) setPreview(null)
        }}
        items={preview ? [{ id: 'document', src: preview.src, alt: preview.alt }] : []}
        index={0}
        onIndexChange={() => {}}
      />
      {confirmDialog}
    </Card>
  )
}

/** A fixed box: the image itself (never cropped), or the file's icon. */
function Thumb({ document }: { document: DriverDocument | undefined }) {
  const [src, setSrc] = useState<string | null>(null)
  const image = document !== undefined && isImageDriverDocument(document)

  useEffect(() => {
    if (!document || !isImageDriverDocument(document)) return
    let live = true
    driverDocumentUrl(document).then(
      (url) => {
        if (live) setSrc(url)
      },
      // The icon stays; «عرض» names the failure if the file cannot be opened.
      () => {},
    )
    return () => {
      live = false
    }
  }, [document])

  return (
    <span
      aria-hidden="true"
      className="flex h-16 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-surface text-muted"
    >
      {src ? (
        <img
          src={src}
          alt=""
          className="h-full w-full object-contain"
          onError={() => setSrc(null)}
        />
      ) : image ? (
        <ImageIcon size={20} />
      ) : document ? (
        <FileText size={20} />
      ) : (
        <UploadCloud size={20} />
      )}
    </span>
  )
}
