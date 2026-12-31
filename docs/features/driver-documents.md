# Driver documents

Current state on 2026-12-29. Drivers' own fields: `AGENTS.md`. Write a new decision under its section and correct the lines it changes; do not append a dated paragraph.

## Summary

- Built on 2026-12-29 (migration 0309 and the card), not applied and not pushed when this was written.
- A simpler form of the equipment documents (`docs/features/equipment-documents.md`): no expiry date, no required / missing state, nothing on the drivers list.

## Owner decisions

- 2026-12-29, «نبغى نضيف مستندات للسائقين، صورة الهوية صورة الرخصة مبدئيا هذي لين اعطيك زيادة»: two kinds for now, more will come. So the kinds are rows of a small table, not constants of the code.
- 2026-12-31, «مستندات العملاء والموردين والسائقين وملف الحوالة زيدها الى 20 ميقا»: 20 MB a file (10 MB before; migration 0313, APPLIED on production 2026-12-31 on the owner's «جرب وطبق» after a rolled-back rehearsal; its screens are live since 2026-12-31 (owner «ارفع الحين»)).
- One current file per driver and kind; a new file replaces the older one, as for the equipment documents.

## Decided while building, the owner has not confirmed

- Who sees and who changes (Keys, below).
- Images or PDF, although the kinds are named «صورة».
- Replacing asks first, because the older file is deleted for good.
- Deleting a driver deletes the rows of his documents (cascade), not their files (Open, below).

## Database (0309)

- `driver_document_kinds`: `key`, `name_ar`, `name_en`, `position`; seeded `identity` «صورة الهوية» and `licence` «صورة الرخصة». Every signed-in user reads it; no client write. A new kind is one INSERT in a new migration, and the card shows it with no code change. The descriptions of the view key name the two kinds: update them with it.
- `driver_documents`: one row per stored file (`driver_id` CASCADE, `kind_id` RESTRICT, `storage_path`, `file_name`, `mime_type`, `size_bytes`, `uploaded_by`, `created_at`, `updated_at`). SELECT with the view key, INSERT and DELETE with the manage key, no UPDATE at all. The trigger `enforce_driver_document_row` sets the uploader and the time and checks the path.
- "One file per kind" is the replace order of the client, not a unique constraint: the constraint would refuse the new file while the old one is still stored. The newest by `(created_at, id)` is the current one, so an older row left behind is never shown.
- Private bucket `driver-documents`, 20 MB with 0313 (10 MB of 0309 before it; in the bucket and in `driver_documents_size_bytes_check`), PDF / JPEG / PNG / WEBP, objects at `<driver id>/<uuid>.<ext>` (no name or number in a path). Upload: manage key and an existing driver. Read: view key and a row that stores the path, or the manage key. Delete: manage key and no row that stores the path. No UPDATE policy.

## Keys

| Key | Requires | Granted by 0309 |
| --- | --- | --- |
| `drivers.documents.view` | `drivers.read` | `admin`, and every role that held `drivers.read` at that moment |
| `drivers.documents.manage` | `drivers.documents.view` | `admin`, and every role that held `drivers.read` and `drivers.edit` at that moment |

The grants are a copy made once: a role that gets `drivers.read` later is given these keys on the roles page.

## Screen

- `DriverDocumentsCard` (`src/components/drivers/`) in the driver's details dialog (`DriverDetailDialog`, `/drivers?driver=<id>`), between the facts and the related equipment. Not drawn without the view key.
- One row per kind: a small uncropped preview (an icon for a PDF), the file name and size, «عرض», and with the manage key «رفع ملف» / «استبدال» and delete. An image opens in the Lightbox, a PDF in a new tab, through a five-minute signed link.
- A failed read shows its error with a retry, never an empty card.

## Data layer

- `src/lib/driverDocuments.ts` (rules, error mapping), `src/lib/driverDocumentsData.ts` (reads and writes).
- Replace: upload the file, insert its row, delete the older rows of the kind, then their files. A refused row removes the file just uploaded. A failed removal keeps the new file and shows «وتعذر حذف الملف القديم».
- Delete takes the shown file and any older one left behind, never a newer one uploaded meanwhile.
- Storage answers a removal its policy refused with no error and fewer files, so the answer is counted.

## Rollout

1. Apply 0309. 2. Deploy the screen. Before 0309 nobody holds the view key, so the card is not drawn; an open page needs a reload after it.

The second site needs 0309 in its own database. The card follows the drivers page there; it has no name in `src/lib/siteSections.ts`.

## Open

- Files of a deleted driver stay in the bucket (the cascade is in the database only), reachable only with the manage key. They are the objects of `driver-documents` whose name is in no `driver_documents.storage_path`.
- The daily backup copies every bucket to the company's Google Drive and never deletes there (`docs/features/integrations.md`), so ID and licence images are copied too, and a replaced or deleted one stays in the backup.
- No settings page for the kinds.

## Tests

`tests/driverDocuments0309.test.cjs`: the migration, the file rules, the replace and delete order against a Supabase double, the card and the copy.
