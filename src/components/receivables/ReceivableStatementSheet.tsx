import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  LetterheadPages,
  letterheadPagedCss,
} from '@/components/print/Letterhead'
import { Price } from '@/components/purchasing/Price'
import {
  translations,
  type Language,
  type TranslationKey,
} from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import { formatSupplierPoPrice } from '@/lib/purchasing'
import {
  amountOf,
  RECEIVABLE_AGE_BAND_LABEL,
  RECEIVABLE_AGE_BANDS,
  RECEIVABLE_STATEMENT_MODE_LABEL,
  statementFileName,
  statementProject,
  statementReference,
  statementRowLabel,
  statementTotals,
  statementWorkMonth,
  type ReceivableAgeBand,
  type ReceivableStatementMode,
  type ReceivableStatementRow,
} from '@/lib/receivables'
import { saudiDateKey } from '@/lib/saudiTime'

/** If the browser never reports the dialog closed, the sheet leaves anyway. */
const AFTERPRINT_FALLBACK_MS = 120_000

const BRAND = 'text-[var(--brand-charcoal)]'
const CELL = 'border px-1.5 py-[3px] align-middle'
const HEAD = `${CELL} border-[var(--brand-charcoal)] bg-[var(--brand-charcoal)] font-medium text-bg`
const TABLE =
  'w-full table-fixed border-collapse border-t-[3px] border-t-[var(--brand-amber)]'
const AMBER_TINT = 'bg-[color-mix(in_srgb,var(--brand-amber)_16%,transparent)]'

function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex gap-1.5">
      <dt className="shrink-0 text-muted">{label}:</dt>
      <dd className="m-0 font-medium">{children}</dd>
    </div>
  )
}

/**
 * An amount; a zero shows as a dash. The riyal sign only with `sign` (owner
 * 2026-12-27, «رمز الريال شيله, خليه فقط في الرصيد الاجمالي المستحق تحت»:
 * the final «الرصيد المستحق» alone).
 */
function Amount({
  value,
  dashZero = false,
  sign = false,
}: {
  value: number | string | null
  dashZero?: boolean
  sign?: boolean
}) {
  if (dashZero && amountOf(value) === 0)
    return <span className="text-muted">—</span>
  return (
    <span dir="rtl" className="inline-block whitespace-nowrap">
      {sign ? (
        <Price value={value} />
      ) : (
        <bdi dir="ltr" className="tabular-nums">
          {formatSupplierPoPrice(value)}
        </bdi>
      )}
    </span>
  )
}

export interface ReceivableStatementSheetProps {
  /** The sheet's own language, whatever the site's is; the names below are
   *  in it. */
  lang: Language
  /** «المتبقي فقط» (`open`): one line per open invoice; its amount, what was
   *  settled and what remains, no running balance. */
  mode?: ReceivableStatementMode
  client: string
  /** The project's name, «بدون مشروع», or «كل المشاريع». */
  project: string
  /** The company statement (0293): each row's project, in its own column. */
  projectOf?: (projectId: string | null) => string
  from: string | null
  to: string | null
  rows: readonly ReceivableStatementRow[]
  /** The ages of what is open today (the page's own figures). */
  bands: Readonly<Record<ReceivableAgeBand, number>>
  /** The print dialog closed (or never opened): the sheet is unmounted. */
  onDone: () => void
}

/**
 * «كشف حساب» of a client + project (Figma `576:35489`, and `589:32904` with
 * an opening balance), on the company letterhead since 2026-12-29 (owner
 * «اعتمد القالب الرسمي حق الPDF»): the logo, «C.R.», the title and the
 * footer bar repeat on every page (`LetterheadPages`), a page number under
 * the bar from the second page on, no issue time. The body is the approved
 * installments sheet's: one line of facts (client, project, period, date),
 * the ledger التاريخ · البيان · المرجع · شهر الاعمال · مدين · دائن · الرصيد
 * opened by «رصيد اول الفترة» and closed by the totals, then the ages of
 * what is open and «الرصيد المستحق», and the electronic-issue line. It
 * prints the way that sheet does: portaled to `document.body` only while
 * printing, hidden on screen and the only thing printed (`src/index.css`,
 * «receivable statement sheet»), unmounted on `afterprint`. Owner 2026-12-27:
 * smaller text (body 10, facts and ledger 9.5, the ages 9.5 / 10.5, the due
 * box 9.5 / 17, the footer 8.5; the title is the letterhead's), «البيان» from
 * `statementRowLabel`, «شهر الاعمال» as the month's short English name
 * («OCT 2026»), the final box titled «اجمالي الرصيد» (it read «الرصيد
 * المستحق»), and the riyal sign on that final amount only. In Arabic or
 * English since 2026-12-29 (`lang`: the words, the direction and the names).
 */
export function ReceivableStatementSheet({
  lang,
  mode = 'all',
  client,
  project,
  projectOf,
  from,
  to,
  rows,
  bands,
  onDone,
}: ReceivableStatementSheetProps) {
  const logoRef = useRef<HTMLImageElement>(null)
  const [logoSettled, setLogoSettled] = useState(false)
  const printed = useRef(false)
  const doneRef = useRef(onDone)
  doneRef.current = onDone
  const [today] = useState(() => saudiDateKey())
  const t = (key: TranslationKey) => translations[lang][key]
  const title = t('rcvStatementSheetTitle')
  // English reads left to right: the digits line up at the end there.
  const money = lang === 'en' ? 'text-end' : ''
  const modeWord = t(RECEIVABLE_STATEMENT_MODE_LABEL[mode])
  const fileName = statementFileName(
    `${title} - ${modeWord}`,
    client,
    project,
    formatDate(today),
  )
  const moneyHeads =
    mode === 'open'
      ? (['rcvStatementItemAmount', 'rcvPaid', 'rcvRemaining'] as const)
      : ([
          'rcvStatementDebit',
          'rcvStatementCredit',
          'rcvStatementBalance',
        ] as const)

  useEffect(() => {
    // Once per mount: the ref survives React's development double-mount.
    if (printed.current) return
    if (!logoSettled && !logoRef.current?.complete) return
    printed.current = true
    const previousTitle = document.title
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      window.removeEventListener('afterprint', finish)
      window.clearTimeout(fallback)
      document.title = previousTitle
      doneRef.current()
    }
    const fallback = window.setTimeout(finish, AFTERPRINT_FALLBACK_MS)
    window.addEventListener('afterprint', finish)
    // The suggested PDF file name.
    document.title = fileName
    const fontsReady =
      typeof document.fonts?.ready?.then === 'function'
        ? document.fonts.ready
        : Promise.resolve()
    void fontsReady.then(() =>
      window.requestAnimationFrame(() => window.print()),
    )
    // No cleanup on purpose: once the print started, the listener and the
    // fallback belong to it.
  }, [logoSettled, fileName])

  const totals = statementTotals(rows, mode)
  const period =
    from || to
      ? `${from ? formatDate(from) : '…'} - ${to ? formatDate(to) : formatDate(today)}`
      : t('rcvStatementAllPeriod')

  return createPortal(
    <div
      className="receivable-statement-sheet print-export hidden bg-bg text-fg [-webkit-print-color-adjust:exact] [print-color-adjust:exact]"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      lang={lang}
      aria-hidden="true"
    >
      <style>
        {letterheadPagedCss({
          page: t('quotationPrintPage'),
          of: t('quotationPrintPageOf'),
        })}
      </style>
      {/* 1. The company letterhead, on every page. */}
      <LetterheadPages
        {...(lang === 'ar'
          ? {
              title: {
                ar: title,
                en: translations.en.rcvStatementSheetTitle.toUpperCase(),
              },
            }
          : { titleEn: title })}
        logoRef={logoRef}
        onLogoSettled={() => setLogoSettled(true)}
      >
        <div className="text-[10px] leading-[14px]">
          {/* 2. The account on one line. */}
          <dl className="m-0 mb-[10px] flex flex-wrap gap-x-6 gap-y-0.5 text-[9.5px] leading-[13px]">
            <Fact label={t('rcvClient')}>
              <bdi>{client}</bdi>
            </Fact>
            <Fact label={t('rcvProject')}>
              <bdi>{project}</bdi>
            </Fact>
            <Fact label={t('rcvStatementPeriod')}>
              <bdi dir="ltr">{period}</bdi>
            </Fact>
            <Fact label={t('rcvStatementDate')}>
              <bdi dir="ltr">{formatDate(today)}</bdi>
            </Fact>
          </dl>

          {/* 3. The ledger. */}
          <table className={`${TABLE} text-[9.5px] leading-[12.5px]`}>
            {projectOf ? (
              <colgroup>
                <col style={{ width: '10%' }} />
                <col />
                <col style={{ width: '14%' }} />
                <col style={{ width: '12%' }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '11%' }} />
                <col style={{ width: '11%' }} />
                <col style={{ width: '12%' }} />
              </colgroup>
            ) : (
              <colgroup>
                <col style={{ width: '11%' }} />
                <col />
                <col style={{ width: '15%' }} />
                <col style={{ width: '12%' }} />
                <col style={{ width: '13%' }} />
                <col style={{ width: '13%' }} />
                <col style={{ width: '14%' }} />
              </colgroup>
            )}
            <thead className="[display:table-header-group]">
              <tr>
                {(
                  [
                    'rcvDate',
                    'rcvStatementDescription',
                    ...(projectOf ? (['rcvProject'] as const) : []),
                    'rcvStatementReference',
                    'rcvWorkMonth',
                    ...moneyHeads,
                  ] as const
                ).map((key) => (
                  <th
                    key={key}
                    scope="col"
                    className={`${HEAD} ${
                      (moneyHeads as readonly TranslationKey[]).includes(key)
                        ? money || 'text-start'
                        : 'text-start'
                    }`}
                  >
                    {t(key)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const opening = row.row_kind === 'opening'
                const payment = row.row_kind === 'payment'
                return (
                  <tr
                    key={`${row.seq}-${row.item_id ?? ''}-${row.payment_id ?? ''}-${row.credit_note_id ?? ''}`}
                    className={`break-inside-avoid ${
                      opening
                        ? 'bg-surface-hover font-bold'
                        : index % 2
                          ? 'bg-surface'
                          : ''
                    }`}
                  >
                    <td className={CELL}>
                      {row.row_date ? (
                        <bdi dir="ltr">{formatDate(row.row_date)}</bdi>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td
                      className={`${CELL} break-words ${payment ? 'text-success' : ''}`}
                    >
                      {statementRowLabel(row, t)}
                    </td>
                    {projectOf && (
                      <td className={`${CELL} break-words`}>
                        {opening ? '' : statementProject(row, t, projectOf)}
                      </td>
                    )}
                    <td className={`${CELL} break-words`}>
                      <bdi dir="auto">
                        {statementReference(row, t, lang) || '—'}
                      </bdi>
                    </td>
                    <td className={`${CELL} break-words`}>
                      {row.work_month_from ? (
                        <bdi dir="ltr">
                          {statementWorkMonth(
                            row.work_month_from,
                            row.work_month_to,
                          )}
                        </bdi>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className={`${CELL} ${money}`}>
                      {opening ? '' : <Amount value={row.debit} dashZero />}
                    </td>
                    <td
                      className={`${CELL} ${money} ${payment ? 'text-success' : ''}`}
                    >
                      {opening ? '' : <Amount value={row.credit} dashZero />}
                    </td>
                    <td className={`${CELL} ${money} font-medium`}>
                      <Amount value={row.balance} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot className="[display:table-row-group]">
              <tr className="break-inside-avoid bg-surface-hover font-bold">
                <th
                  scope="row"
                  colSpan={projectOf ? 5 : 4}
                  className={`${CELL} text-start`}
                >
                  {t('rcvStatementTotals')}
                </th>
                <td className={`${CELL} ${money}`}>
                  <Amount value={totals.debit} />
                </td>
                <td className={`${CELL} ${money} text-success`}>
                  <Amount value={totals.credit} />
                </td>
                <td className={`${CELL} ${money}`}>
                  <Amount value={totals.closing} />
                </td>
              </tr>
            </tfoot>
          </table>

          {/* 4. The ages of what is open, and what is due. */}
          <div className="mt-1.5 flex break-inside-avoid items-stretch justify-between gap-3">
            <dl className="m-0 flex min-w-0 gap-5 rounded-md border px-3 py-1.5">
              {RECEIVABLE_AGE_BANDS.map((band) => (
                <div key={band}>
                  <dt className="text-[9.5px] text-muted">
                    {t(RECEIVABLE_AGE_BAND_LABEL[band])}
                  </dt>
                  <dd
                    className={`m-0 text-[10.5px] font-bold ${
                      band !== '0_30' && bands[band] > 0 ? 'text-danger' : ''
                    }`}
                  >
                    <Amount value={bands[band]} dashZero />
                  </dd>
                </div>
              ))}
            </dl>
            <div
              className={`shrink-0 rounded-md border-[1.5px] border-[var(--brand-amber)] px-3 py-1.5 text-end ${AMBER_TINT}`}
            >
              <p className="text-[9.5px] font-medium text-muted">
                {t('rcvStatementDue')}
              </p>
              <p className={`text-[17px] font-bold leading-[24px] ${BRAND}`}>
                <Amount value={totals.closing} sign />
              </p>
            </div>
          </div>

          {/* No electronic-issue line (owner 2026-12-29, «شيل هذي من
              الكشف»): the summary closes the sheet. */}
        </div>
      </LetterheadPages>
    </div>,
    document.body,
  )
}
