'use client'

import { useI18n } from '@/i18n/I18nContext'
import { cn } from '@/components/ui'

/**
 * «الصيغ المسموحة: JPEG · PNG · WEBP · الحد 10 ميقا للصورة» (owner
 * 2026-11-29: the formats back, with the writing order fixed; 10 MB since
 * 0272, owner 2026-12-21). The Latin
 * names sit in their own left-to-right run, so the Arabic around them keeps
 * its order on every screen.
 */
export function PhotoFormatsLine({ className }: { className?: string }) {
  const { t } = useI18n()
  return (
    <p className={cn('text-xs text-muted', className)}>
      {t('eqPhotoFormatsLabel')} <bdi dir="ltr">JPEG · PNG · WEBP</bdi>
      {' · '}
      {t('eqPhotoSizeLimit')}
    </p>
  )
}
