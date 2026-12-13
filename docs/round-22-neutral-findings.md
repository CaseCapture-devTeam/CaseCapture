# Round 22: which preset chips count as "a finding, not a problem"

The app now tells a **problem** (something that waits for a treatment) from a **finding** (a normal or neutral state you only note, like "Straight profile").
The app guesses, and one tap on the dot in the Diagnose list flips any point. The guess for a preset chip comes from this list. Nothing here is permanent:
you can change the list in the Console (Content, each problem column, the chip's "a finding, not a problem" switch) and a dentist can set it in his own template.

I was careful: **when unsure, the chip stays a problem.** Please read the table and tell me which lines to remove or add.

| Specialty | Column | Chip (English) | Chip (Arabic, as the patient reads it) |
|---|---|---|---|
| Orthodontics | Skeletal | Class I skeletal | الفكان العلوي والسفلي متوافقان في موضعهما |
| Orthodontics | Soft tissue | Straight profile | يبدو الوجه من الجانب مستقيمًا ومتوازنًا |
| Orthodontics | Soft tissue | Competent lips | الشفتان تنغلقان بسهولة دون مجهود |
| Clear Aligners | Skeletal | Class I | الفكان العلوي والسفلي متوافقان في موضعهما |
| Clear Aligners | Skeletal | Normal vertical | ارتفاع الوجه وزاوية الفك ضمن المعتاد |
| Endodontics | Periapical diagnosis | Normal apical tissues | الأنسجة حول طرف الجذر تبدو سليمة |
| Prosthodontics | Occlusion & function | Adequate inter-arch space | توجد مساحة كافية بين الأسنان العلوية والسفلية للتركيبة الجديدة |
| Implantology | Bone & soft tissue | Adequate bone volume | يوجد عظم كافٍ لتثبيت الزرعة |
| Implantology | Bone & soft tissue | Adequate keratinized tissue | يوجد قدر كافٍ من اللثة المتينة السليمة حول الموضع |
| Implantology | Findings | Good oral hygiene | الأسنان واللثة نظيفة جيدًا، مما يدعم الالتئام |
| Oral Surgery | Medical considerations | Fit & well | حالتك الصحية العامة جيدة |
| Pedodontics | Behaviour | Cooperative | طفلك هادئ ويتعاون جيدًا |
| Pedodontics | Caries risk | Low risk | احتمال ظهور تسوس جديد عند طفلك منخفض |
| Cosmetic / Smile | Gingival / soft tissue | Adequate keratinized tissue | يوجد قدر كافٍ من اللثة المتينة السليمة حول الأسنان |
| Restorative | Caries risk | Low risk | احتمال ظهور تسوس جديد لديك منخفض |
| General / Other | Notes | Medically fit | حالتك الصحية العامة جيدة |
| General / Other | Notes | Good oral hygiene | الأسنان واللثة نظيفة جيدًا |

Chips I looked at and **left as problems** on purpose (they describe something that may need treatment, even if mild):
"Moderate risk" (caries risk), "Pre-cooperative" (behaviour), "Mild Class II / Mild Class III" (aligners), "Previously treated" (endo),
"Endodontically treated" (prostho), "Sensitivity" and "Calculus" (general). Specialties not listed above (perio, full rehab, oral medicine, jaw joint, sleep) have no chip that clearly says "all is normal".

How it behaves:
- A tool reading that comes out **normal** (for example an ANB in the normal range, which writes "Class I skeletal") is also a finding by itself, without this list.
- Tooth-chart items (caries, missing teeth...) are always problems first; you can flip one to a finding, and it then stops waiting for a treatment.
- Changing a point back and forth never loses the choice: your tap is remembered per case.
