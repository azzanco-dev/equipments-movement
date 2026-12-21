/**
 * A field whose value is digits or English letters (code, chassis, serial,
 * SASO) keeps `dir="ltr"`, so a value such as «123-ABC/45» is never reordered
 * and the caret and a long value behave as in English; only its alignment
 * follows the page (owner 2026-12-21, «خلي الحقول من يمين ليسار, لانها
 * اغلبها ارقام او حروف انقليزية»): in the Arabic page the text and the
 * placeholder hug the right edge like every other field, in the English page
 * they stay at the left.
 */
export const LTR_VALUE_ALIGN = 'rtl:text-right'
