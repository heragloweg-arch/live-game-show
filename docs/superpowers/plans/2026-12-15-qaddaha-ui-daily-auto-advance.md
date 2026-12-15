# Qaddaha UI + Daily Auto-Advance Implementation Plan

**Goal:** اعتماد اتجاه Aurora/Glass بصريًا فوق مكونات قدها الحالية، وجعل التحدي اليومي ينتقل تلقائيًا بعد تثبيت نتيجة كل سؤال من الخادم دون المساس بمنطق اللعب أو RPCs.

**Architecture:** نحتفظ بالـrouting والخدمات ومكونات الإجابة الموحدة الحالية. نستخدم طبقة CSS الحالية (`ScreenShell`, `daily-shell`, `result-glow`) كأساس للاتجاه الجديد بدل نسخ حزمة تجريبية فوق `src`. الانتقال لا يبدأ إلا بعد نجاح `submitDailyPackSlot` وتعيين `result`، مع بقاء الخادم مصدر الحقيقة.

**Tech Stack:** React + TypeScript + Tailwind/CSS الحالي + Supabase Edge Functions/RPCs الحالية.

**Spec:** موافقة المالك على دمج التصميم تدريجيًا، وإجراء الانتقال التلقائي بعد ظهور نتيجة كل سؤال في Daily والنظام الموحد.

## Global Constraints

- العمل على `main` فقط، دون إنشاء فروع أو force-push.
- لا استبدال `src` بالكامل بحزمة `qaddaha-ui.zip`.
- لا بيانات تجريبية أو نقاط محلية أو انتقال محلي يتجاوز الخادم.
- `FLAGS.enableLocalDemo=false` في الإنتاج.
- الحفاظ على العربية وRTL وtouch targets لا تقل عن 44px.
- إبقاء قرار المشروع `NO-GO` حتى إغلاق الأدلة الخارجية؛ تحسين UI لا يساوي Store Ready.

## Review Focus

- نتيجة صحيحة: تظهر النتيجة ثم ينتقل Daily تلقائيًا إلى المحطة التالية دون زر متابعة.
- نتيجة خاطئة: تظهر النتيجة ثم تنتقل بنفس السلوك، دون إعادة إرسال أو تخطي RPC.
- المحطة الأخيرة: لا يحدث انتقال خارج حدود الحزمة، وتظهر مكافأة الإكمال فقط.
- الضغط على محطة أخرى أثناء النتيجة: لا يقطع الانتقال ولا يغيّر السؤال النشط.
- فشل الشبكة/RPC: لا ينتقل السؤال ولا تُسجل نتيجة وهمية، وتبقى رسالة الخطأ قابلة لإعادة المحاولة.

### Task 1: Daily result auto-advance

**Files:**
- Modify: `src/screens/play/DailyChallengeScreen.tsx`
- Test: `scripts/production-gate.test.mjs` أو اختبار مكوّن مناسب إذا كان موجودًا

**Interfaces:**
- Consumes: `submitDailyPackSlot`, `DailyPackState`, `result`, `packComplete`.
- Produces: انتقال تلقائي موحد بعد النتيجة الصحيحة والخاطئة، مع حظر مقود المحطات أثناء الانتقال.

- [ ] أضف ثابتًا واضحًا لمدة عرض النتيجة، واستخدم effect واحدًا ينتقل عند `result && !packComplete` إذا كانت هناك محطة لاحقة.
- [ ] أزل زر «متابعة إلى المحطة التالية» من مسار النتيجة، واستبدله برسالة عربية تفيد بالانتقال التلقائي.
- [ ] عطّل أزرار المحطات أثناء `submitting` أو أثناء وجود `result` حتى لا يتعارض تغيير `activeSlot` مع المؤثر والانتقال.
- [ ] اترك مسار `packComplete` دون انتقال، مع إبقاء CTA المكافأة.
- [ ] عند خطأ RPC، لا تعيّن `result` ولا تغيّر `activeSlot`؛ اعرض الخطأ كما هو.
- [ ] شغّل typecheck/lint/tests/production-gates/verify:e2e-log/build/git diff --check.

### Task 2: Visual integration without replacement

**Files:**
- Inspect/modify only as needed: `src/components/layout/ScreenShell.tsx`, `src/styles/index.css`, `src/screens/auth/AuthScreen.tsx`, `src/screens/play/DailyChallengeScreen.tsx`

**Interfaces:**
- Consumes: existing logo asset, existing routing, existing auth/game services.
- Produces: shared Aurora/Glass visual language without new demo routes or fake data.

- [ ] Reuse existing tokens/classes before adding CSS; do not import the demo `App.tsx` or demo screens.
- [ ] Add only scoped classes/states required for the approved visual direction.
- [ ] Preserve all existing API calls, route contracts, and server-owned state.
- [ ] Verify responsive RTL layout and reduced-motion behavior.

### Task 3: Evidence and documentation

**Files:**
- Modify: `docs/LAUNCH_STATUS.md`

- [ ] Record the commit, changed files, local gates, and the fact that external E2E remains `BLOCKED_EXTERNAL`.
- [ ] Do not record PASS for live Daily/Solo/rooms without field evidence.
- [ ] Commit on `main` with a focused `fix:` or `feat:` message and push without force.
