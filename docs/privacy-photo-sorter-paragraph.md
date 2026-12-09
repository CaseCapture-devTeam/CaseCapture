# Privacy page: the "Photo sorting" paragraph

Paste the English text into Settings → Legal, and the Arabic text into its Arabic version.
It sits right after the paragraph about "Problem reports" (or, if that paragraph is not there, right after the sentence that says patient data stays on the dentist's
device and their own Google Drive).

In the app the switch is **Settings → Data → Privacy → "Help improve photo sorting"** (on by default, next to the problem-reports switch). The one sentence for the project
rules is rule 7 of `CLAUDE.md` (the sixth stated way).

## English

**Photo sorting.** When you add photos, the app sorts them for you (face, inside the mouth, X-ray) **on your own device**: the pictures never leave it for this. When you
choose or change where a photo goes, and when you export a case whose photos you left where the sorter put them, the app can also send our shared sorter **a short numeric
fingerprint of the photo** (64 numbers made on your device by a small model: it is not the picture and **cannot be turned back into a picture**), **a few more numbers
about the photo** (21 numbers: how much of it is skin, mouth, teeth, dark or gray, how sharp it is, its shape, whether a camera made the file, and whether a face was found,
how sure and how big, but never where), **the kind** of photo (for example "face" or "X-ray"), **your specialty** and whether the sorter was right or you corrected it.
That is all. We **never** receive the photo, its file name, a patient's name, a case, a date, a note or any other text, and our server refuses anything else. From
everybody's numbers we train, every night, a small shared sorter that every device downloads, so the sorter gets better for every dentist. A kind of photo is sorted by it
only after it was taught by many dentists and passed an accuracy test on dentists it never learned from. The numbers are kept **one year**, and they are **deleted at once if
you delete your account**. You can **turn this off at any time** in Settings → Data → Privacy; when it is off nothing is sent, and the sorter still learns from your choices
on your own devices.

## العربية

**ترتيب الصور.** عندما تضيف صورا يرتبها التطبيق لك (وجه، داخل الفم، أشعة) **على جهازك أنت**: ولا تغادر الصور جهازك لهذا الغرض. وعندما تختار أو تغير مكان صورة، وعندما
تصدر حالة تركت صورها حيث رتبها التطبيق، يمكن للتطبيق أن يرسل إلى المصنف المشترك لدينا **بصمة رقمية قصيرة للصورة** (٦٤ رقما يصنعها على جهازك نموذج صغير: وهي ليست
الصورة و**لا يمكن تحويلها إلى صورة**)، و**بعض الأرقام الإضافية عن الصورة** (٢١ رقما: نسبة الجلد والفم والأسنان والأجزاء الداكنة أو الرمادية، ووضوحها، وشكلها، وهل صنع
الملف كاميرا، وهل ظهر وجه ومدى الثقة وحجمه، دون مكانه أبدا)، و**نوع** الصورة (مثل «وجه» أو «أشعة»)، و**تخصصك**، وهل كان المصنف مصيبا أم صححته أنت. هذا كل شيء.
نحن **لا** نستلم أبدا الصورة ولا اسم ملفها ولا اسم مريض ولا حالة ولا تاريخا ولا ملاحظة ولا أي نص آخر، ويرفض خادمنا أي شيء غير ذلك. ومن أرقام الجميع ندرب كل ليلة
مصنفا مشتركا صغيرا تنزله كل الأجهزة، فيتحسن المصنف لدى كل طبيب. ولا يرتب نوعا من الصور إلا بعد أن يتعلمه من أطباء كثيرين وينجح في اختبار دقة على أطباء لم يتعلم منهم.
تحفظ الأرقام **سنة واحدة**، و**تحذف فورا إذا حذفت حسابك**. يمكنك **إيقاف ذلك في أي وقت** من الإعدادات ← البيانات ← الخصوصية؛ وعند إيقافه لا يرسل شيء، ويظل المصنف
يتعلم من اختياراتك على أجهزتك أنت.
