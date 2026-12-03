# README install guide: checks (03/12/2026)

## APK v1.0.0 on the emulator

The file installed on the emulator (`app.moomoo`, versionName 1.0.0, release build) has the same SHA-256 as the Release asset `MooMoo-v1.0.0.apk` (10,820,848 bytes):

```
dc15e056c2470e64e3b9cd163923a8f2a5108aac9791f16030a9f014eef7be5d
```

Render API on 03/12: `GET https://moomoo-api.onrender.com/api/health`

```json
{ "ok": true, "region": "ap-southeast-1", "database": true, "storage": "cloudinary", "ai": "openai" }
```

## Local API with real Cloudinary storage

Followed the "Chạy với ảnh thật trên Cloudinary" steps on a fresh checkout of `main`: `pnpm local:setup`, `pnpm --filter api db:migrate`, `.env.local` with `STORAGE_DRIVER=cloudinary` and a real `CLOUDINARY_URL` (AI left on `mock` to avoid cost), `npx dotenv -e .env.local -- npx next dev -p 3050`.

A script registered a throwaway user, created a group and plan, uploaded a real Highlands menu photo (multipart `image` field to `POST /api/plans/{planId}/menu-images`) and read it back through the API:

```
health {"ok":true,"region":"ap-southeast-1","database":true,"storage":"cloudinary","ai":"mock"}
upload {"imageId":"1d8652b8-…","contentUrl":"/api/plans/a836f380-…/menu-images/1d8652b8-…"}
read back 200 image/jpeg 313473 bytes; same as sent: true
```

No `apps/api/.uploads/` folder was created, so the bytes came from Cloudinary, not local disk.
