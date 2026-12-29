# The branch `takween`: the second company's fixed version

Current state (2026-12-29). This file and the differences below exist on the branch `takween` only.

## What it is

- The same program serves «تكوين» with its own database and domain. Its site is deployed from this branch, a fixed version that moves only when the owner says so.
- The hidden sections are not part of the branch: they follow the site setting `NEXT_PUBLIC_HIDDEN_SECTIONS` (`src/lib/siteSections.ts`), and the logo and colours follow `src/lib/siteBrand.ts`, both the same code as `main`.

## How it differs from `main`

Owner 2026-12-29, «شيل اي ارتباط بالعزاني او F او B ماعدا الي في الشركات»: a unit is Takween's own (`takween`, «تكوين») or a supplier's (`external_supplier`, «مالك اخر»). This replaces the owner lists, the code prefixes and the owned rule under «Equipment ownership» of `AGENTS.md` on this branch. Client companies are data and are untouched; the database CHECK still allows the five values.

| Difference | Defined in |
| --- | --- |
| Owned = `takween`; a code starting with TK suggests «تكوين», any other «مالك اخر» | `src/lib/equipmentOwnership.ts`, `isOwnedOwner` in `src/lib/adminHomeStats.ts` |
| The home counts Takween's fleet where `main` counts Al-Azani (or Al-Azani, F and B); suppliers stay out wherever `main` leaves them out | the owner constants of `src/lib/adminHomeStats.ts`; `STRIP_OWNER` in `KpiStrip.tsx`; the first owner of `AvailableCard`, `WorkshopCard`, `WorkshopPurposeCard`; `AttentionSection.tsx` (the item keeps the id `available_alazani`) |
| A new unit starts as «تكوين» | `EMPTY_EQUIPMENT_FORM` in `src/lib/equipmentForm.ts` |
| Owner choices | `EquipmentFormCards.tsx`, `EquipmentStep.tsx`, `LIST_OWNERS` in `equipmentListState.ts`, `DOCUMENT_OWNERS` in `src/lib/equipmentDocumentList.ts`, the equipment and log filters in `src/lib/listConfigs.ts`, the visits filter in `src/lib/visitsList.ts` |
| «مسؤول المعدات» opens the equipment and the documents lists on `takween` | `EQUIPMENT_OFFICER_OWNERS` in `equipmentListState.ts` |
| Import: only the names of the two owners, a blank owner is `takween`, the sample row is a Takween unit | `src/lib/excel.ts` |
| Takween's units read «تكوين», not the registered company name | `ownershipBadge`, `src/lib/exportFields.ts`, `src/lib/equipmentUpdateExcel.ts`, `src/screens/EquipmentDetail.tsx` |
| Texts: new keys ending in `Takween` beside `main`'s, which stay unused | `src/i18n/translations.ts` |

`tests/takweenOwners.test.cjs` pins the rule. The label maps still know the other owners, so they stay as on `main`; no list offers them.

## How it is updated

1. On the owner's word only, merge `main` into `takween`. Never merge `takween` into `main`.
2. In a conflict keep this branch's owner values. Look for a new owner list, default or text in what came in; `tests/takweenOwners.test.cjs` covers only the known places.
3. Apply the new migrations to Takween's database in their order, before deploying the screens that need them.
4. Run typecheck, lint and tests.

## Open database points

Nothing on this branch changes the database. These still assume the first company:

- `quick_create_workshop_equipment` (latest in 0156) creates the unit as `alazani`: a unit added from the workshop form is then missing from the home's figures and from every owner filter.
- The column default of `equipment.ownership_status` is `alazani` (0006), used by any insert that names no owner.
- The entry triggers and card functions (0252, 0267) treat only `alazani` as owned, so an entry of a Takween unit makes a supplier card. It is not visible while purchasing and sales are hidden.
