# Auth Aurora Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** تحويل شاشة تسجيل الدخول الحالية إلى واجهة عربية مستوحاة من Aurora المرجعية مع الحفاظ على المصادقة والـRouter والخدمات كما هي.

**Architecture:** تعديل `AuthScreen.tsx` للعرض واللغة فقط، وتعديل قواعد `.auth-*` في `src/styles/index.css` لإضافة طبقات Aurora خفيفة، بطاقة زجاجية، حالات التركيز والضغط، وتجاوب Android. لا يتم إدخال App أو Router أو بيانات أسئلة أو نقاط من الحزمة المرجعية.

**Tech Stack:** React + TypeScript + React Router + Framer Motion + CSS + q-btn/q-card/q-field.

**Spec:** `/home/ubuntu/upload/pasted_content.txt` والصورة المرجعية `/home/ubuntu/projects/qaddaha-0abb1b7a/Screenshot_٢٠٢٦١٢١٤-٢٣٣٢٣٨.png`.

## Global Constraints

- الحفاظ على `signInOrCreateWithPassword` و`signInWithGoogle` و`navigate` دون تغيير سلوكي.
- عدم إضافة بيانات تجريبية أو نظام تنقل جديد.
- العربية الفصحى المبسطة واتجاه RTL.
- كل عنصر لمس لا يقل عن 44×44px.
- دعم `prefers-reduced-motion` وعدم تشغيل حركة خلفية ثقيلة.
- إبقاء q-btn/q-card/q-field فقط لنظام الأزرار والحقول.

## Review Focus

- شاشة Android الصغيرة: لا قص أفقي ولا اختفاء للزر أو الحقول.
- لوحة المفاتيح: البطاقة قابلة للتمرير ولا تغطيها لوحة المفاتيح.
- RTL: اتجاه العناوين، الأيقونات، زر إظهار كلمة المرور، وحقول البريد.
- حالات التحميل والخطأ والتأكيد: `aria-live` ورسائل عربية واضحة.
- reduced motion: إيقاف الحركة دون فقدان التباين أو التسلسل البصري.

### Task 1: Auth screen copy and semantic structure

**Files:**
- Modify: `src/screens/auth/AuthScreen.tsx`

- [ ] الإبقاء على handlers والمصادقة الحالية وتحديث النصوص والـaria labels فقط.
- [ ] إضافة طبقات زخرفية معنونة `aria-hidden` و`aria-live` لرسائل الخطأ والنجاح.
- [ ] إضافة تلميح بصري عربي واضح للهوية وCTA الأساسي دون إضافة حقول جديدة إلزامية.

### Task 2: Aurora visual layer

**Files:**
- Modify: `src/styles/index.css`

- [ ] إعادة تنسيق `.auth-page` و`.auth-card` و`.auth-brand` و`.auth-input` وفق لوحة Aurora الداكنة مع لمسات تركواز/بنفسجي وهوية قدها.
- [ ] إضافة `.auth-ambient-*` وطبقات grid/noise خفيفة CSS-only، مع تعطيل الحركة في reduced motion.
- [ ] ضبط المقاسات للشاشات الصغيرة وsafe-area ولوحة المفاتيح.
- [ ] الحفاظ على `.q-btn` و`.q-field` وعدم إعادة تعريف الكلاسات القديمة.

### Task 3: Verification

**Files:**
- Test: existing project gates

- [ ] تشغيل `npm run typecheck`.
- [ ] تشغيل `npm run lint`.
- [ ] تشغيل `npm test -- --run`.
- [ ] تشغيل `npm run test:production-gates`.
- [ ] تشغيل `npm run build`.
- [ ] فحص `git diff --check` وفحص عدم وجود `btn-primary|btn-secondary|btn-ghost|input-field` في `src`.
