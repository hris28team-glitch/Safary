# نظام الحضور والانصراف الإلكتروني — شركة سفاري لحلول الاعمال (`Safary-Employees`)

نظام ويب آمن وخفيف لتسجيل حضور وانصراف الموظفين مع توثيق الموقع الجغرافي (GPS) ولوحة تحكم متكاملة للإدارة، مبني بـ **React + Vite + Express/Serverless + Supabase**.

## الروابط الرئيسية
- **صفحة تسجيل حضور الموظفين (Public Attendance URL):** `/attendance`
- **لوحة تحكم الإدارة (Admin Dashboard URL):** `/admin`

## متغيرات البيئة المطلوبة (Environment Variables)
اضبط المتغيرات التالية في بيئة التشغيل المحلية (`.env`) وفي إعدادات مشروع **Vercel -> Settings -> Environment Variables**:

- `SUPABASE_URL` (رابط مشروع Supabase، مثال: `https://<project-ref>.supabase.co`)
- `SUPABASE_PUBLISHABLE_KEY` (المفتاح العام القابل للنشر `sb_publishable_...` أو `anon`)
- `SUPABASE_SECRET_KEY` (المفتاح السري للخادم فقط — **لا تضعه أبداً ببادئة `VITE_` أو `NEXT_PUBLIC_`**)
- اختياري للتوافق: `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

## إعداد قاعدة البيانات (Supabase)
1. نفّذ ملف `supabase/migrations/001_initial_schema.sql` في **SQL Editor** داخل مشروع Supabase.
2. أنشئ حساب المسؤول (`hr.kmlco@gmail.com`) من **Authentication -> Users -> Add user** مع تفعيل **Auto Confirm User**.

## النشر على Vercel
1. تأكد أن **Framework Preset** هو `Vite`، و**Build Command** هو `npm run build`، و**Output Directory** هو `dist`.
2. يتضمن المشروع ملف `vercel.json` لتوجيه مسارات `/api/*` إلى دالة الخادم `/api/index.ts` وتوجيه جميع مسارات الواجهة (`/attendance` و`/admin`) إلى `index.html` لمنع أخطاء `404 NOT_FOUND`.
3. أضف متغيرات `SUPABASE_URL` و`SUPABASE_PUBLISHABLE_KEY` و`SUPABASE_SECRET_KEY` في Vercel ثم أعد النشر (**Redeploy**).

## الضوابط الأمنية الموثقة
- لا يتم تخزين أو كشف `SUPABASE_SECRET_KEY` في كود الواجهة الأمامية مطلقاً.
- جميع الجداول مفعّل عليها **Row Level Security (RLS)** دون أي وصول عام مجهول.
- يتم التحقق من صلاحيات الإدارة وتوقيت الخادم (`Africa/Cairo`) وحدود الطلبات (Rate Limiting) على الخادم.
- تُوثّق تعديلات الإدارة في سجل تدقيق غير قابل للتعديل (`audit_logs`).
