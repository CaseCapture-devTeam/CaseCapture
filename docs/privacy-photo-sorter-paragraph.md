# Privacy page: the "Photo sorting" paragraph

Paste the English text into Settings → Legal, and the Arabic text into its Arabic version.
It sits right after the paragraph about "Problem reports" (or, if that paragraph is not there, right after the sentence that says patient data stays on the dentist's
device and their own Google Drive).

In the app the switch is **Settings → Data → Privacy → "Help improve photo sorting"** (on by default, next to the problem-reports switch). The one sentence for the project
rules is rule 7 of `CLAUDE.md` (the sixth stated way).

## English

**Photo sorting.** When you add photos, the app sorts them for you (face, inside the mouth, X-ray) **on your own device**: the pictures never leave it for this. When you
choose or change where a photo goes, the app can also send our shared sorter **a short numeric fingerprint of the photo** (64 numbers made on your device by a small model:
it is not the picture and **cannot be turned back into a picture**), **the kind** of photo you chose (for example "face" or "X-ray"), **your specialty** and whether the
sorter was right or you corrected it. That is all. We **never** receive the photo, its file name, a patient's name, a case, a date, a note or any other text, and our server
refuses anything else. From everybody's fingerprints we build, once a day, a small shared model (a few typical fingerprints per kind) that every device downloads, so the
sorter gets better for every dentist. Fingerprints are kept **one year**, and they are **deleted at once if you delete your account**. You can **turn this off at any
time** in Settings → Data → Privacy; when it is off nothing is sent, and the sorter still learns from your choices on your own devices.

## العربية

**ترتيب الصور.** عندما تضيف صورًا يرتّبها التطبيق لك (وجه، داخل الفم، أشعة) **على جهازك أنت**: ولا تغادر الصور جهازك لهذا الغرض. وعندما تختار أو تغيّر مكان صورة، يمكن
للتطبيق أن يرسل إلى المُصنِّف المشترك لدينا **بصمة رقمية قصيرة للصورة** (٦٤ رقمًا يصنعها على جهازك نموذج صغير: وهي ليست الصورة و**لا يمكن تحويلها إلى صورة**)،
و**نوع** الصورة الذي اخترته (مثل «وجه» أو «أشعة»)، و**تخصصك**، وهل كان المُصنِّف مصيبًا أم صحّحته أنت. هذا كل شيء. نحن **لا** نستلم أبدًا الصورة ولا اسم ملفها ولا اسم
مريض ولا حالة ولا تاريخًا ولا ملاحظة ولا أي نص آخر، ويرفض خادمنا أي شيء غير ذلك. ومن بصمات الجميع نبني مرة في اليوم نموذجًا مشتركًا صغيرًا (بضع بصمات نموذجية لكل
نوع) تنزّله كل الأجهزة، فيتحسّن المُصنِّف لدى كل طبيب. تُحفظ البصمات **سنة واحدة**، و**تُحذف فورًا إذا حذفت حسابك**. يمكنك **إيقاف ذلك في أي وقت** من الإعدادات ← البيانات ←
الخصوصية؛ وعند إيقافه لا يُرسل شيء، ويظل المُصنِّف يتعلم من اختياراتك على أجهزتك أنت.
