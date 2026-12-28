import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  LETTERHEAD_PAGE_CSS,
  LETTERHEAD_SHEET_HEIGHT,
  LetterheadFooter,
  LetterheadHeader,
} from '@/components/print/Letterhead'
import { Price } from '@/components/purchasing/Price'
import { translations, type TranslationKey } from '@/i18n/translations'
import {
  accountConfirmationFileName,
  type AccountConfirmationRow,
} from '@/lib/accountConfirmation'
import { formatDate } from '@/lib/dateFormat'
import { LETTERHEAD } from '@/lib/letterhead'

/** If the browser never reports the dialog closed, the sheet leaves anyway. */
const AFTERPRINT_FALLBACK_MS = 120_000

const ar = (key: TranslationKey) => translations.ar[key]
const en = (key: TranslationKey) => translations.en[key]

const EN = '[font-family:var(--font-latin)]'
/** A box of the sheet (Figma «خانة»): 300 wide, 4 px corners. */
const BOX_LOOK = 'rounded-[4px] border px-[10px]'
const BOX = `w-[300px] shrink-0 ${BOX_LOOK}`
/** The wide box of a row (the balance in words): it takes the room the
 *  labels leave, 96 px each, and stays centred under the boxes above. */
const WIDE_BOX = `mx-3 min-w-0 flex-1 ${BOX_LOOK}`
/** Every box has the one soft look of the boxes at the top: the faint
 *  border and the light fill (owner 2026-12-28, «الحدود كثيرة ومسببة ازعاج
 *  في النموذج، خصوصا اللي في الاقرار، خليها نفس اللي فوق»). */
const SOFT = 'bg-surface'

/** A row: the Arabic label at the right, the box, the English label at the left. */
function Row({
  label,
  children,
  tall,
  top = false,
  wide = false,
}: {
  label: TranslationKey
  children?: ReactNode
  /** The box height in px (28 by default). */
  tall?: number
  /** A box of several lines: the labels sit beside its first line. */
  top?: boolean
  /** The box stretches into the room of the labels (owner 2026-12-28, «مده
   *  زيادة في المساحة المتاحة»). */
  wide?: boolean
}) {
  const labelTop = top ? 'pt-[8px]' : ''
  const labelWidth = wide ? 'w-[96px]' : 'w-[196px]'
  return (
    <div className={`flex justify-between ${top ? 'items-start' : 'items-center'}`}>
      <span className={`${labelWidth} shrink-0 text-[11px] leading-[14px] ${labelTop}`}>{ar(label)}</span>
      <div
        className={`${wide ? WIDE_BOX : BOX} flex items-center justify-center text-center ${SOFT}`}
        style={{ minHeight: tall ?? 28 }}
      >
        {children}
      </div>
      <span
        dir="ltr"
        className={`${labelWidth} shrink-0 text-start text-[11px] leading-[13px] ${EN} ${labelTop}`}
      >
        {en(label)}
      </span>
    </div>
  )
}

/**
 * The balance in words (owner 2026-12-28, «المبلغ رقم وكتابة عربي وانقليزي
 * خليهم في نفس المستوى»): one row like the amount in digits over it, the
 * box in the middle, stretched into the room the labels leave («مده زيادة
 * في المساحة المتاحة»), holding the Arabic words and the English words under
 * them. The labels sit beside the first line. This replaced the two full
 * width boxes of the same morning. Each language keeps to ONE line (owner
 * the same evening, «العربي سطر الانقليزي سطر»): the text never wraps, and a
 * very long amount is set a little smaller so that it still fits the box
 * (`fitSize`; the sheet is not laid out until it prints, so the size is
 * reckoned from the length, with a wide margin, not measured).
 */
const WORDS_ROOM = 478 // the wide box: 500 px, less its padding and border

/** The font size that keeps `text` on one line of `room` px: `base`, or
 *  smaller for a long text, never under `min`. `em` is the width of an
 *  average character in ems, taken on the wide side. */
export function fitSize(text: string, room: number, base: number, em: number, min: number): number {
  const fit = Math.floor((room / (Math.max(text.length, 1) * em)) * 4) / 4
  return Math.max(min, Math.min(base, fit))
}

function WordsRows({ words, wordsEn }: { words: string; wordsEn: string }) {
  return (
    <Row label="rcvConfirmBalanceWords" top wide>
      <span className="flex flex-col gap-0.5 py-[6px]">
        <span
          className="whitespace-nowrap leading-[17px]"
          style={{ fontSize: fitSize(words, WORDS_ROOM, 11, 0.47, 7.5) }}
        >
          {words}
        </span>
        <span
          dir="ltr"
          className={`whitespace-nowrap leading-[15px] ${EN}`}
          style={{ fontSize: fitSize(wordsEn, WORDS_ROOM, 10.5, 0.53, 7) }}
        >
          {wordsEn}
        </span>
      </span>
    </Row>
  )
}

/**
 * The two boxes of a signature: «التوقيع» at the right, «الختم» at the left.
 * `stamp` (ours only, owner 2026-12-28) prints the company stamp over the
 * stamp box: STAMP_SIZE across (128 px since «كبر حجم الختم», 104 before), centred on the box and larger than it, as a
 * real stamp sits over the lines around it, tilted a little (owner «خليه
 * مائل شوي»). The file holds the ink alone, hollow, so the lines under it
 * show through («خليه مفرغ»). It never takes room in the layout, so the
 * sheet stays one page.
 */
const STAMP_SIZE = 128
function SignatureBoxes({
  stamp,
  signature,
  boxed = true,
  onStampSettled,
  onSignatureSettled,
}: {
  /** Ours has no boxes (owner 2026-12-28, «شيل المربعين حق التوقيع والختم
   *  اللي فوق فقط»): the two labels over an open space where the signature
   *  and the stamp are printed; theirs keeps its boxes to sign and stamp in. */
  boxed?: boolean
  stamp?: string | null
  /** The company's one signature (ours only), drawn whole over the box:
   *  up to 100 px high (owner «خليه اكبر شوي»), taller than the box, as a pen
   *  runs over it. */
  signature?: string | null
  onStampSettled?: () => void
  onSignatureSettled?: () => void
}) {
  return (
    <div className="flex gap-4">
      {(['rcvConfirmSignature', 'rcvConfirmStamp'] as const).map((key) => (
        <div key={key} className="flex flex-1 flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] leading-[14px]">{ar(key)}</span>
            <span dir="ltr" className={`text-[10.5px] leading-[13px] ${EN}`}>
              {en(key)}
            </span>
          </div>
          <div className={`relative h-[58px] ${boxed ? `rounded-[4px] border ${SOFT}` : ''}`}>
            {key === 'rcvConfirmSignature' && signature && (
              <img
                src={signature}
                alt=""
                onLoad={onSignatureSettled}
                onError={onSignatureSettled}
                className="pointer-events-none absolute left-1/2 top-1/2 max-h-[100px] max-w-[70%] -translate-x-1/2 -translate-y-1/2 object-contain"
              />
            )}
            {key === 'rcvConfirmStamp' && stamp && (
              <img
                src={stamp}
                alt=""
                onLoad={onStampSettled}
                onError={onStampSettled}
                className="pointer-events-none absolute left-1/2 top-1/2 max-w-none -translate-x-1/2 -translate-y-1/2 -rotate-[8deg] object-contain"
                style={{ width: STAMP_SIZE, height: STAMP_SIZE }}
              />
            )}
          </div>
        </div>
      ))}
    </div>
  )
}

/** One sentence of the confirming party, the square at the start of each side. */
function Choice({ text }: { text: TranslationKey }) {
  const square = (
    <span
      aria-hidden="true"
      className="inline-block size-[13px] shrink-0 rounded-[2px] border-[1.25px] border-[var(--brand-charcoal)]"
    />
  )
  return (
    <div className="flex items-center justify-between gap-2 text-[11.5px] leading-[15px]">
      <span className="flex items-center gap-1.5">
        {square}
        <span>{ar(text)}</span>
      </span>
      <span dir="ltr" className={`flex items-center gap-1.5 ${EN}`}>
        {square}
        <span>{en(text)}</span>
      </span>
    </div>
  )
}

export interface AccountConfirmationSheetProps {
  /** The client's name as the page shows it (the PDF file name). */
  client: string
  /** The client's Arabic and English names (`companies.name_ar` /
   *  `name_en`), printed in the grey box after «السادة». */
  clientNames: { ar: string | null; en: string | null }
  /** The client's «الرقم الوطني الموحد» (`companies.commercial_register`),
   *  printed under its name in the same box; none prints the name alone. */
  clientRegister?: string | null
  /** The project's name, «بدون مشروع», or «كل المشاريع» (the file name). */
  project: string
  confirmation: AccountConfirmationRow
  /** «مبلغ الرصيد كتابة», with «فقط … لا غير» (`amountInWordsAr`). */
  words: string
  /** The same amount in English words (`amountInWordsEn`). */
  wordsEn: string
  /** The company stamp as a data URL when «تضمين الختم والتوقيع» was ticked
   *  (`fetchCompanyStamp`); null prints the empty box. */
  stamp?: string | null
  /** The signature as a data URL when «تضمين الختم والتوقيع» was ticked
   *  (`fetchCompanySignature`, 0304); null prints the empty box. */
  signature?: string | null
  /** The print dialog closed (or never opened): the sheet is unmounted. */
  onDone: () => void
}

/**
 * «مصادقة حساب» on the company letterhead (Figma `668:23843` «مصادقة حساب /
 * بالقالب», approved 2026-12-27, «خلاص اعتمد في الموقع وارفع»): one A4 page.
 * The letterhead (`src/components/print/Letterhead.tsx`) brings the logo,
 * «C.R.», the title and the footer bar. The body: the request number and
 * date at its top left, «السادة» / «Messrs» with the client's two names in
 * one grey box, the request text, the balance date, the balance in digits
 * and, in the same middle box under it, the balance in Arabic words with the
 * English words beneath, our signature and stamp (the company stamp
 * printed over the stamp box when the dialog's «تضمين الختم والتوقيع» was ticked); a dashed line; their
 * part: the bar «اقرار الجهة المصادقة», «السادة: …» naming us, the two
 * sentences with a square each, the amount and the amount in words between
 * a printed «فقط» and «لا غير», the differences, the authorised name, the
 * date, their signature and stamp; the closing sentence ends the body. It
 * prints as the statement sheet does: portaled to `document.body`, hidden
 * on screen and the only thing printed (`src/index.css`), unmounted on
 * `afterprint`. No page number and no issue time: the page has no margin.
 */
export function AccountConfirmationSheet({
  client,
  clientNames,
  clientRegister = null,
  project,
  confirmation,
  words,
  wordsEn,
  stamp = null,
  signature = null,
  onDone,
}: AccountConfirmationSheetProps) {
  const logoRef = useRef<HTMLImageElement>(null)
  const [logoSettled, setLogoSettled] = useState(false)
  const [stampSettled, setStampSettled] = useState(false)
  const [signatureSettled, setSignatureSettled] = useState(false)
  const printed = useRef(false)
  const doneRef = useRef(onDone)
  doneRef.current = onDone
  const title = ar('rcvConfirmSheetTitle')
  const fileName = accountConfirmationFileName(
    title,
    client,
    project,
    confirmation.confirmation_number,
  )
  const nameAr = clientNames.ar?.trim() || clientNames.en?.trim() || client
  const nameEn = clientNames.en?.trim() || ''
  const register = clientRegister?.trim() || ''

  useEffect(() => {
    // Once per mount: the ref survives React's development double-mount.
    if (printed.current) return
    if (!logoSettled && !logoRef.current?.complete) return
    // The stamp is a data URL: it settles at once, but only after it is drawn.
    if (stamp && !stampSettled) return
    if (signature && !signatureSettled) return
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
  }, [logoSettled, stamp, stampSettled, signature, signatureSettled, fileName])

  return createPortal(
    <div
      className="account-confirmation-sheet print-export hidden bg-bg text-fg [-webkit-print-color-adjust:exact] [print-color-adjust:exact]"
      dir="rtl"
      lang="ar"
      aria-hidden="true"
    >
      <style>{LETTERHEAD_PAGE_CSS}</style>
      <div
        className="mx-auto flex max-w-[210mm] flex-col overflow-hidden"
        style={{ height: LETTERHEAD_SHEET_HEIGHT }}
      >
        <LetterheadHeader
          title={{ ar: title, en: en('rcvConfirmSheetTitle') }}
          logoRef={logoRef}
          onLogoSettled={() => setLogoSettled(true)}
        />
        <div className="flex min-h-0 flex-1 flex-col gap-[10px] px-[39px] pb-[14px] pt-[18px]">
          {/* 1. The request number and date, ONE row at the top left with
              the short Latin labels «Num.» and «Date:» (owner 2026-12-28,
              «خليهم في صف واحد»; two lines of Arabic labels before). */}
          <div className="flex shrink-0 justify-end">
            <dl dir="ltr" className="m-0 flex items-center gap-6">
              {(
                [
                  ['rcvConfirmRequestNumber', confirmation.confirmation_number],
                  ['rcvConfirmRequestDate', formatDate(confirmation.issued_on)],
                ] as const
              ).map(([key, value]) => (
                <div key={key} className="flex items-center gap-1">
                  <dt className={`text-[11px] leading-[14px] text-muted ${EN}`}>{en(key)}</dt>
                  <dd className={`m-0 text-[11px] leading-[14px] ${EN}`}>
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          {/* 2. Our part. */}
          <section className="flex flex-col gap-1.5">
            <div className="flex min-h-[34px] items-center gap-[10px]">
              <span className="shrink-0 text-[14px] leading-[18px]">
                {ar('rcvConfirmMessrs')}
              </span>
              <div className="flex min-h-[34px] min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-[4px] border bg-surface px-[10px] py-[6px] text-[13.5px] leading-[18px]">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="truncate font-semibold">{nameAr}</span>
                  {nameEn && nameEn !== nameAr && (
                    <span dir="ltr" className={`truncate ${EN}`}>
                      {nameEn}
                    </span>
                  )}
                </div>
                {register && (
                  <div className="flex items-center justify-between gap-1.5 text-[10px] leading-[13px] text-muted">
                    <span>
                      {ar('commercialRegister')}:{' '}
                      <bdi dir="ltr" className={EN}>
                        {register}
                      </bdi>
                    </span>
                    <span dir="ltr" className={EN}>
                      {en('commercialRegister')}: {register}
                    </span>
                  </div>
                )}
              </div>
              <span dir="ltr" className={`shrink-0 text-[14px] leading-[18px] ${EN}`}>
                {en('rcvConfirmMessrs')}
              </span>
            </div>
            <div className="flex items-stretch gap-[17px]">
              <p className="m-0 flex-1 text-[11px] leading-[18px]">{ar('rcvConfirmRequestText')}</p>
              <span aria-hidden="true" className="w-px shrink-0 bg-border" />
              <p dir="ltr" className={`m-0 flex-1 text-start text-[10px] leading-[15px] ${EN}`}>
                {en('rcvConfirmRequestText')}
              </p>
            </div>
            <Row label="rcvConfirmBalanceDate">
              <bdi dir="ltr" className={`text-[11.5px] leading-[15px] ${EN}`}>
                {formatDate(confirmation.balance_date)}
              </bdi>
            </Row>
            <Row label="rcvConfirmBalanceAmount">
              <span className={`text-[11.5px] font-semibold leading-[15px] ${EN}`}>
                <Price value={confirmation.amount} />
              </span>
            </Row>
            <WordsRows words={words} wordsEn={wordsEn} />
            <SignatureBoxes
              boxed={false}
              stamp={stamp}
              signature={signature}
              onStampSettled={() => setStampSettled(true)}
              onSignatureSettled={() => setSignatureSettled(true)}
            />
          </section>

          {/* 3. The dashed line between the two parts. */}
          <div aria-hidden="true" className="shrink-0 py-1">
            <div className="border-t border-dashed border-placeholder" />
          </div>

          {/* 4. Their part. */}
          <section className="flex flex-col gap-[10px]">
            <div className="flex h-[26px] items-center justify-between rounded-[4px] bg-[var(--brand-charcoal)] px-[10px] text-bg">
              <span className="text-[11.5px] font-semibold leading-[15px]">{ar('rcvConfirmResponseBar')}</span>
              <span dir="ltr" className={`text-[10.5px] leading-[13px] ${EN}`}>
                {en('rcvConfirmResponseBar')}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 text-[14px] leading-[18px]">
              <span>
                {ar('rcvConfirmMessrs')}: {LETTERHEAD.nameAr}
              </span>
              <span dir="ltr" className={EN}>
                {en('rcvConfirmMessrs')}: {LETTERHEAD.nameEn}
              </span>
            </div>
            <Choice text="rcvConfirmAgrees" />
            <Choice text="rcvConfirmDisagrees" />
            <Row label="rcvConfirmAmount" wide />
            <Row label="rcvConfirmAmountWords" tall={42} wide>
              <span className="flex h-[40px] w-full flex-col justify-between py-[5px] text-[11px] leading-[14px] text-muted">
                <span className="self-start">{ar('rcvConfirmOnly')}</span>
                <span className="self-end">{ar('rcvConfirmNothingElse')}</span>
              </span>
            </Row>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] leading-[14px]">{ar('rcvConfirmDifferences')}</span>
                <span dir="ltr" className={`text-[10.5px] leading-[13px] ${EN}`}>
                  {en('rcvConfirmDifferences')}
                </span>
              </div>
              <div className={`flex flex-col gap-3 rounded-[4px] border px-3 py-2 ${SOFT}`}>
                {[1, 2, 3].map((line) => (
                  <div key={line} className="flex h-3 items-end gap-2">
                    <span className={`text-[10px] leading-[12px] text-muted ${EN}`}>{line}</span>
                    <span aria-hidden="true" className="h-px flex-1 bg-border" />
                  </div>
                ))}
              </div>
            </div>
            <Row label="rcvConfirmAuthorized" />
            <Row label="rcvConfirmResponseDate" />
            <SignatureBoxes />
          </section>

          {/* 5. The closing sentence ends the body. */}
          <p className="m-0 mt-auto text-[10px] leading-[14px] text-muted">
            {ar('rcvConfirmClosing').replace('{company}', LETTERHEAD.nameAr)}
          </p>
        </div>
        <LetterheadFooter />
      </div>
    </div>,
    document.body,
  )
}
