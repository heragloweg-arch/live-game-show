# Red Team Closeout Implementation Plan

> تنفيذ على `main` فقط؛ لا إعلان جاهزية دون دليل حي.

**Goal:** إغلاق فجوات Red Team القابلة للإصلاح، ثم إنتاج أدلة منفصلة للنشر والتزامن والأداء وE2E.

**Architecture:** يبقى Supabase/Postgres مصدر الحقيقة للرصيد والنتائج والجولات. تُنقل انتقالات الغرف الحساسة إلى RPCs ذرية، ويُستخدم outbox مع worker قابل للتشغيل والـdead-letter للتحليلات/الإشعارات فقط. لا تتم إضافة sharding أو microservices أو eventual consistency لمسار اللعب.

**Tech Stack:** React/Vite/TS، Supabase Postgres/Edge Functions، Railway static server، Node test/load scripts.

**Spec:** `docs/RED-TEAM-SECURITY-SCALABILITY-REPORT.md`

## Global Constraints

- `main` فقط، دون force-push أو فروع جديدة.
- المشروع Supabase الوحيد: `jwhrbadnirwjyinplbmn`.
- لا أسرار في Git أو السجلات.
- كل reward/result/round/entitlement يبقى ذريًا وخادميًا.
- لا إعلان Store Ready أو Launch Ready قبل checklist والأدلة الخارجية.

## Review Focus

- فشل منتصف انتقال الغرفة لا يترك status أو round ناقصًا: اختبار transaction/idempotency.
- replay/concurrency للمكافآت والانضمام والبطولة: اختبار ضغط حقيقي مع حسابات Staging.
- live source drift: fingerprint ومقارنة كل الملفات المشتركة بعد النشر.
- outbox retry/backoff/dead-letter: اختبار فشل consumer واستعادة الخدمة.
- حدود الأداء: p95/429/5xx وLCP/INP/CLS موثقة بنفس ظروف القياس.

### P0

- [ ] نشر ومقارنة `tournament` و`google-play-rtdn`.
- [ ] إصلاح Railway والتحقق من `/ready` و`/build-info.json`.
- [ ] تشغيل rate-limit cleanup بجدولة موثقة.
- [ ] تدقيق وإكمال room transition RPCs.
- [ ] concurrency/E2E حقيقي أو توثيق BLOCKED_EXTERNAL بدليل السبب.
- [ ] Advisors وتصنيف High/Critical وإغلاق القابل للإصلاح.

### P1

- [ ] consumer outbox فعلي مع retry/backoff/dead-letter.
- [ ] dashboard/metrics/alerts.
- [ ] provider smoke tests وrate-limit cleanup monitoring.
- [ ] load test 50/250 وقياس p95/429/5xx.
- [ ] LiveKit smoke/cost evidence.

### P2

- [ ] load 1000.
- [ ] Lighthouse/RUM/traces.
- [ ] EXPLAIN ANALYZE حي.
- [ ] قرار read replica/partitioning مبني على القياس فقط.
