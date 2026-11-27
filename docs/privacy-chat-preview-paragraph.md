# Privacy page: the "Chat link previews" paragraph

Paste the English text into Settings → Legal, and the Arabic text into its Arabic version.
It sits right after the paragraph about "Share a link" (the encrypted copy of a shared case) and the one about the patient page.

In the app this is the **"Chat preview"** block of the Share dialog and of the Patient page dialog (the card WhatsApp, Telegram and other chat apps show when the link is pasted). Since 2026-11-25 there is no per-case tick: the dentist promises once, at sign-up, to share a patient's photos only with the patient's agreement. The one sentence for the
project rules is rule 7 of `CLAUDE.md` (the eighth stated way). The server keeps the words in the link's own row (`preview_*` columns, migration 0056) and the card picture in the file store under its own key.

## English

**Chat link previews.** A chat app (WhatsApp, Telegram, iMessage and others) cannot open your locked case page, so to show a small card when you send a link, the app
sends our server **a few readable words and one picture with the link**: the **title** (the specialty, the case type you typed and your name, for example "Orthodontics ·
Non-extraction case · Dr. Yousef"), a short line of words, and **a card picture** that your device draws. The card is either a **branded card with no photo of a patient at all**, or,
only if you picked one (**with the patient's agreement, which you promised once when you created your account**), **one photo of your case that you choose** (it can be a photo of the teeth, a face or an X-ray; it is shrunk
on your device, with the camera's hidden data removed). The **patient's first name** is in these words **only if you switched on "Show the patient's name"** for that link or page (off
by default); a surname, an age, a date of birth, a file number, a phone number and your notes **never** go. This card is **readable** by our server and by the chat app, for as long
as the link lives, so that the chat app can show it. It is **removed at once** when you stop the link, when the link ends or is replaced, when you choose "No photo" (the picture goes,
the words stay) or when you delete your account (a picture file we cannot list is removed within 100 days at the latest). Looking at a link from a chat app never counts as an open
and never starts the link's clock. The case page itself stays locked, as always: we cannot read it.

## العربية

**معاينة الروابط في المحادثات.** لا يستطيع تطبيق المحادثة (واتساب وتيليجرام وآي ميسج وغيرها) فتح صفحة حالتك المقفلة، فلكي تظهر بطاقة صغيرة عند إرسال رابط، يرسل التطبيق إلى
خادمنا **بضع كلمات مقروءة وصورة واحدة مع الرابط**: **العنوان** (التخصص ونوع الحالة الذي كتبته واسمك، مثل «تقويم الأسنان · حالة بدون خلع · د. يوسف»)، وسطرًا قصيرًا من الكلام، و**صورة
البطاقة** التي يرسمها جهازك. والبطاقة إما **بطاقة بهوية CaseCapture دون أي صورة لمريض**، أو، فقط إذا اخترتَ صورة (**بموافقة المريض، وقد تعهدتَ بذلك مرة واحدة عند إنشاء حسابك**)، **صورة واحدة من صور حالتك تختارها أنت** (قد تكون صورة للأسنان أو للوجه أو أشعة، وتُصغَّر على جهازك وتُزال منها بيانات الكاميرا الخفية). ويظهر **الاسم الأول للمريض** في هذه
الكلمات **فقط إذا فعّلتَ «إظهار اسم المريض»** لذلك الرابط أو تلك الصفحة (مُعطَّل افتراضيًا)؛ أما اللقب أو العمر أو تاريخ الميلاد أو رقم الملف أو رقم الهاتف أو ملاحظاتك فلا تُرسَل **أبدًا**. وهذه البطاقة
**مقروءة** لخادمنا ولتطبيق المحادثة طوال حياة الرابط، حتى يستطيع تطبيق المحادثة عرضها. وتُحذف **فورًا** عندما توقف الرابط، أو عندما ينتهي أو يُستبدل، أو عندما تختار «بدون صورة»
(تُحذف الصورة وتبقى الكلمات)، أو عندما تحذف حسابك (وأي ملف صورة لا نستطيع سرده يُحذف خلال ١٠٠ يوم على الأكثر). ولا تُحتسب مشاهدة الرابط من تطبيق المحادثة فتحًا له
ولا تبدأ بها مدة الرابط. وتبقى صفحة الحالة نفسها مقفلة كما هي دائمًا: لا نستطيع قراءتها.
