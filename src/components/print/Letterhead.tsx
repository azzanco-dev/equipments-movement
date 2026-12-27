import type { Ref } from 'react'
import { Globe, Mail, MapPin, Phone, type LucideIcon } from 'lucide-react'
import { LETTERHEAD, LETTERHEAD_CONTACTS } from '@/lib/letterhead'

const EN = '[font-family:var(--font-latin)]'

const CONTACT_ICON: Record<(typeof LETTERHEAD_CONTACTS)[number]['key'], LucideIcon> = {
  phone: Phone,
  email: Mail,
  website: Globe,
  shortAddress: MapPin,
}

/**
 * The header of the company letterhead (Figma `668:21224`, approved
 * 2026-12-27), for an A4 sheet 794 px wide: the logo at the left end, «C.R.»
 * at the right end, and the document's title in the middle when the sheet
 * has one (the Arabic in the bold serif, the English under it, the amber
 * bar). Sizes and places are the drawing's, measured from the sheet's edge.
 * The sheet waits for the logo before it prints (`onLogoSettled`).
 */
export function LetterheadHeader({
  title,
  logoRef,
  onLogoSettled,
}: {
  title?: { ar: string; en: string }
  logoRef?: Ref<HTMLImageElement>
  onLogoSettled?: () => void
}) {
  return (
    <header className="relative h-[116px] shrink-0">
      <img
        ref={logoRef}
        onLoad={onLogoSettled}
        onError={onLogoSettled}
        src="/azzanco-logo-full.png"
        alt=""
        className="absolute end-[39px] top-[31px] h-[79.2px] w-auto object-contain"
      />
      <div className="absolute start-[39px] top-[31px]">
        <div dir="ltr" className={`flex items-center gap-1 font-semibold ${EN}`}>
          <span className="text-[11px] leading-[13px] text-muted">C.R.</span>
          <span className="text-[11.5px] leading-[14px] text-fg">
            {LETTERHEAD.commercialRegister}
          </span>
        </div>
      </div>
      {title && (
        <div className="absolute inset-x-0 top-[42px] flex flex-col items-center gap-1">
          <h1 className="m-0 text-[30px] font-bold leading-[38px] text-fg [font-family:var(--font-heading)]">
            {title.ar}
          </h1>
          <span
            dir="ltr"
            className={`text-[11px] font-semibold leading-[13px] text-muted ${EN}`}
          >
            {title.en}
          </span>
          <span
            aria-hidden="true"
            className="block h-1 w-14 rounded-[2px] bg-[var(--brand-amber)]"
          />
        </div>
      )}
    </header>
  )
}

/**
 * The footer bar of the company letterhead: a charcoal bar with the amber
 * block at its left end, then the phone, the email, the website and the
 * short address, spread over the rest. Its bar ends 1108 px from the
 * sheet's top, as drawn, on a sheet of `LETTERHEAD_SHEET_HEIGHT`.
 */
export function LetterheadFooter() {
  return (
    <footer className="shrink-0 px-[39px] pb-[12.5px]">
      <div
        dir="ltr"
        className="flex h-[30px] overflow-hidden rounded-[6px] bg-[var(--brand-charcoal)]"
      >
        <span aria-hidden="true" className="w-[124px] shrink-0 bg-[var(--brand-amber)]" />
        <div className="flex min-w-0 flex-1 items-center justify-between px-6">
          {LETTERHEAD_CONTACTS.map(({ key, value }) => {
            const Icon = CONTACT_ICON[key]
            return (
              <span
                key={key}
                className={`flex items-center gap-[5px] text-[10.5px] leading-[13px] text-bg ${EN}`}
              >
                <Icon size={11.5} aria-hidden="true" className="shrink-0" />
                {value}
              </span>
            )
          })}
        </div>
      </div>
    </footer>
  )
}

/** The height of a letterhead sheet: one A4 page, half a millimetre short
 *  so that rounding never spills a blank second page. */
export const LETTERHEAD_SHEET_HEIGHT = 'calc(297mm - 0.5mm)'

/** The page of a letterhead sheet: A4 without a margin (the letterhead
 *  holds no page number and no issue time). */
export const LETTERHEAD_PAGE_CSS = '@page { size: A4 portrait; margin: 0; }'
