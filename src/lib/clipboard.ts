/**
 * Copying a value to the clipboard (owner 2026-12-12, «سوي زر النسخ في
 * صفحات العمليات والتشغيل»): the PO numbers and the company number are
 * pasted into WhatsApp or an email.
 *
 * The Clipboard API first; where it is missing or refused (an older phone
 * browser, a page outside a secure context) the old way through a hidden
 * text box and `execCommand('copy')`. Resolves `true` when the text reached
 * the clipboard, `false` otherwise; it never throws.
 */
export async function copyText(text: string): Promise<boolean> {
  const value = text.trim()
  if (!value) return false
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      return true
    }
  } catch {
    // Refused or not allowed here: try the old way below.
  }
  return copyWithTextArea(value)
}

function copyWithTextArea(value: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false
  const area = document.createElement('textarea')
  area.value = value
  area.setAttribute('readonly', '')
  // Off screen and 16 px, so an iPhone neither scrolls nor zooms to it.
  area.style.position = 'fixed'
  area.style.top = '0'
  area.style.insetInlineStart = '-9999px'
  area.style.opacity = '0'
  area.style.fontSize = '16px'
  const focused =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
  document.body.appendChild(area)
  try {
    area.select()
    area.setSelectionRange(0, value.length)
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    area.remove()
    focused?.focus({ preventScroll: true })
  }
}
