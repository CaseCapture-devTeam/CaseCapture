# Privacy page: the "Pro share links" paragraph (insights, questions, PDF, password)

Paste the English text into the Privacy page of the console (Content), and the Arabic text into its Arabic version.
It sits right after the "Sharing a case by link" paragraph. This is the owner's one step: the app already says the same in short in its own lines.
Nothing in it is a new exception for patient data: everything about the case stays inside the encrypted page; what is new is a few **counts** and **one locked box**.

## English

**Pro links: your clinic bar, insights, questions and PDF.** A shared link still holds the case only as an encrypted page that we cannot read; the key lives in the address, after the `#`.
On a Pro plan the link can also carry these things, and this is exactly what reaches us:

- **Your clinic bar and button.** The clinic name, a small logo, two colours and your WhatsApp number for "Book at ..." are written by your device **inside the encrypted page**. We never see them; the visitor's browser reads them.
- **A readable address.** You may give a link a name, so it reads `casecapture.pro/dr/your-name/class-ii-case`. The name is shown to anyone with the address, so do not put a patient's name in it. We keep the name next to your public address.
- **A password.** Your device locks the link's key with a key made from the password (PBKDF2, 310,000 rounds) and sends us only that locked key. We cannot open it. The password is never sent or stored. Anyone who holds the locked key could try to guess a weak password on their own computer, so choose one of at least six characters that is not a common word.
- **No expiry.** The link stays open until you remove it. We keep the encrypted page for as long as the link lives, and delete it when you remove the link.
- **Download as PDF.** If you switch it on, your device builds the case's PDF, locks it with the same key and sends only the locked file. It follows what the page shows (the patient's name, age, date of birth and file number are left out when the page leaves them out).
- **Link insights.** For each link we count: how many browsers opened it, which **city, region and country** Cloudflare says the first request came from, whether the visitor's screen was a **phone, tablet or computer**, whether they scrolled to the end, which **picture groups** (such as "Frontal smile") they opened full screen, and whether they asked a question or downloaded the PDF. We **never keep an IP address**, a name or an account of a visitor, and the picture groups are plain names, never a patient's words. Counts are deleted after 180 days or when you delete your account.
- **Questions from viewers.** A viewer may ask you a question and give a WhatsApp number, after ticking that you may contact them. Their browser **locks** the question, the number and the tick with your account's public key **before** sending it. We store only the locked text, which only your own devices can open, and tell you "New question about a shared case" without any content. Questions are deleted after 90 days, when you remove them, or when you delete your account.

You can switch off or remove any of these at any time. Removing a link deletes its page and its PDF from our server at once.

## العربية

**روابط الباقة الاحترافية: شريط عيادتك والإحصاءات والأسئلة وملف PDF.** يبقى الرابط المشارَك يحمل الحالة صفحةً مشفّرة لا نستطيع قراءتها، ومفتاحها في العنوان بعد علامة `#`.
وفي الباقة الاحترافية يمكن للرابط أن يحمل أيضًا ما يلي، وهذا بالضبط ما يصلنا:

- **شريط عيادتك وزر الحجز.** يكتب جهازك اسم العيادة وشعارًا صغيرًا ولونين ورقم واتساب زر «احجز في ...» **داخل الصفحة المشفّرة**. لا نراها أبدًا، ويقرؤها متصفح الزائر.
- **عنوان مقروء.** يمكنك إعطاء الرابط اسمًا ليصبح مثل `casecapture.pro/dr/your-name/class-ii-case`. يراه كل من يملك العنوان، فلا تضع فيه اسم مريض. نحتفظ بالاسم بجانب عنوانك العام.
- **كلمة مرور.** يقفل جهازك مفتاح الرابط بمفتاح مصنوع من كلمة المرور (PBKDF2، 310,000 دورة) ويرسل لنا المفتاح المقفول فقط. لا نستطيع فتحه. لا تُرسل كلمة المرور ولا تُخزَّن. ومن يملك المفتاح المقفول قد يحاول تخمين كلمة ضعيفة على حاسوبه، فاختر كلمة من ستة أحرف على الأقل وليست كلمة شائعة.
- **بلا انتهاء.** يبقى الرابط مفتوحًا حتى تزيله. نحتفظ بالصفحة المشفّرة ما دام الرابط حيًّا، ونحذفها عند إزالتك للرابط.
- **تنزيل PDF.** إذا فعّلته يبني جهازك ملف PDF للحالة ويقفله بالمفتاح نفسه ويرسل الملف المقفول فقط. ويتبع ما تعرضه الصفحة (يُحذف اسم المريض وعمره وتاريخ ميلاده ورقم ملفه إذا حذفتها الصفحة).
- **إحصاءات الرابط.** نعدّ لكل رابط: كم متصفحًا فتحه، و**المدينة والمنطقة والدولة** التي تقول Cloudflare إن أول طلب جاء منها، وهل كانت شاشة الزائر **هاتفًا أم جهازًا لوحيًّا أم حاسوبًا**، وهل وصل إلى النهاية، وأي **مجموعات صور** (مثل «الابتسامة الأمامية») فتحها بملء الشاشة، وهل سأل سؤالًا أو نزّل ملف PDF. **لا نحتفظ أبدًا بعنوان IP** ولا باسم الزائر ولا بحسابه، ومجموعات الصور أسماء بسيطة وليست كلمات مريض. تُحذف الأعداد بعد 180 يومًا أو عند حذف حسابك.
- **أسئلة الزوار.** يستطيع الزائر أن يسألك سؤالًا ويعطيك رقم واتساب بعد أن يضع علامة تسمح لك بالتواصل معه. **يقفل** متصفحه السؤال والرقم والعلامة بالمفتاح العام لحسابك **قبل** الإرسال. نخزّن النص المقفول فقط، ولا تستطيع فتحه إلا أجهزتك، ونخبرك «سؤال جديد عن حالة مشاركة» دون أي محتوى. تُحذف الأسئلة بعد 90 يومًا أو عند إزالتك لها أو عند حذف حسابك.

يمكنك إيقاف أي من هذه أو إزالته في أي وقت. وإزالة الرابط تحذف صفحته وملف PDF الخاص به من خادمنا فورًا.
