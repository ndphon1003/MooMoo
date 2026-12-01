# Menu Management (MN-01–04)

Backend only. All API paths below are relative to `/api/plans/{planId}`. Send
`Authorization: Bearer <accessToken>` to MooMoo endpoints. Only active group members can read;
writes also require an ACTIVE plan. Any active member may add/edit menus; only the uploader can
PUT local image bytes. No database migrations are added.
All nine HTTP methods validate JWT signatures and expiry before accessing the service. Responses
are private/no-store, including failures. Never paste credentials into shared menu text or images.

| Method | Path                           | Request / response                                                                                                              |
| ------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| GET    | /menus                         | `{ menus, images }`, newest menus first; includes unavailable items and failed extraction attempts                              |
| POST   | /menu-images                   | JSON upload intent (presigned PUT) or multipart file field `image` (direct upload); see below                                   |
| PUT    | /menu-images/{imageId}         | Local only: raw image bytes (not multipart). JWT required; use returned URL and headers                                         |
| GET    | /menu-images/{imageId}         | Protected image bytes; 404 until uploaded                                                                                       |
| POST   | /menus/extract                 | `{ imageIds: string[], merchantName? }`; 201 `{ menu, imageIds, provider }`                                                     |
| POST   | /menus/text                    | `{ rawText, merchantName? }`; `{ menu, errors: [{ line, text, reason }] }` (201 if saved, 200 with null menu if no valid lines) |
| POST   | /menus/{menuId}/items          | New item; 201 item                                                                                                              |
| PATCH  | /menus/{menuId}/items/{itemId} | Partial item update; updated item                                                                                               |
| DELETE | /menus/{menuId}/items/{itemId} | Soft remove; updated item with `isAvailable:false`                                                                              |
| POST   | /menus/{menuId}/replace-text   | `{rawText, expectedUpdatedAt}`; replace the whole menu only if all lines are valid                                              |
| POST   | /menus/{menuId}/replace-image  | `{imageIds, expectedUpdatedAt}`; read replacement photos and atomically replace the menu                                        |

Replacement keeps historical catalog rows for confirmed orders and makes them unavailable for new orders.
Affected ready drafts are marked pending for regeneration. Concurrent updates return 409; a failed image
read or invalid text leaves the existing menu unchanged. New photo extractions record `sourceImageIds` on
the menu. Older plan photos cannot be reliably attributed to individual menus and remain listed at plan level.

## Quick upload (multipart/form-data)

Send `POST /api/plans/{planId}/menu-images` with Bearer JWT and one form-data file field named
`image`. Postman: Body → form-data → `image` (File) → select the image. Do not manually set the
Content-Type boundary. Backend calculates SHA-256, validates the file and stores it using the
configured local or private S3 driver. Response: `201 { imageId, contentUrl }` (no signed URL or
credentials). Upload one JPEG, PNG or WebP at a time, at most 3.5 MB per image. For multiple
images, repeat the upload and send their IDs to `/menus/extract` as JSON. The same 20-image cap
per plan applies. This route requires active membership and an active plan.

The original JSON upload-intent and presigned PUT contract remains available for mobile clients.

## Upload and extract (presigned / binary PUT)

1. Encode a JPEG, PNG or WebP image up to 3.5 MB. Compute SHA-256 of the **exact** bytes.
2. POST upload intent; a plan-scoped image ID and key are reserved. At most 20 image rows per plan.
   When full, reservations older than one hour are reclaimed only if storage confirms the object
   does not exist. Existing objects and unknown storage state are retained. Use a consistent
   storage driver/bucket for a plan; switching drivers without migrating objects is unsupported.
3. PUT the same bytes with the returned headers within five minutes. Relative URLs are local MooMoo
   API paths (include JWT); absolute S3 URLs are presigned (**do not send JWT to S3**).
   Content-Length must match the bytes; HTTP clients normally calculate it. A signed URL is a temporary
   upload capability, not a reusable AWS secret key. Do not log, cache, share, or persist signed URLs;
   redact query strings and Authorization in HTTP logs. S3 may include temporary signing metadata.
4. GET content URL (optional verification) or POST extract with 1–5 existing IDs from the same plan.
   Storage verifies byte length, checksum and file signature. A missing upload returns 404.
5. Extraction creates a PROCESSING menu, then READY or FAILED. Retry with the same image IDs;
   a new menu is created for each attempt. At most one running extraction, 20 READY image menus,
   and 20 attempts per rolling 24 hours per plan (including failures). Failed attempts older than
   24 hours no longer consume the retry budget; history is retained. Exhaustion returns HTTP 429
   for the rolling attempt limit. Stale PROCESSING attempts are marked FAILED after five minutes.
6. Use GET /menus to retrieve saved items and edit before generating an order. Existing schema
   links images to the plan, not individual menus; extraction returns source IDs but does not
   persist a per-menu image mapping. Mobile should select the desired ready menu explicitly.

Every returned menu includes `itemCount` (integer), equal to `items.length`, in GET /menus,
POST /menus/extract and POST /menus/text (when a menu is saved). It counts all returned menu
items, including unavailable/soft-removed items, but does not count options. To count only
orderable items, filter by `isAvailable`. No extra database column is required.

The database stores integer VND as BIGINT; JSON responses encode money as decimal strings.
Input example (numbers are integer VND):

```json
{
  "name": "Trà sữa",
  "description": null,
  "basePrice": 35000,
  "options": [
    { "optionType": "SIZE", "name": "L", "additionalPrice": 10000 },
    { "optionType": "TOPPING", "name": "Trân châu", "additionalPrice": 5000 }
  ]
}
```

Manual input accepts one `Tên món - giá` per line, e.g. `Trà sữa - 35k`,
`Cà phê - 35.000đ`, or `Nước - 35000`. Empty lines are ignored, invalid lines are
returned without inventing data; valid rows are saved. Maximum 100 valid items and 20,000 characters.

PATCH accepts name, description, basePrice, isAvailable, options. Options are a full replacement
of the active set if included, otherwise unchanged. Existing option IDs are retained for matching
type/normalized name (case-insensitive), preferring active IDs over historical disabled duplicates.
Only active options must be unique. Removed options are disabled. Item mutations also update the
parent menu timestamp so plan activity reflects edits. A base price change reprices existing DRAFT lines by
the difference, preserving selected-option surcharges; confirmed/superseded orders are unchanged.
Replacing options while a draft has selected options returns 409 until those selections can be
rebuilt; disabling a referenced item or replacing options marks the draft order PENDING for
regeneration. Order module integration is still required. DELETE never hard-deletes financial references.

## Configuration

Local: `STORAGE_DRIVER=local` (files under apps/api/.uploads when running Next.js), `AI_PROVIDER=mock`.
The mock returns synthetic items, **not** OCR results. S3: `STORAGE_DRIVER=s3`, private `S3_BUCKET`,
`AI_PROVIDER=bedrock`, `APP_REGION=ap-southeast-1`, and optionally
`BEDROCK_MODEL_ID=global.amazon.nova-2-lite-v1:0`. Cloudinary instead of S3: `STORAGE_DRIVER=cloudinary` and
`CLOUDINARY_URL=cloudinary://<api_key>:<api_secret>@<cloud_name>` (optional `CLOUDINARY_FOLDER`, default `moomoo`).
Images are private raw assets; the app uploads to the API, which forwards them, and every read checks the sha256. AWS SDK uses the server's default
credential chain (or `AWS_BEARER_TOKEN_BEDROCK` for a Bedrock API key; on Render, set it in the service environment). Never configure AWS credentials on mobile.

OpenAI: `AI_PROVIDER=openai`, `OPENAI_API_KEY` (API process only) and optionally `OPENAI_MODEL`
(default `gpt-4.1-mini`). The same prompt, forced `read_menu` function call and Zod validation apply;
images are sent inline as data URLs with `store: false`.

Nova 2 Lite is invoked using Converse with forced tool calling and Zod validation (not native
Bedrock structured output). The versioned system prompt in `prompt.ts` defines image traversal,
Vietnamese naming, printed price units, combo handling, size surcharges, topping scope, exact
JSON fields/types and a final self-check. Combo banners and sets with visible names and prices
must be included as separate items, with printed components in descriptions and size surcharges
calculated from combo prices. Its illustrative tool payload is validated by unit tests.
The prompt reduces avoidable format errors but does not guarantee complete or correct extraction. Failed/incomplete or unreadable output returns an error; no mock
fallback in AWS mode. The AI prefers Vietnamese labels printed on the menu, otherwise translates
only unambiguous generic names. It preserves the original printed label in description when translated,
keeps brands and ambiguous names unchanged, and never invents ingredients or prices. Names,
descriptions and options are normalized to Unicode NFC and single spaces across AI and manual
entry/edit; accents and original capitalization are preserved. Calls allow up to 10,000 output
tokens and have a 60-second inference deadline with no automatic retry. The route declares a
90-second duration to allow for storage and database work; actual hosting limits may be shorter.
Longer responses may increase latency and cost. Failure diagnostics log stop reason, token usage,
tool count or bounded schema issue codes/paths, never raw output, images, credentials or AWS errors.
AI output may normalize exact integer strings to numbers and missing nullable descriptions or
merchant names to null before strict validation. Missing prices or options, ambiguous currency
strings and invalid option prices are still rejected; public request validation is unchanged.
Menu database transactions use a 5-second acquisition wait and 20-second execution timeout.
Extraction performs inference outside the transaction and bulk-inserts items and options with
preassigned item IDs; the READY transition and all writes commit atomically. A P2028 transaction
failure returns 503 with a safe phase diagnostic. No automatic inference retry is performed.
The plan cap is not a public edge rate limit.
The three real fixture menus and expected outputs in #11 are still needed to assess the ≥90%
extraction acceptance criterion. Real S3 PUT and the new forced-tool extraction path must be tested in the Sandbox. Text inference
and one image in Playground have worked with Nova 2 Lite, but this is not a backend acceptance test.
Expired missing upload reservations can be reclaimed on the next upload at capacity. This does
not delete storage objects; an extremely late S3 upload after reclamation may leave an orphan
until the bucket lifecycle expires it. No live AWS/DB changes are made by the code review itself.

Run `pnpm check` and the normal CI workflow. DB integration tests run in CI on its disposable
database; for local tests opt in with `RUN_MENU_DB_TESTS=true` on a disposable migrated local
database named moomoo or moomoo_menu_test. They create synthetic rows and leave them in that
disposable database (wallet triggers intentionally prevent hard-deleting users).
