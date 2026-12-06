# Design in Figma

Current state, rewritten on 2026-12-06 from the dated record and checked against the code. The record itself: `git show b000555:docs/features/figma.md`. The rules for every task are in `AGENTS.md`. A new decision is written under the section it belongs to, and the lines it changes are corrected: do not append a dated paragraph.

## Summary

- New designs are drawn and approved in the owner's Figma file; code follows only after his approval.
- The working instructions (tools, loader, helpers, library table, spec sheet, page layout) are the local skill `.claude/skills/figma-draw/SKILL.md`. Invoke it before any drawing. This file keeps the owner's decisions.

## Owner rules in force

- Design and approval happen in Figma (owner 2026-11-14, «من الحين ورايح ابغى اربط الـUI مع Figma بحيث يتم هناك التصميم والاعتماد من هناك»). For new designs this replaces the `/ui-kit` approval step; no new mockup is built on `/ui-kit` unless he asks.
- The way of work: draw the screen with a «ملاحظات التصميم» card beside it; he reviews it in Figma or gives his notes in chat; no code before his approval.
- An approved Figma screen is not redrawn because a later decision moved a detail (owner 2026-12-06, «يا ابني خلاص اعتمد الي في فيقما, عادك بتصمم مرة ثانية؟»). Build it in the site stage by stage, apply the later decision while building, and tell him in one line what differs from the drawing. Redraw only when he asks.
- Screens are assembled from the component library, never drawn from memory (owner 2026-11-15, «التصميم في فيقما فيه اختلاف عن الموقع», then «ابدا في المكتبة والـ skill»). His examples: pill badges where the site has a 6 px box, a sans title where the site's `h1` is «thmanyah serif text», a grey dialog where the site's is white.
- The site frame and the page parts are library components too, and the helpers place instances only (owner 2026-11-29, «قاعد تبني في فيقما components جديدة ماتعتمد على الي موجود او الهيكل الي موجود»). A new screen starts from the site's own page in `src/screens/**`, and `audit(frame)` must return nothing before he sees a drawing.
- When a site component changes, change the library component, `lib.js` and the skill's spec sheet together.
- Every screen is drawn inside the site's frame at 1440 (`shell()`), with the sidebar and the site's content width (owner 2026-11-23, «ابغاك تلتزم بالguides حق الموقع … ويصير فيقما هو مرجعنا», «عرض المحتوى يكون بنفس الwidth في الموقع»). The sidebar drawn is model 1, his choice of the same day (see `docs/features/navigation.md`).
- One page per section since 2026-11-22: a section's screens, dialogs and older proposals stay together on its one page, never a page per screen or per topic (owner, «المعدات تكون في صفحة وحدة»). Before drawing call `usePage('<section>')`.
- Never draw on top of another session's screen: several sessions draw in the same file.
- Every Arabic text node is bound to the font variables of «الخطوط» (owner 2026-11-14, «استخدم خط ثمانية في فيقما»). Since 2026-11-15 `font/arabic` reads `thmanyah sans` (he uploaded the family to his own Figma account) and stays so.
- Draw only through the open-source bridge Figma Console MCP in his desktop app (owner 2026-11-15, «نمشي على الجسر المفتوح المصدر»). Never the official Figma connector (Starter plan: 20 calls a month, writes refused too), never Figma in a browser.
- He installed the bridge himself; his Figma token lives in his own user config, never in the repo.

## The Figma file

As recorded on 2026-11-22; re-check in Figma.

- File «Equipment Movement — UI», key `h8ZAUlsIzInbEiAURqdmcM`.
- Section pages: «المعدات», «الاقساط», «عروض الاسعار», «الدخوليات», «الاستعلام», «الاعدادات». Node ids did not change when the screens moved to them; find nodes by id, not by position.
- Page «الاساسيات»: the colour variables («الالوان»), the font variables («الخطوط», `font/semibold` holds «Bold» because the app gives a 600 the 700 face), the size variables («المقاسات») and the library section «مكتبة العناصر».
- Drawings made before 2026-11-15 use Noto Sans Arabic with Inter; some older screens still hold hand-drawn parts (history, not a model).

## Traps

- The skill is NOT in git (`.gitignore` ignores `.claude/`): it lives in the owner's checkout only.
- `lib.js` runs from a copy stored inside the Figma file (shared plugin data `emui` / `lib`): after editing `lib.js`, store it again in the file, as the skill says.
- The bridge works only while his app has the file open with the «Figma Desktop Bridge» plugin running; probe with `figma_get_status` first.
- The first font load of a session takes about ten seconds and the tool's default timeout is 5 s: pass a long `timeout` and load fonts in their own call (details in the skill).
- Symbol-only text nodes, RTL rows, fonts and every size: follow the skill.

## Designs approved here

- The inquiry answer of a unit in the workshop while its project visit stays open (2026-11-14) and the «اضافة زيارة كاملة» form (2026-11-15): both built; rules in `docs/features/movements.md`. Other approvals are recorded in their feature's file.

## Replaced

- The `/ui-kit` approval step for new designs (2026-11-14); `app/ui-kit/page.tsx` and its mockups remain as history.
- Every screen side by side on the page «الشاشات» (2026-11-14 to 2026-11-22): «الشاشات» stays as the default page only; do not leave new screens there.
- The bare 1280 frame without a sidebar (`screen()` in `lib.js`): kept only for the drawings made before 2026-11-23.
- The official connector `use_figma` as the drawing tool, and switching `font/arabic` back to `Noto Sans Arabic` before it edited text (until 2026-11-15).
