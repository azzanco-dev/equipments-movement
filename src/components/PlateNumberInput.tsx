import { useEffect, useState, type ReactNode } from 'react'
import { normalizePlateNumber } from '@/lib/plate'
import { useI18n } from '@/i18n/I18nContext'

interface PlateNumberInputProps {
  value: string
  onChange: (value: string) => void
  /** Set by `Field`; goes on the first cell so the label focuses it. */
  id?: string
  /** Marks the plate invalid (danger border); `Field` sets it automatically. */
  invalid?: boolean
  'aria-describedby'?: string
  'aria-required'?: boolean
  /** Hides the «الارقام مطلوبة، والاحرف اختيارية» line (the equipment form,
   *  owner 2026-12-20 «شيل الاوصاف اللي تحت الحقول»). */
  hideHint?: boolean
  /** `real` (the equipment form, owner 2026-12-21, option «ا» drawn in Figma):
   *  a plate like the Saudi one — the «السعودية KSA» strip at the start, the
   *  letters then the digits, each with its Arabic shown above the English
   *  that is typed. `classic` (the default) is the older look, kept by the
   *  quick «معدة جديدة» of the movement form until the owner says otherwise. */
  look?: 'classic' | 'real'
}

interface PlateParts {
  englishLetters: string
  englishNumbers: string
}

const ENGLISH_TO_ARABIC_LETTER: Record<string, string> = {
  A: 'ا',
  B: 'ب',
  J: 'ح',
  D: 'د',
  R: 'ر',
  S: 'س',
  X: 'ص',
  F: 'ف',
  T: 'ط',
  E: 'ع',
  G: 'ق',
  K: 'ك',
  L: 'ل',
  Z: 'م',
  N: 'ن',
  H: 'هـ',
  U: 'و',
  V: 'ى',
}

function parsePlate(value: string): PlateParts {
  const normalized = normalizePlateNumber(value)
  const letters = normalized.match(/[A-Z]+/)?.[0] ?? ''
  const numbers = normalized.match(/[0-9]+/)?.[0] ?? ''

  return {
    englishLetters: letters,
    englishNumbers: numbers,
  }
}

function getNormalizedValue(parts: PlateParts): string {
  return normalizePlateNumber(`${parts.englishLetters} ${parts.englishNumbers}`)
}

function cleanLetters(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .split('')
    .filter((letter) => letter in ENGLISH_TO_ARABIC_LETTER)
    .join('')
    .slice(0, 3)
}

function cleanNumbers(value: string): string {
  return value.replace(/[^0-9]/g, '').slice(0, 4)
}

function arabicLetters(value: string): string {
  return value
    .split('')
    .map((letter) => ENGLISH_TO_ARABIC_LETTER[letter] ?? '')
    .reverse()
    .join(' ')
}

function arabicNumbers(value: string): string {
  return value.replace(/[0-9]/g, (digit) => '٠١٢٣٤٥٦٧٨٩'[Number(digit)])
}

export function PlateNumberInput({
  value,
  onChange,
  id,
  invalid,
  'aria-describedby': describedBy,
  'aria-required': ariaRequired,
  hideHint = false,
  look = 'classic',
}: PlateNumberInputProps) {
  const { t } = useI18n()
  const [parts, setParts] = useState<PlateParts>(() => parsePlate(value))

  useEffect(() => {
    if (normalizePlateNumber(value) !== getNormalizedValue(parts)) {
      setParts(parsePlate(value))
    }
  }, [value, parts])

  function updatePart(key: keyof PlateParts, nextValue: string) {
    const nextParts = { ...parts, [key]: nextValue }
    setParts(nextParts)
    onChange(getNormalizedValue(nextParts))
  }

  if (look === 'real') {
    const lettersArabic = arabicLetters(parts.englishLetters)
    const numbersArabic = arabicNumbers(parts.englishNumbers)
    const half = (
      arabic: string,
      arabicPlaceholder: string,
      input: ReactNode,
      divider: boolean,
      spaced = false,
    ) => (
      <div className={`flex min-w-0 flex-1 flex-col ${divider ? 'border-e' : ''}`}>
        <div
          aria-hidden="true"
          className={`flex h-[34px] items-center justify-center border-b text-lg font-medium ${arabic ? '' : 'text-placeholder'}`}
          dir="rtl"
        >
          {spaced ? (
            // The digits read apart as on a real plate (owner 2026-12-21,
            // «حط letter spacing في الارقام العربية»), as far apart as the
            // English digits under them. Digits never join, so spacing them
            // is safe; but Chrome ignores letter-spacing on Arabic-script
            // runs, so each digit is its own box with a gap instead of a
            // `tracking-*` class.
            <span dir="ltr" className="inline-flex gap-[0.3em]">
              {[...(arabic || arabicPlaceholder)].map((digit, index) => (
                <span key={index}>{digit}</span>
              ))}
            </span>
          ) : (
            arabic || arabicPlaceholder
          )}
        </div>
        <div className="flex h-[38px] items-center px-2">{input}</div>
      </div>
    )
    const realCell =
      'w-full min-w-0 bg-transparent text-center !text-xl font-semibold leading-none outline-none placeholder:!text-xl placeholder:font-semibold placeholder:text-placeholder'
    return (
      <div className="space-y-2">
        <div
          className={`flex overflow-hidden rounded-lg border-[1.5px] bg-bg ${invalid ? 'border-danger' : 'border-fg'}`}
          role="group"
          aria-invalid={invalid || undefined}
        >
          <div
            aria-hidden="true"
            className="flex w-[42px] shrink-0 flex-col items-center justify-center gap-1 border-e bg-surface text-fg"
          >
            <span className="text-[9px] font-bold leading-none">السعودية</span>
            <span className="flex flex-col items-center text-[10px] font-semibold leading-[12px]">
              <span>K</span>
              <span>S</span>
              <span>A</span>
            </span>
            <span className="h-[5px] w-[5px] rounded-full bg-fg" />
          </div>
          {half(
            lettersArabic,
            'ح ب ا',
            <input
              id={id}
              aria-describedby={describedBy}
              aria-required={ariaRequired}
              aria-invalid={invalid || undefined}
              aria-label="English plate letters"
              dir="ltr"
              value={parts.englishLetters}
              onChange={(e) =>
                updatePart('englishLetters', cleanLetters(e.target.value))
              }
              placeholder="ABJ"
              // Latin letters only, so the spacing never touches Arabic text.
              className={`${realCell} ps-[0.3em] tracking-[0.3em]`}
              inputMode="text"
            />,
            true,
          )}
          {half(
            numbersArabic,
            '١٢٣٤',
            <input
              aria-label="English plate numbers"
              dir="ltr"
              value={parts.englishNumbers}
              onChange={(e) =>
                updatePart('englishNumbers', cleanNumbers(e.target.value))
              }
              placeholder="1234"
              // Spaced like the Arabic digits above it.
              className={`${realCell} ps-[0.3em] tracking-[0.3em]`}
              inputMode="numeric"
            />,
            false,
            true,
          )}
        </div>
        {!hideHint && (
          <p className="text-xs text-muted">{t('plateInputHint')}</p>
        )}
      </div>
    )
  }

  const cellClass =
    'w-full bg-transparent text-center !text-xl font-medium leading-none outline-none placeholder:text-gray-300 dark:placeholder:text-gray-600'

  return (
    <div className="space-y-2">
      <div
        className="overflow-hidden rounded-xl border-2"
        role="group"
        aria-invalid={invalid || undefined}
        style={{
          borderColor: invalid
            ? 'var(--danger)'
            : 'color-mix(in srgb, var(--fg) 68%, transparent)',
          background: 'var(--bg)',
        }}
      >
        <div className="flex min-h-16">
          <div
            className="flex w-14 shrink-0 flex-col items-center justify-center gap-0.5 border-e-2 bg-white px-1.5 text-center text-black"
            style={{
              borderColor: 'color-mix(in srgb, var(--fg) 68%, transparent)',
            }}
          >
            <div className="text-xl leading-none">♛</div>
            <div className="text-[10px] font-bold">السعودية</div>
            <div className="text-[10px] font-semibold leading-none tracking-wide">
              KSA
            </div>
            <div className="h-2 w-2 rounded-full bg-black" />
          </div>

          <div className="grid flex-1 grid-cols-2">
            <div
              className="flex items-center justify-center border-e-2 p-2"
              style={{
                borderColor: 'color-mix(in srgb, var(--fg) 68%, transparent)',
              }}
            >
              <div className="w-full space-y-1 text-center">
                <div className="min-h-5 text-lg" dir="rtl">
                  {arabicLetters(parts.englishLetters) || 'ا س ف'}
                </div>
                <input
                  id={id}
                  aria-describedby={describedBy}
                  aria-required={ariaRequired}
                  aria-invalid={invalid || undefined}
                  aria-label="English plate letters"
                  dir="ltr"
                  value={parts.englishLetters}
                  onChange={(e) =>
                    updatePart('englishLetters', cleanLetters(e.target.value))
                  }
                  placeholder="F S A"
                  className={cellClass}
                  inputMode="text"
                />
              </div>
            </div>
            <div className="flex items-center justify-center p-2">
              <div className="w-full space-y-1 text-center">
                <div className="min-h-5 text-lg" dir="ltr">
                  {arabicNumbers(parts.englishNumbers) || '٨٨٨٨'}
                </div>
                <input
                  aria-label="English plate numbers"
                  dir="ltr"
                  value={parts.englishNumbers}
                  onChange={(e) =>
                    updatePart('englishNumbers', cleanNumbers(e.target.value))
                  }
                  placeholder="8888"
                  className={cellClass}
                  inputMode="numeric"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
      {!hideHint && (
        <p className="text-xs text-muted">{t('plateInputHint')}</p>
      )}
    </div>
  )
}
