# Patient wording: review list

Every ready-made phrase (chip) a dentist can pick in the problem list, the treatment plan and the treatment steps has a plain-words twin that the patient sees on the page "Your treatment journey", in English and in Arabic. This file lists all of them, specialty by specialty, so you can read them the way a patient will.

## How to review

1. Read the two right-hand columns of each table. The left column is the chip exactly as the dentist sees it (in italics underneath: the column or plan row it sits in, because a chip like "Minimum" only makes sense there).
2. Ask yourself: would a patient understand this without asking me? Is it true to the chip, and kind? It must not promise results, mention prices, blame the patient, or hide that a tooth will be removed or that something is an operation.
3. Write your change next to the line (or tell me the chip and the new words). Small wording changes are easy: each specialty is one short file in `packages/shared/src/patientWording/`, and this list is rebuilt from those files.
4. The two tables "Stage names" and "Plan rows" of each specialty are the headings: the names of the treatment stages and the titles of the plan rows.
5. Where a chip has no twin (a phrase a dentist types freely), the patient simply sees the dentist's own words.

How the words are written: second person ("your teeth"), warm and neutral; at most 90 characters per language; no unexplained jargon. For children (Pedodontics) the words speak to the parent ("your child"). Arabic is simple Modern Standard Arabic, avoids gendered verbs, and uses 0-9 digits for tooth numbers. The same idea has the same words in every specialty (for example a crown is always "a cap (crown) that covers the tooth").

## Counts

861 plain-words twins in total (one per distinct chip of each specialty, each in English and Arabic), plus 115 names of stages and plan rows (the headings the patient reads above the chips):

| Specialty | Chips |
| --- | ---: |
| Orthodontics | 88 |
| Clear Aligners | 45 |
| Endodontics | 54 |
| Periodontics | 56 |
| Prosthodontics | 57 |
| Full-mouth Rehabilitation | 120 |
| Implantology | 53 |
| Oral Surgery | 53 |
| Pedodontics | 49 |
| Cosmetic / Smile | 56 |
| Restorative | 48 |
| Oral Medicine | 54 |
| TMD / Occlusion | 50 |
| Sleep Dentistry | 36 |
| General / Other | 42 |
| **Total** | **861** |

To rebuild this file after the wording changes: `node --import tsx scripts/patientWordingDoc.mjs` (from the repo root).

## Orthodontics / تقويم الأسنان

### Problem list

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Mouth breather<br>_Pathology_ | You tend to breathe through your mouth instead of your nose | التنفس يكون غالبًا من الفم بدل الأنف |
| Digit-sucking habit<br>_Pathology_ | A habit of sucking a thumb or finger, which can push teeth out of place | عادة مصّ الإصبع، وقد تدفع الأسنان بعيدًا عن مكانها |
| Tongue thrust<br>_Pathology_ | The tongue pushes against the front teeth when swallowing | اللسان يضغط على الأسنان الأمامية أثناء البلع |
| Bruxism<br>_Pathology_ | Grinding or clenching your teeth, often during sleep | صرير الأسنان أو الضغط عليها، غالبًا أثناء النوم |
| Active caries<br>_Pathology_ | Tooth decay that is still active and needs treatment | تسوس نشط في الأسنان يحتاج إلى علاج |
| Poor oral hygiene<br>_Pathology_ | Your teeth and gums need more thorough cleaning | الأسنان واللثة بحاجة إلى تنظيف وعناية أدق |
| Gingivitis<br>_Pathology_ | Red, swollen gums that bleed easily | لثة محمرّة ومنتفخة تنزف بسهولة |
| Class I skeletal<br>_Skeletal_ | Your upper and lower jaws line up well with each other | الفكان العلوي والسفلي متوافقان في موضعهما |
| Class II skeletal<br>_Skeletal_ | Your lower jaw sits further back than your upper jaw | الفك السفلي أبعد إلى الخلف من الفك العلوي |
| Class III skeletal<br>_Skeletal_ | Your lower jaw sits further forward than your upper jaw | الفك السفلي أبعد إلى الأمام من الفك العلوي |
| Increased FMA<br>_Skeletal_ | Your lower jaw slopes steeply, which tends to give a longer face | الفك السفلي شديد الانحدار، وهذا يميل إلى إطالة الوجه |
| Decreased FMA<br>_Skeletal_ | Your lower jaw is flatter, which tends to give a shorter face | الفك السفلي أقل انحدارًا، وهذا يميل إلى قِصَر الوجه |
| Maxillary deficiency<br>_Skeletal_ | Your upper jaw is smaller or set further back than usual | الفك العلوي أصغر أو أبعد إلى الخلف من المعتاد |
| Mandibular retrognathia<br>_Skeletal_ | Your lower jaw sits further back than usual | الفك السفلي أبعد إلى الخلف من المعتاد |
| Mandibular prognathism<br>_Skeletal_ | Your lower jaw sits further forward than usual | الفك السفلي أبعد إلى الأمام من المعتاد |
| Increased overjet<br>_Dental_ | Your upper front teeth stick out further in front of the lower ones | الأسنان الأمامية العلوية بارزة أكثر من السفلية |
| Increased overbite<br>_Dental_ | Your upper front teeth cover too much of the lower ones when you bite | الأسنان الأمامية العلوية تغطي معظم السفلية عند العض |
| Anterior open bite<br>_Dental_ | Your front teeth do not meet when you bite | الأسنان الأمامية لا تتلامس عند العض |
| Anterior crossbite<br>_Dental_ | Some upper front teeth bite behind the lower ones | بعض الأسنان الأمامية العلوية تعضّ خلف السفلية |
| Posterior crossbite<br>_Dental_ | Some upper back teeth bite inside the lower ones | بعض الأسنان الخلفية العلوية تعضّ داخل السفلية |
| Upper crowding<br>_Dental_ | Your upper teeth are crowded and overlap because there is not enough room | الأسنان العلوية متزاحمة ومتراكبة لضيق المساحة |
| Lower crowding<br>_Dental_ | Your lower teeth are crowded and overlap because there is not enough room | الأسنان السفلية متزاحمة ومتراكبة لضيق المساحة |
| Spacing<br>_Dental_ | There are gaps between your teeth | توجد فراغات بين الأسنان |
| Midline shift<br>_Dental_ | The centre of your upper and lower front teeth does not line up | منتصف الأسنان الأمامية العلوية والسفلية غير متطابق |
| Impacted canine<br>_Dental_ | An eye tooth (canine) is stuck under the gum and has not come through | ناب محبوس تحت اللثة ولم يظهر في الفم |
| Palatally positioned laterals<br>_Dental_ | The small teeth beside your front teeth sit tilted towards the roof of your mouth | القواطع الجانبية مائلة نحو سقف الحلق |
| Convex profile<br>_Soft tissue_ | Seen from the side, your face curves outwards | يبدو الوجه من الجانب منحنيًا إلى الخارج |
| Straight profile<br>_Soft tissue_ | Seen from the side, your face is straight and balanced | يبدو الوجه من الجانب مستقيمًا ومتوازنًا |
| Concave profile<br>_Soft tissue_ | Seen from the side, your face curves inwards and the chin stands out | يبدو الوجه من الجانب منحنيًا إلى الداخل والذقن بارزة |
| Competent lips<br>_Soft tissue_ | Your lips close easily without effort | الشفتان تنغلقان بسهولة دون مجهود |
| Incompetent lips<br>_Soft tissue_ | Your lips do not close fully at rest without effort | الشفتان لا تنغلقان تمامًا في وضع الراحة دون مجهود |
| Gummy smile<br>_Soft tissue_ | A lot of gum shows when you smile | يظهر جزء كبير من اللثة عند الابتسام |
| Lip trap<br>_Soft tissue_ | Your lower lip gets caught behind your upper front teeth | الشفة السفلية تنحشر خلف الأسنان الأمامية العلوية |
| Deep mentolabial fold<br>_Soft tissue_ | A deep groove between your lower lip and chin | ثنية عميقة بين الشفة السفلية والذقن |

### Plan

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Roth<br>_Appliance_ | Fixed braces using the Roth design, a standard and widely used system | تقويم ثابت بتصميم روث، وهو نظام قياسي معروف |
| MBT<br>_Appliance_ | Fixed braces using the MBT design, a standard and widely used system | تقويم ثابت بتصميم إم بي تي، وهو نظام قياسي معروف |
| Self-ligating<br>_Appliance_ | Braces with built-in clips instead of small rubber bands | تقويم بمشابك مدمجة بدل الأربطة المطاطية الصغيرة |
| Damon<br>_Appliance_ | Damon braces, a type with built-in clips instead of rubber bands | تقويم دامون، نوع بمشابك مدمجة بدل الأربطة المطاطية |
| Lingual<br>_Appliance_ | Braces fixed behind your teeth, so they are hidden from the front | تقويم يُثبَّت خلف الأسنان فلا يظهر من الأمام |
| Clear aligners<br>_Appliance_ | Clear removable trays that move your teeth step by step | قوالب شفافة قابلة للإزالة تحرّك الأسنان خطوة بخطوة |
| Non-extraction<br>_Extractions_ | No teeth need to be removed | لا حاجة لخلع أي سن |
| UR4 / UL4 / LR4 / LL4<br>_Extractions_ | Removing four small back teeth (the 4s), one in each quarter of the mouth | خلع أربعة أضراس صغيرة (رقم 4)، واحد في كل ربع من الفم |
| UR5 / UL5<br>_Extractions_ | Removing two upper small back teeth (the 5s), one on each side | خلع ضرسين صغيرين علويين (رقم 5)، واحد في كل جانب |
| Upper 4s only<br>_Extractions_ | Removing the two upper small back teeth (the 4s), one on each side | خلع الضرسين الصغيرين العلويين (رقم 4)، واحد في كل جانب |
| Therapeutic extraction<br>_Extractions_ | Removing a tooth on purpose to make room and improve your bite | خلع سن عن قصد لتوفير مساحة وتحسين العضة |
| Minimum<br>_Anchorage_ | Back teeth may move forward a little to help close the gaps | يُسمح للأسنان الخلفية بالتحرك قليلًا للأمام للمساعدة في إغلاق الفراغات |
| Moderate<br>_Anchorage_ | The gaps are closed partly by the front teeth and partly by the back teeth | تُغلق الفراغات بحركة الأسنان الأمامية والخلفية معًا |
| Maximum<br>_Anchorage_ | Back teeth are held firmly in place while the front teeth move back | تُثبَّت الأسنان الخلفية في مكانها بينما تتحرك الأمامية للخلف |
| TAD / miniscrew<br>_Anchorage_ | Tiny screws in the bone that hold teeth steady while others move | مسامير صغيرة في العظم تثبّت بعض الأسنان بينما تتحرك الأخرى |
| Headgear<br>_Anchorage_ | A removable device worn outside the mouth to keep back teeth steady | جهاز قابل للإزالة يُلبس خارج الفم لتثبيت الأسنان الخلفية |
| TPA reinforced<br>_Anchorage_ | A thin wire across the roof of the mouth that keeps the back teeth steady | سلك رفيع عبر سقف الحلق يثبّت الأسنان الخلفية |
| Quad Helix<br>_Special procedure_ | A fixed spring-like device that gently widens the upper jaw | جهاز ثابت يشبه النابض يوسّع الفك العلوي برفق |
| Rapid Maxillary Expansion<br>_Special procedure_ | A device in the roof of the mouth that widens the upper jaw over a few weeks | جهاز في سقف الحلق يوسّع الفك العلوي على مدى أسابيع |
| TPA<br>_Special procedure_ | A thin wire across the roof of the mouth that keeps the back teeth steady | سلك رفيع عبر سقف الحلق يثبّت الأسنان الخلفية |
| Lip bumper<br>_Special procedure_ | A wire that keeps the lower lip off the teeth and makes room for them | سلك يُبعد الشفة السفلية عن الأسنان ويوفر لها مساحة |
| Miniscrew<br>_Special procedure_ | A tiny screw placed in the bone to give your teeth a firm anchor | مسمار صغير يُثبَّت في العظم كنقطة ارتكاز للأسنان |
| Surgical exposure<br>_Special procedure_ | A small procedure to uncover a buried tooth so braces can guide it into place | إجراء بسيط لكشف سن مدفون ليسحبه التقويم إلى مكانه |
| None<br>_Special procedure_ | Nothing extra is needed | لا حاجة لأي إجراء إضافي |
| Composite build-up<br>_Additional dental TTT_ | Tooth-coloured filling material added to reshape a tooth | حشو بلون السن يُضاف لتحسين شكل السن |
| Crown / veneer<br>_Additional dental TTT_ | A cap (crown) or thin shell (veneer) over a tooth to improve its shape or look | تلبيسة (تاج) أو قشرة تجميلية رقيقة لتحسين شكل السن |
| Whitening<br>_Additional dental TTT_ | Making your teeth lighter in colour | تفتيح لون الأسنان |
| Perio referral<br>_Additional dental TTT_ | A visit to a gum specialist to look after your gums | زيارة لأخصائي لثة للعناية باللثة |
| Restorative referral<br>_Additional dental TTT_ | A visit to a dentist who repairs and rebuilds damaged teeth | زيارة لطبيب يختص بإصلاح الأسنان المتضررة وترميمها |
| Hawley retainer<br>_Retention_ | A removable wire-and-plastic retainer that keeps your teeth in place | مثبّت متحرك من سلك وبلاستيك يحافظ على موضع الأسنان |
| Essix / vacuum-formed<br>_Retention_ | A clear removable plastic retainer that keeps your teeth in place | مثبّت شفاف متحرك من البلاستيك يحافظ على موضع الأسنان |
| Fixed bonded retainer<br>_Retention_ | A thin wire glued behind your teeth to keep them in place | سلك رفيع يُلصق خلف الأسنان للحفاظ على موضعها |
| Upper Hawley + lower bonded<br>_Retention_ | A removable retainer for the top, and a thin glued wire behind the bottom teeth | مثبّت متحرك للعلوية وسلك رفيع ملصوق خلف السفلية |

### Steps

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Extractions<br>_Initial_ | Removing the planned teeth to make room | خلع الأسنان المحددة لتوفير مساحة |
| Bond upper & lower<br>_Initial_ | Fixing the braces onto your upper and lower teeth | تثبيت التقويم على الأسنان العلوية والسفلية |
| Bond upper<br>_Initial_ | Fixing the braces onto your upper teeth | تثبيت التقويم على الأسنان العلوية |
| Bond lower<br>_Initial_ | Fixing the braces onto your lower teeth | تثبيت التقويم على الأسنان السفلية |
| Levelling & alignment<br>_Initial_ | Thin, flexible wires gently line up your teeth | أسلاك رفيعة مرنة تصفّ الأسنان برفق |
| Place separators<br>_Initial_ | Tiny rubber rings between teeth to make a little room for bands | حلقات مطاطية صغيرة بين الأسنان لتوفير مساحة للحلقات المعدنية |
| Records & impressions<br>_Initial_ | Taking photos, X-rays and moulds of your teeth | تصوير الأسنان وأخذ أشعة وطبعات لها |
| Fit bands<br>_Initial_ | Fitting thin metal rings around some of your back teeth | تركيب حلقات معدنية رفيعة حول بعض الأسنان الخلفية |
| Space closure<br>_In progress_ | Closing the gaps between your teeth | إغلاق الفراغات بين الأسنان |
| Open space for laterals<br>_In progress_ | Making room for the small teeth beside your front teeth | توفير مساحة للأسنان الصغيرة بجانب الأسنان الأمامية |
| Correct midline<br>_In progress_ | Lining up the centre of your upper and lower front teeth | مطابقة منتصف الأسنان الأمامية العلوية والسفلية |
| Torque control<br>_In progress_ | Tilting the roots of your teeth into the right position | ضبط ميل جذور الأسنان إلى موضعها الصحيح |
| Class II elastics<br>_In progress_ | Small rubber bands that help move your upper teeth back and lower teeth forward | أربطة مطاطية صغيرة تساعد في تحريك العلوية للخلف والسفلية للأمام |
| Class III elastics<br>_In progress_ | Small rubber bands that help move your lower teeth back and upper teeth forward | أربطة مطاطية صغيرة تساعد في تحريك السفلية للخلف والعلوية للأمام |
| Coordinate arches<br>_In progress_ | Making sure your upper and lower dental arches fit well together | التأكد من أن قوسَي الأسنان العلوي والسفلي ينطبقان جيدًا |
| Detailing & finishing<br>_Finishing_ | Small final adjustments to fine-tune your smile | تعديلات صغيرة أخيرة لضبط تفاصيل الابتسامة |
| Settling occlusion<br>_Finishing_ | Letting your teeth settle comfortably into their final bite | ترك الأسنان تستقر بارتياح في وضع العضة النهائي |
| Establish proper intercuspation<br>_Finishing_ | Making sure your upper and lower teeth fit together well when you bite | التأكد من تطابق الأسنان العلوية والسفلية جيدًا عند العض |
| Debond<br>_Finishing_ | Removing the braces and cleaning the glue off your teeth | إزالة التقويم وتنظيف بقايا اللاصق عن الأسنان |
| Deliver retainers<br>_Finishing_ | Giving you retainers to keep your teeth in place | تسليم المثبّتات للحفاظ على موضع الأسنان |
| Composite build-ups<br>_Finishing_ | Adding tooth-coloured material to reshape small or worn teeth | إضافة مادة بلون السن لتحسين شكل الأسنان الصغيرة أو المتآكلة |

### Stage names

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Initial | First stage: getting started | المرحلة الأولى: البداية |
| In progress | Middle stage: moving your teeth | المرحلة الوسطى: تحريك الأسنان |
| Finishing | Final stage: finishing touches | المرحلة الأخيرة: اللمسات النهائية |

### Plan rows

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Appliance | Your braces or appliance | التقويم أو الجهاز المستخدم |
| Extractions | Removing any teeth | خلع الأسنان إن لزم |
| Anchorage | Holding other teeth steady | تثبيت بقية الأسنان في مكانها |
| Special procedure | Any extra procedure | أي إجراء إضافي |
| Additional dental TTT | Other dental care | رعاية أسنان أخرى |
| Retention | Keeping your results | الحفاظ على النتيجة |

_Also used again, with the same words as above: None (Plan)._

## Clear Aligners / المصففات الشفافة

### Problem list

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Crowding<br>_Dental_ | Your teeth are crowded and overlap because there is not enough room | الأسنان متزاحمة ومتراكبة لضيق المساحة |
| Spacing<br>_Dental_ | There are gaps between your teeth | توجد فراغات بين الأسنان |
| Rotations<br>_Dental_ | Some of your teeth are twisted out of line | بعض الأسنان ملتفّة حول نفسها وغير مصطفّة |
| Deep bite<br>_Dental_ | Your upper front teeth cover too much of the lower ones when you bite | الأسنان الأمامية العلوية تغطي معظم السفلية عند العض |
| Open bite<br>_Dental_ | Some of your teeth do not meet when you bite | بعض الأسنان لا تتلامس عند العض |
| Crossbite<br>_Dental_ | Some upper teeth bite inside the lower ones | بعض الأسنان العلوية تعضّ داخل السفلية |
| Midline shift<br>_Dental_ | The centre of your upper and lower front teeth does not line up | منتصف الأسنان الأمامية العلوية والسفلية غير متطابق |
| Flared incisors<br>_Dental_ | Your front teeth lean or stick out forward | الأسنان الأمامية مائلة أو بارزة إلى الأمام |
| Class I<br>_Skeletal_ | Your upper and lower jaws line up well with each other | الفكان العلوي والسفلي متوافقان في موضعهما |
| Mild Class II<br>_Skeletal_ | Your lower jaw sits slightly further back than your upper jaw | الفك السفلي أبعد قليلًا إلى الخلف من الفك العلوي |
| Mild Class III<br>_Skeletal_ | Your lower jaw sits slightly further forward than your upper jaw | الفك السفلي أبعد قليلًا إلى الأمام من الفك العلوي |
| Normal vertical<br>_Skeletal_ | The height of your face and the angle of your jaw are within the usual range | ارتفاع الوجه وزاوية الفك ضمن المعتاد |
| Uneven smile line<br>_Esthetic_ | The edges of your teeth do not follow a smooth curve when you smile | حواف الأسنان لا تتبع منحنى متناسقًا عند الابتسام |
| Black triangles<br>_Esthetic_ | Small dark gaps between your teeth near the gum | فراغات صغيرة داكنة بين الأسنان قرب اللثة |
| Gummy smile<br>_Esthetic_ | A lot of gum shows when you smile | يظهر جزء كبير من اللثة عند الابتسام |
| Narrow arch<br>_Esthetic_ | Your dental arch is narrow, leaving little room for your teeth | قوس الأسنان ضيّق ولا يترك مساحة كافية للأسنان |

### Plan

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Invisalign<br>_System_ | Invisalign clear aligners that move your teeth step by step | مصففات إنفيزلاين الشفافة تحرّك الأسنان خطوة بخطوة |
| Spark<br>_System_ | Spark clear aligners that move your teeth step by step | مصففات سبارك الشفافة تحرّك الأسنان خطوة بخطوة |
| In-house aligners<br>_System_ | Clear aligners designed and made by your dentist’s own clinic | مصففات شفافة تُصمَّم وتُصنَع في عيادة طبيبك |
| ClearCorrect<br>_System_ | ClearCorrect clear aligners that move your teeth step by step | مصففات كلير كوريكت الشفافة تحرّك الأسنان خطوة بخطوة |
| Up to 14<br>_Number of aligners_ | Up to 14 aligners in total | حتى 14 مصففة في المجموع |
| 15–26<br>_Number of aligners_ | Around 15 to 26 aligners in total | من 15 إلى 26 مصففة تقريبًا |
| 27–40<br>_Number of aligners_ | Around 27 to 40 aligners in total, a longer treatment | من 27 إلى 40 مصففة تقريبًا، أي علاج أطول |
| 40+<br>_Number of aligners_ | More than 40 aligners in total, a longer treatment | أكثر من 40 مصففة، أي علاج أطول |
| Attachments<br>_Auxiliaries_ | Small tooth-coloured bumps on your teeth that help the aligners grip and move them | نتوءات صغيرة بلون السن تساعد المصففات على الإمساك بالأسنان وتحريكها |
| IPR<br>_Auxiliaries_ | Smoothing a very thin layer between teeth to make a little room | تنعيم طبقة رقيقة جدًا بين الأسنان لتوفير قليل من المساحة |
| Class II elastics<br>_Auxiliaries_ | Small rubber bands that help move your upper teeth back and lower teeth forward | أربطة مطاطية صغيرة تساعد في تحريك العلوية للخلف والسفلية للأمام |
| Precision cuts<br>_Auxiliaries_ | Tiny cut-outs in the aligners, used to hook small rubber bands | فتحات صغيرة في المصففات لتعليق الأربطة المطاطية |
| Bite ramps<br>_Auxiliaries_ | Small raised ledges on the aligners that help correct a deep bite | نتوءات صغيرة بارزة على المصففات تساعد في تعديل العضة العميقة |
| Vivera / Essix<br>_Retention_ | Clear removable retainers that keep your teeth in place | مثبّتات شفافة قابلة للإزالة تحافظ على موضع الأسنان |
| Fixed lingual retainer<br>_Retention_ | A thin wire glued behind your teeth to keep them in place | سلك رفيع يُلصق خلف الأسنان للحفاظ على موضعها |
| Both<br>_Retention_ | Both a clear removable retainer and a thin glued wire behind your teeth | مثبّت شفاف قابل للإزالة مع سلك رفيع ملصوق خلف الأسنان |

### Steps

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Intraoral scan<br>_Records & planning_ | A quick digital scan of your teeth instead of moulds | مسح رقمي سريع للأسنان بدل الطبعات التقليدية |
| Photos<br>_Records & planning_ | Photos of your face, smile and teeth | صور للوجه والابتسامة والأسنان |
| Radiographs<br>_Records & planning_ | X-rays of your teeth and jaws | أشعة للأسنان والفكين |
| ClinCheck / setup review<br>_Records & planning_ | Going through the 3D plan that shows how your teeth will move | مراجعة الخطة ثلاثية الأبعاد التي توضح كيف ستتحرك الأسنان |
| Consent<br>_Records & planning_ | Going through the plan with you and getting your agreement | شرح الخطة لك وأخذ موافقتك عليها |
| Attachments bonded<br>_Active treatment_ | Fixing the small tooth-coloured bumps onto your teeth | تثبيت النتوءات الصغيرة بلون السن على الأسنان |
| Aligner change every 7 days<br>_Active treatment_ | Switching to your next aligner every 7 days | الانتقال إلى المصففة التالية كل 7 أيام |
| Elastics<br>_Active treatment_ | Wearing small rubber bands to help move your teeth and bite | ارتداء أربطة مطاطية صغيرة للمساعدة في تحريك الأسنان وتعديل العضة |
| Mid-course review<br>_Active treatment_ | A check-up halfway through to make sure treatment is on track | فحص في منتصف العلاج للتأكد من سير العلاج كما هو مخطط |
| Refinement scan<br>_Refinement & retention_ | A new scan to check progress and fine-tune the plan | مسح جديد لمتابعة التقدم وتعديل الخطة عند الحاجة |
| Additional aligners<br>_Refinement & retention_ | A few more aligners to fine-tune the final position of your teeth | بضع مصففات إضافية لضبط الوضع النهائي للأسنان |
| Remove attachments<br>_Refinement & retention_ | Removing the small bumps and polishing your teeth smooth | إزالة النتوءات الصغيرة وتلميع الأسنان |
| Retainers delivered<br>_Refinement & retention_ | Giving you retainers to keep your teeth in place | تسليم المثبّتات للحفاظ على موضع الأسنان |

### Stage names

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Records & planning | Getting ready: records and planning | التحضير: الفحوص والتخطيط |
| Active treatment | Wearing your aligners | مرحلة ارتداء المصففات الشفافة |
| Refinement & retention | Fine-tuning and keeping your smile | الضبط الدقيق والحفاظ على الابتسامة |

### Plan rows

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| System | Type of aligners | نوع المصففات |
| Number of aligners | How many aligners | عدد المصففات |
| Auxiliaries | Small extras that help | إضافات صغيرة مساعدة |
| Retention | Keeping your results | الحفاظ على النتيجة |

_Also used again, with the same words as above: IPR (Steps)._

## Endodontics / علاج الجذور

### Problem list

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Reversible pulpitis<br>_Pulpal diagnosis_ | The nerve of the tooth is irritated, and should settle once the cause is treated | عصب السن متهيّج، ومن المتوقع أن يهدأ بعد علاج السبب |
| Symptomatic irreversible pulpitis<br>_Pulpal diagnosis_ | The nerve of the tooth is badly inflamed and painful, and cannot heal on its own | عصب السن ملتهب بشدة ومؤلم، ولا يمكنه الشفاء من تلقاء نفسه |
| Asymptomatic irreversible pulpitis<br>_Pulpal diagnosis_ | The nerve of the tooth is inflamed and cannot heal on its own, though it may not hurt | عصب السن ملتهب ولا يشفى من تلقاء نفسه، وقد لا يسبب ألمًا |
| Pulp necrosis<br>_Pulpal diagnosis_ | The nerve inside the tooth is no longer alive | عصب السن لم يعد حيًّا |
| Previously treated<br>_Pulpal diagnosis_ | This tooth has had root canal treatment before | سبق علاج عصب هذا السن |
| Previously initiated<br>_Pulpal diagnosis_ | Root canal treatment was started on this tooth earlier but not finished | بدأ علاج عصب هذا السن سابقًا ولم يكتمل |
| Normal apical tissues<br>_Periapical diagnosis_ | The tissue around the tip of the root looks healthy | الأنسجة حول طرف الجذر تبدو سليمة |
| Symptomatic apical periodontitis<br>_Periapical diagnosis_ | Inflammation around the tip of the root, which makes the tooth tender | التهاب حول طرف الجذر يجعل السن مؤلمًا عند اللمس |
| Asymptomatic apical periodontitis<br>_Periapical diagnosis_ | Inflammation around the tip of the root that does not cause pain | التهاب حول طرف الجذر لا يسبب ألمًا |
| Acute apical abscess<br>_Periapical diagnosis_ | A painful pocket of pus around the tip of the root | تجمّع صديد مؤلم حول طرف الجذر |
| Chronic apical abscess<br>_Periapical diagnosis_ | A long-standing pocket of pus at the root tip, usually painless | تجمّع صديد قديم عند طرف الجذر، وغالبًا لا يسبب ألمًا |
| Condensing osteitis<br>_Periapical diagnosis_ | The bone around the root has become denser after long-term irritation | العظم حول الجذر ازداد كثافة بعد تهيّج طويل الأمد |
| Deep caries<br>_Clinical / Radiographic_ | A deep cavity close to the nerve of the tooth | تسوس عميق قريب من عصب السن |
| Tender to percussion<br>_Clinical / Radiographic_ | The tooth is tender when tapped or bitten on | السن مؤلم عند النقر عليه أو العض |
| Sinus tract<br>_Clinical / Radiographic_ | A small opening on the gum where fluid drains from the tooth | فتحة صغيرة في اللثة يخرج منها سائل من السن |
| Swelling<br>_Clinical / Radiographic_ | Swelling around the tooth | تورّم حول السن |
| Widened PDL<br>_Clinical / Radiographic_ | The space around the tooth root looks wider on the X-ray | المسافة حول جذر السن تبدو أوسع في الأشعة |
| Periapical radiolucency<br>_Clinical / Radiographic_ | A dark area at the tip of the root on the X-ray | منطقة داكنة عند طرف الجذر في الأشعة |
| Calcified canal<br>_Clinical / Radiographic_ | The canal inside the root is narrowed or hardened with calcium | قناة الجذر ضيقة أو متصلّبة بالكالسيوم |
| Root resorption<br>_Clinical / Radiographic_ | The root is slowly being worn away | جذر السن يتآكل ببطء |
| Cracked tooth<br>_Clinical / Radiographic_ | A crack in the tooth | شرخ في السن |

### Plan

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Irreversible pulpitis<br>_Diagnosis_ | The nerve of the tooth is inflamed and cannot heal on its own | عصب السن ملتهب ولا يشفى من تلقاء نفسه |
| Pulp necrosis + apical periodontitis<br>_Diagnosis_ | The nerve has died and the tissue around the root tip is inflamed | العصب لم يعد حيًّا والأنسجة حول طرف الجذر ملتهبة |
| Retreatment case<br>_Diagnosis_ | A tooth whose earlier root canal treatment needs to be redone | سنّ يحتاج إلى إعادة علاج العصب الذي أُجري له سابقًا |
| Single visit<br>_Technique_ | The root canal treatment is completed in one visit | يُنجَز علاج العصب في زيارة واحدة |
| Multiple visits<br>_Technique_ | The root canal treatment is completed over more than one visit | يُنجَز علاج العصب على أكثر من زيارة |
| Rotary NiTi<br>_Technique_ | Cleaning and shaping the canals with flexible, motor-driven files | تنظيف القنوات وتشكيلها بمبارد مرنة تعمل بمحرك |
| Reciprocating<br>_Technique_ | Cleaning and shaping the canals with motor-driven files that move back and forth | تنظيف القنوات وتشكيلها بمبارد بمحرك تتحرك ذهابًا وإيابًا |
| Non-surgical retreatment<br>_Technique_ | Redoing the root canal treatment through the top of the tooth, without surgery | إعادة علاج العصب من خلال السن نفسه دون جراحة |
| Apicoectomy<br>_Technique_ | A small operation to remove the tip of the root and seal it | عملية صغيرة لإزالة طرف الجذر وسدّه |
| NaOCl + EDTA<br>_Irrigation protocol_ | Rinsing the canals with disinfecting and cleaning solutions | غسل القنوات بمحاليل مطهّرة ومنظّفة |
| Ultrasonic activation<br>_Irrigation protocol_ | Using gentle vibrations to make the rinsing solution work better | استخدام اهتزازات لطيفة لتحسين فعالية محلول الغسل |
| Chlorhexidine final rinse<br>_Irrigation protocol_ | A final rinse of the canals with a germ-killing solution | غسلة أخيرة للقنوات بمحلول مطهّر |
| Composite<br>_Final restoration_ | A tooth-coloured filling to rebuild the tooth | حشو بلون السن لإعادة بناء السن |
| Onlay<br>_Final restoration_ | A strong, custom-made piece that covers the top of the tooth | قطعة قوية مصنوعة خصيصًا تغطي أعلى السن |
| Full crown<br>_Final restoration_ | A cap (crown) that covers the whole tooth to protect it | تلبيسة (تاج) تغطي السن كله لحمايته |
| Post & core + crown<br>_Final restoration_ | A small post in the root to hold a build-up, then a cap (crown) over it | وتد صغير داخل الجذر يحمل البناء، ثم تلبيسة (تاج) فوقه |

### Steps

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Local anesthesia<br>_Access & disinfection_ | Numbing the area so the treatment is comfortable | تخدير المنطقة ليكون العلاج مريحًا |
| Rubber dam isolation<br>_Access & disinfection_ | A thin rubber sheet around the tooth keeps it clean and dry and protects you | غطاء مطاطي رقيق حول السن يُبقيه نظيفًا وجافًا ويحميك |
| Access cavity<br>_Access & disinfection_ | Making a small opening in the top of the tooth to reach the nerve | عمل فتحة صغيرة في أعلى السن للوصول إلى العصب |
| Locate canals<br>_Access & disinfection_ | Finding the narrow canals inside the roots | تحديد أماكن القنوات الضيقة داخل الجذور |
| Working length (apex locator)<br>_Access & disinfection_ | Measuring how long each canal is, with a small electronic device | قياس طول كل قناة بجهاز إلكتروني صغير |
| Confirmatory radiograph<br>_Access & disinfection_ | An X-ray to confirm the measurements | أشعة للتأكد من القياسات |
| Establish glide path<br>_Cleaning & shaping_ | Gently opening up the narrow canals with fine files | فتح القنوات الضيقة برفق بمبارد دقيقة |
| Rotary NiTi shaping<br>_Cleaning & shaping_ | Cleaning and shaping the canals with flexible, motor-driven files | تنظيف القنوات وتشكيلها بمبارد مرنة تعمل بمحرك |
| NaOCl irrigation<br>_Cleaning & shaping_ | Rinsing the canals with a disinfecting solution | غسل القنوات بمحلول مطهّر |
| EDTA<br>_Cleaning & shaping_ | Rinsing with a solution that cleans the canal walls | الغسل بمحلول ينظّف جدران القنوات |
| Ca(OH)₂ medicament<br>_Cleaning & shaping_ | Placing a germ-killing dressing inside the tooth between visits | وضع حشوة مؤقتة مطهّرة داخل السن بين الزيارات |
| Master cone fit<br>_Obturation & restore_ | Trying in the filling material that will seal the canal | تجربة مادة الحشو التي ستسدّ القناة |
| Warm vertical / lateral obturation<br>_Obturation & restore_ | Filling and sealing the cleaned canals | حشو القنوات النظيفة وسدّها |
| Post space<br>_Obturation & restore_ | Making room inside the root for a small post | تجهيز مساحة داخل الجذر لوتد صغير |
| Core build-up<br>_Obturation & restore_ | Rebuilding the missing part of the tooth | إعادة بناء الجزء المفقود من السن |
| Cuspal coverage / crown<br>_Obturation & restore_ | Covering the tooth with a cap (crown) or similar piece to protect it | تغطية السن بتلبيسة (تاج) أو ما يشبهها لحمايته |
| Post-op radiograph<br>_Obturation & restore_ | An X-ray to check the finished root filling | أشعة للتأكد من حشو الجذور بعد الانتهاء |

### Stage names

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Access & disinfection | Opening and disinfecting the tooth | فتح السن وتطهيره |
| Cleaning & shaping | Cleaning and shaping the canals | تنظيف قنوات الجذر وتشكيلها |
| Obturation & restore | Sealing the canals and rebuilding the tooth | سد القنوات وإعادة بناء السن |

### Plan rows

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Diagnosis | Our diagnosis | التشخيص |
| Technique | How the treatment is done | طريقة العلاج |
| Irrigation protocol | How the canals are rinsed | طريقة غسل القنوات |
| Final restoration | The final filling or crown | الحشو أو التلبيسة النهائية |

_Also used again, with the same words as above: Acute apical abscess (Plan), Ultrasonic activation (Steps)._

## Periodontics / أمراض اللثة

### Problem list

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Plaque-induced gingivitis<br>_Diagnosis_ | Red, swollen gums caused by plaque, a sticky film of germs on the teeth | لثة محمرّة ومنتفخة سببها البلاك، وهو طبقة لزجة من الجراثيم على الأسنان |
| Periodontitis Stage I<br>_Diagnosis_ | Gum inflammation affecting the bone around the teeth: early stage (1 of 4) | التهاب لثة يصل إلى العظم حول الأسنان: مرحلة مبكرة (1 من 4) |
| Stage II<br>_Diagnosis_ | Gum inflammation affecting the bone around the teeth: moderate stage (2 of 4) | التهاب لثة يصل إلى العظم حول الأسنان: مرحلة متوسطة (2 من 4) |
| Stage III<br>_Diagnosis_ | Gum inflammation affecting the bone around the teeth: advanced stage (3 of 4) | التهاب لثة يصل إلى العظم حول الأسنان: مرحلة متقدمة (3 من 4) |
| Stage IV<br>_Diagnosis_ | Gum inflammation with extensive loss of bone around the teeth: stage 4 of 4 | التهاب لثة مع فقدان كبير للعظم حول الأسنان: المرحلة 4 من 4 |
| Grade A<br>_Diagnosis_ | The gum condition is expected to progress slowly (grade A) | من المتوقع أن يتقدم التهاب اللثة ببطء (الدرجة أ) |
| Grade B<br>_Diagnosis_ | The gum condition is expected to progress at a moderate pace (grade B) | من المتوقع أن يتقدم التهاب اللثة بوتيرة متوسطة (الدرجة ب) |
| Grade C<br>_Diagnosis_ | The gum condition is likely to progress quickly (grade C), so it needs close care | من المرجح أن يتقدم التهاب اللثة بسرعة (الدرجة ج)، لذا يحتاج إلى عناية دقيقة |
| Peri-implant mucositis<br>_Diagnosis_ | Inflamed gum around a dental implant, without bone loss | التهاب في اللثة حول الزرعة دون فقدان للعظم |
| Peri-implantitis<br>_Diagnosis_ | Inflammation around a dental implant that is affecting the bone | التهاب حول الزرعة وصل إلى العظم المحيط بها |
| Smoking<br>_Risk factors_ | Smoking, which makes the gums heal less well | التدخين، وهو يضعف قدرة اللثة على الشفاء |
| Diabetes<br>_Risk factors_ | Diabetes, which can make gum problems harder to control | السكري، وقد يجعل السيطرة على مشاكل اللثة أصعب |
| Poor oral hygiene<br>_Risk factors_ | Your teeth and gums need more thorough cleaning | الأسنان واللثة بحاجة إلى تنظيف وعناية أدق |
| Plaque-retentive restorations<br>_Risk factors_ | Old fillings or crowns whose edges trap plaque | حشوات أو تلبيسات قديمة تحتجز حوافها البلاك |
| Genetic susceptibility<br>_Risk factors_ | A family tendency to gum problems | استعداد عائلي لمشاكل اللثة |
| Stress<br>_Risk factors_ | Stress, which can affect how well your gums cope | الضغط النفسي، وقد يؤثر في قدرة اللثة على المقاومة |
| Bleeding on probing<br>_Clinical findings_ | The gums bleed when gently checked with a small probe | اللثة تنزف عند فحصها بمسبار صغير |
| Deep pockets (>5mm)<br>_Clinical findings_ | Deep gaps between the teeth and gums, more than 5 mm | فراغات عميقة بين الأسنان واللثة تزيد عن 5 مم |
| Gingival recession<br>_Clinical findings_ | The gums have pulled back, showing more of the tooth root | انحسرت اللثة وظهر جزء أكبر من جذر السن |
| Furcation involvement<br>_Clinical findings_ | The gum problem has reached the area between the roots of a back tooth | وصل الالتهاب إلى المنطقة بين جذور سن خلفي |
| Tooth mobility<br>_Clinical findings_ | Some teeth are loose | بعض الأسنان متحركة |
| Suppuration<br>_Clinical findings_ | Pus is coming out from around a tooth | خروج صديد من حول السن |
| Radiographic bone loss<br>_Clinical findings_ | X-rays show some loss of the bone around the teeth | الأشعة تُظهر فقدانًا في العظم حول الأسنان |
| Heavy calculus<br>_Clinical findings_ | A lot of hard tartar has built up on the teeth | تراكم كثير من الجير (الترسبات الصلبة) على الأسنان |

### Plan

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Generalized Stage III Grade B<br>_Diagnosis_ | Gum inflammation in most of the mouth: advanced stage, moderate pace | التهاب لثة في معظم الفم: مرحلة متقدمة بوتيرة متوسطة |
| Localized Stage II<br>_Diagnosis_ | Gum inflammation in a few areas of the mouth: moderate stage | التهاب لثة في مناطق محددة من الفم: مرحلة متوسطة |
| Gingivitis<br>_Diagnosis_ | Red, swollen gums that bleed easily | لثة محمرّة ومنتفخة تنزف بسهولة |
| Good<br>_Prognosis_ | We expect this tooth or area to do well with treatment and care | نتوقع أن يستجيب هذا السن أو هذه المنطقة جيدًا للعلاج والعناية |
| Fair<br>_Prognosis_ | We expect a fair response, with regular follow-up | نتوقع استجابة مقبولة مع متابعة منتظمة |
| Questionable<br>_Prognosis_ | The outlook is uncertain, so we will watch this tooth closely | التوقعات غير مؤكدة، وسنتابع هذا السن عن قرب |
| Hopeless<br>_Prognosis_ | This tooth is unlikely to last and may need to be removed | من غير المرجح أن يبقى هذا السن، وقد يلزم خلعه |
| SRP full mouth<br>_Non-surgical therapy_ | Deep cleaning below the gums, done for the whole mouth | تنظيف عميق تحت اللثة للفم كله |
| SRP by quadrant<br>_Non-surgical therapy_ | Deep cleaning below the gums, one section of the mouth at a time | تنظيف عميق تحت اللثة، يُجرى لكل جزء من الفم على حدة |
| Adjunctive antibiotics<br>_Non-surgical therapy_ | Antibiotics alongside the cleaning to help the gums heal | مضاد حيوي إلى جانب التنظيف لمساعدة اللثة على الشفاء |
| Flap surgery<br>_Surgical therapy_ | A gum operation: the gum is lifted to clean the roots underneath | عملية في اللثة: ترفع اللثة لتنظيف الجذور تحتها |
| Regenerative (GTR/graft)<br>_Surgical therapy_ | A gum operation using a graft or membrane to help rebuild lost bone | عملية في اللثة بطعم أو غشاء للمساعدة في تعويض العظم المفقود |
| Resective<br>_Surgical therapy_ | A gum operation that reshapes gum and bone to remove deep pockets | عملية في اللثة تعيد تشكيل اللثة والعظم للتخلص من الجيوب العميقة |
| None<br>_Surgical therapy_ | No gum operation is needed | لا حاجة لعملية في اللثة |
| 3-month recall<br>_Maintenance_ | Check-up and cleaning visits every 3 months | زيارات فحص وتنظيف كل 3 أشهر |
| 6-month recall<br>_Maintenance_ | Check-up and cleaning visits every 6 months | زيارات فحص وتنظيف كل 6 أشهر |
| Home-care reinforcement<br>_Maintenance_ | Coaching you on how to clean well at home | تدريبك على العناية الجيدة بالفم والأسنان في المنزل |

### Steps

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Oral hygiene instruction<br>_Phase I – Non-surgical_ | Showing you the best way to brush and clean between your teeth | توضيح أفضل طريقة لتنظيف الأسنان وما بينها |
| Scaling & root planing<br>_Phase I – Non-surgical_ | Deep cleaning of the teeth and roots below the gums | تنظيف عميق للأسنان والجذور تحت اللثة |
| Remove plaque-retentive factors<br>_Phase I – Non-surgical_ | Fixing or smoothing anything that traps plaque, like rough fillings | إصلاح أو تنعيم أي شيء يحتجز البلاك، مثل الحشوات الخشنة |
| Local antimicrobial<br>_Phase I – Non-surgical_ | Placing a germ-killing gel or chip in the deep gum pockets | وضع جل أو شريحة مطهّرة في جيوب اللثة العميقة |
| Occlusal adjustment<br>_Phase I – Non-surgical_ | Small adjustments so your upper and lower teeth meet comfortably | تعديلات صغيرة لتلتقي الأسنان العلوية والسفلية بارتياح |
| Re-probe pockets<br>_Re-evaluation_ | Measuring the gaps around your teeth again to see how the gums have healed | قياس الفراغات حول الأسنان مجددًا لمعرفة مدى شفاء اللثة |
| Assess bleeding on probing<br>_Re-evaluation_ | Checking whether your gums still bleed | فحص ما إذا كانت اللثة ما زالت تنزف |
| Plaque score<br>_Re-evaluation_ | Checking how clean your teeth are | فحص مدى نظافة الأسنان |
| Decide surgical need<br>_Re-evaluation_ | Deciding together whether a gum operation is needed | تحديد ما إذا كانت هناك حاجة لعملية في اللثة |
| Open-flap debridement<br>_Phase II – Surgical / Maintenance_ | Lifting the gum to clean the roots and the bone underneath | رفع اللثة لتنظيف الجذور والعظم تحتها |
| Osseous surgery<br>_Phase II – Surgical / Maintenance_ | Reshaping the bone around the teeth so the gum can fit tightly | إعادة تشكيل العظم حول الأسنان لتلتصق اللثة به جيدًا |
| GTR / bone graft<br>_Phase II – Surgical / Maintenance_ | Using a graft or membrane to help rebuild bone around the tooth | استخدام طعم أو غشاء للمساعدة في تعويض العظم حول السن |
| Soft-tissue graft<br>_Phase II – Surgical / Maintenance_ | Adding a small piece of gum tissue to cover exposed roots | إضافة قطعة صغيرة من نسيج اللثة لتغطية الجذور المكشوفة |
| Crown lengthening<br>_Phase II – Surgical / Maintenance_ | Reshaping the gum so more of the tooth shows, to hold a filling or crown | إعادة تشكيل اللثة ليظهر جزء أكبر من السن لتثبيت حشو أو تلبيسة |
| Supportive maintenance recall<br>_Phase II – Surgical / Maintenance_ | Regular check-up and cleaning visits to keep your gums healthy | زيارات فحص وتنظيف منتظمة للحفاظ على صحة اللثة |

### Stage names

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Phase I – Non-surgical | First stage: treatment without surgery | المرحلة الأولى: علاج بدون جراحة |
| Re-evaluation | Check-up: how your gums are doing | فحص للاطمئنان على حالة اللثة |
| Phase II – Surgical / Maintenance | Next stage: surgery if needed, then upkeep | المرحلة الثانية: جراحة عند الحاجة ثم المتابعة |

### Plan rows

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Diagnosis | Our diagnosis | التشخيص |
| Prognosis | What to expect | المتوقع من العلاج |
| Non-surgical therapy | Treatment without surgery | العلاج بدون جراحة |
| Surgical therapy | Surgical treatment | العلاج الجراحي |
| Maintenance | Keeping your gums healthy | الحفاظ على صحة اللثة |

_Also used again, with the same words as above: Peri-implantitis (Plan)._

## Prosthodontics / التركيبات

### Problem list

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Single missing tooth<br>_Missing / failing teeth_ | One tooth is missing | سن واحد مفقود |
| Multiple missing teeth<br>_Missing / failing teeth_ | Several teeth are missing | عدة أسنان مفقودة |
| Failing restoration<br>_Missing / failing teeth_ | An existing filling, crown or bridge is worn or no longer working well | حشو أو تلبيسة أو جسر موجود متآكل أو لم يعد يؤدي وظيفته جيدًا |
| Fractured tooth<br>_Missing / failing teeth_ | A tooth is broken or cracked | سن مكسور أو متشقق |
| Non-restorable tooth<br>_Missing / failing teeth_ | A tooth too damaged to repair, so it will probably need to be removed | سن متضرر جدًا لا يمكن إصلاحه، وغالبًا سيلزم خلعه |
| Retained root<br>_Missing / failing teeth_ | Only the root of a tooth remains in the gum | بقي جذر السن فقط داخل اللثة |
| Loss of vertical dimension<br>_Occlusion & function_ | Your bite has become lower because teeth are worn down or missing | انخفضت العضة بسبب تآكل الأسنان أو فقدانها |
| Worn dentition<br>_Occlusion & function_ | Your teeth are worn down | الأسنان متآكلة |
| Occlusal interference<br>_Occlusion & function_ | Some teeth touch too early or in the wrong way when you bite | بعض الأسنان تتلامس مبكرًا أو بطريقة غير مناسبة عند العض |
| Parafunction / bruxism<br>_Occlusion & function_ | Grinding or clenching your teeth, often during sleep | صرير الأسنان أو الضغط عليها، غالبًا أثناء النوم |
| Adequate inter-arch space<br>_Occlusion & function_ | There is enough room between your upper and lower teeth for the new work | توجد مساحة كافية بين الأسنان العلوية والسفلية للتركيبة الجديدة |
| Reduced inter-arch space<br>_Occlusion & function_ | There is limited room between your upper and lower teeth for the new work | المساحة بين الأسنان العلوية والسفلية محدودة للتركيبة الجديدة |
| Discolored tooth<br>_Findings_ | A tooth that has changed colour | سن تغيّر لونه |
| Short clinical crown<br>_Findings_ | The visible part of the tooth is short | الجزء الظاهر من السن قصير |
| Subgingival margin<br>_Findings_ | The edge of the damage or old work lies below the gum line | حافة التلف أو الترميم القديم تحت خط اللثة |
| Insufficient tooth structure<br>_Findings_ | There is not much healthy tooth left to hold a restoration | لا يتبقى من السن السليم ما يكفي لتثبيت ترميم |
| Endodontically treated<br>_Findings_ | This tooth has had root canal treatment | سبق علاج عصب هذا السن |
| Periodontally involved<br>_Findings_ | The gum and bone around this tooth are affected | اللثة والعظم حول هذا السن متأثران |

### Plan

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Single crown<br>_Prosthesis type_ | One cap (crown) that covers and protects a tooth | تلبيسة (تاج) واحدة تغطي السن وتحميه |
| 3-unit bridge<br>_Prosthesis type_ | A fixed bridge of 3 joined units that replaces a missing tooth | جسر ثابت من 3 وحدات متصلة يعوّض سنًا مفقودًا |
| Cantilever bridge<br>_Prosthesis type_ | A fixed bridge held by a tooth on one side only, replacing a missing tooth | جسر ثابت يستند إلى سن من جهة واحدة لتعويض سن مفقود |
| Maryland bridge<br>_Prosthesis type_ | A bridge with thin wings glued to the back of the neighbouring teeth | جسر بجناحين رفيعين يُلصقان خلف الأسنان المجاورة |
| Inlay / Onlay<br>_Prosthesis type_ | A strong, custom-made filling that fits inside or over the top of a tooth | حشو قوي مصنوع خصيصًا يوضع داخل السن أو فوق سطحه |
| Veneer<br>_Prosthesis type_ | A thin shell bonded to the front of a tooth to improve its look | قشرة رقيقة تُلصق على واجهة السن لتحسين مظهره |
| Removable partial denture<br>_Prosthesis type_ | A removable set of replacement teeth that fills the gaps | طقم جزئي متحرك يعوّض الأسنان المفقودة ويمكن إخراجه |
| Complete denture<br>_Prosthesis type_ | A removable full set of replacement teeth | طقم أسنان كامل متحرك |
| Adjacent vital teeth<br>_Abutments_ | The healthy teeth next to the gap will support the new teeth | الأسنان السليمة المجاورة للفراغ ستحمل الأسنان الجديدة |
| Endo-treated abutment<br>_Abutments_ | A tooth that has had root canal treatment will support the new teeth | سن سبق علاج عصبه سيحمل الأسنان الجديدة |
| Implant abutment<br>_Abutments_ | A dental implant will support the new teeth | زرعة سنية ستحمل الأسنان الجديدة |
| Zirconia<br>_Material_ | Zirconia: a very strong, tooth-coloured ceramic | زيركون: خزف قوي جدًا بلون السن |
| Lithium disilicate (e.max)<br>_Material_ | A strong, natural-looking glass ceramic (e.max) | خزف زجاجي قوي بمظهر طبيعي (إيماكس) |
| PFM<br>_Material_ | A crown with a metal core and a tooth-coloured porcelain outside | تلبيسة بقلب معدني وغلاف خزفي بلون السن |
| Full gold<br>_Material_ | A crown made entirely of gold alloy, very durable | تلبيسة مصنوعة بالكامل من سبيكة ذهب، متينة جدًا |
| Composite<br>_Material_ | A tooth-coloured resin material | مادة راتنجية بلون السن |
| A1<br>_Shade_ | Tooth colour A1: a very light natural shade | لون السن أ1: درجة طبيعية فاتحة جدًا |
| A2<br>_Shade_ | Tooth colour A2: a light natural shade | لون السن أ2: درجة طبيعية فاتحة |
| A3<br>_Shade_ | Tooth colour A3: a medium natural shade | لون السن أ3: درجة طبيعية متوسطة |
| B1<br>_Shade_ | Tooth colour B1: a very light, slightly yellowish natural shade | لون السن ب1: درجة فاتحة جدًا تميل قليلًا إلى الأصفر |
| Bleach<br>_Shade_ | A very light, bright shade, like whitened teeth | درجة فاتحة ناصعة، مثل الأسنان المبيّضة |
| Custom shade<br>_Shade_ | A colour matched specially to your own teeth | لون يُختار خصيصًا ليطابق أسنانك |
| Direct chairside<br>_Provisional_ | A temporary tooth made at the chair during your visit | سن مؤقت يُصنع في العيادة أثناء الزيارة نفسها |
| Lab-processed<br>_Provisional_ | A sturdier temporary tooth made in the lab | سن مؤقت أمتن يُصنع في المختبر |
| None<br>_Provisional_ | No temporary tooth is needed | لا حاجة لسن مؤقت |

### Steps

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Diagnostic wax-up<br>_Assessment & prep_ | A wax model that shows how your new teeth will look | نموذج شمعي يوضح شكل الأسنان الجديدة |
| Shade selection<br>_Assessment & prep_ | Choosing the colour of your new teeth to match the others | اختيار لون الأسنان الجديدة لتناسب بقية أسنانك |
| Tooth preparation<br>_Assessment & prep_ | Gently reshaping the tooth so the new work fits over it | تهيئة السن وتشكيله برفق ليناسب التركيبة الجديدة |
| Gingival retraction<br>_Assessment & prep_ | Gently moving the gum aside to see and record the edge of the tooth | إبعاد اللثة برفق لرؤية حافة السن وتسجيلها بدقة |
| Core build-up<br>_Assessment & prep_ | Rebuilding the missing part of the tooth | إعادة بناء الجزء المفقود من السن |
| Final impression / scan<br>_Impression & provisional_ | A mould or digital scan of the prepared tooth, sent to the lab | طبعة أو مسح رقمي للسن بعد تهيئته، يُرسل إلى المختبر |
| Bite registration<br>_Impression & provisional_ | Recording how your upper and lower teeth meet | تسجيل كيفية التقاء الأسنان العلوية بالسفلية |
| Fabricate provisional<br>_Impression & provisional_ | Making a temporary tooth to use while the final one is made | صنع سن مؤقت يُستخدم حتى يجهز السن النهائي |
| Cement provisional<br>_Impression & provisional_ | Fixing the temporary tooth in place | تثبيت السن المؤقت في مكانه |
| Framework try-in<br>_Try-in & cementation_ | Trying in the metal frame of your new teeth to check the fit | تجربة الهيكل المعدني للأسنان الجديدة للتأكد من ملاءمته |
| Bisque / esthetic try-in<br>_Try-in & cementation_ | Trying in the new teeth before they are finished, to check fit and look | تجربة الأسنان الجديدة قبل إتمامها للتأكد من الملاءمة والمظهر |
| Occlusal adjustment<br>_Try-in & cementation_ | Small adjustments so your upper and lower teeth meet comfortably | تعديلات صغيرة لتلتقي الأسنان العلوية والسفلية بارتياح |
| Final cementation<br>_Try-in & cementation_ | Fixing your new teeth firmly in place | تثبيت الأسنان الجديدة بإحكام في مكانها |
| Polish & review<br>_Try-in & cementation_ | A final polish, then a check that everything feels comfortable | تلميع أخير ثم التأكد من أن كل شيء مريح |

### Stage names

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Assessment & prep | Checking and preparing your teeth | فحص الأسنان وتجهيزها |
| Impression & provisional | A mould or scan, and a temporary version | طبعة أو مسح رقمي ونسخة مؤقتة |
| Try-in & cementation | Trying it in and fixing it in place | تجربة التركيبة وتثبيتها في مكانها |

### Plan rows

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Prosthesis type | Type of replacement | نوع التركيبة |
| Abutments | Teeth or implants that hold it | الأسنان أو الزرعات الحاملة للتركيبة |
| Material | The material used | المادة المستخدمة |
| Shade | Tooth colour | لون الأسنان |
| Provisional | Temporary version | النسخة المؤقتة |

## Full-mouth Rehabilitation / إعادة تأهيل الفم الكامل

### Problem list

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Multiple failing restorations<br>_Teeth & restorations_ | Several fillings, crowns or bridges are worn or no longer working well | عدة حشوات أو تلبيسات أو جسور متآكلة أو لم تعد تؤدي وظيفتها جيدًا |
| Multiple missing teeth<br>_Teeth & restorations_ | Several teeth are missing | عدة أسنان مفقودة |
| Extensive caries<br>_Teeth & restorations_ | Decay has affected many of your teeth | التسوس أصاب عددًا كبيرًا من الأسنان |
| Non-restorable teeth<br>_Teeth & restorations_ | Some teeth are too damaged to repair, so they will probably need to be removed | بعض الأسنان متضررة جدًا لا يمكن إصلاحها، وغالبًا سيلزم خلعها |
| Fractured teeth<br>_Teeth & restorations_ | Some teeth are broken or cracked | بعض الأسنان مكسورة أو متشققة |
| Retained roots<br>_Teeth & restorations_ | Only the roots of some teeth remain in the gum | بقيت جذور بعض الأسنان فقط داخل اللثة |
| Endodontically treated teeth<br>_Teeth & restorations_ | Some of your teeth have had root canal treatment | سبق علاج العصب لبعض الأسنان |
| Short clinical crowns<br>_Teeth & restorations_ | The visible part of some teeth is short | الجزء الظاهر من بعض الأسنان قصير |
| Loss of vertical dimension<br>_Occlusion & TMJ_ | Your bite has become lower because teeth are worn down or missing | انخفضت العضة بسبب تآكل الأسنان أو فقدانها |
| Generalised tooth wear<br>_Occlusion & TMJ_ | Most of your teeth are worn down | معظم الأسنان متآكلة |
| Missing posterior support<br>_Occlusion & TMJ_ | The back teeth that share the chewing load are missing | الأسنان الخلفية التي تتشارك حمل المضغ مفقودة |
| Collapsed bite<br>_Occlusion & TMJ_ | Your bite has closed down and your teeth no longer meet as they should | انطبقت العضة ولم تعد الأسنان تلتقي كما ينبغي |
| Bruxism / parafunction<br>_Occlusion & TMJ_ | Grinding or clenching your teeth, often during sleep | صرير الأسنان أو الضغط عليها، غالبًا أثناء النوم |
| Occlusal interferences<br>_Occlusion & TMJ_ | Some teeth touch too early or in the wrong way when you bite | بعض الأسنان تتلامس مبكرًا أو بطريقة غير مناسبة عند العض |
| Tooth drifting or tilting<br>_Occlusion & TMJ_ | Some teeth have moved or tilted out of their usual position | تحركت بعض الأسنان أو مالت عن موضعها المعتاد |
| TMJ pain or clicking<br>_Occlusion & TMJ_ | Pain or clicking in the jaw joint, just in front of your ear | ألم أو طقطقة في مفصل الفك أمام الأذن مباشرة |
| Muscle tenderness<br>_Occlusion & TMJ_ | Tender or tired chewing muscles | ألم أو إرهاق في عضلات المضغ |
| Generalised periodontitis<br>_Periodontium_ | The gums and bone around most of your teeth are affected | اللثة والعظم حول معظم الأسنان متأثران |
| Gingival recession<br>_Periodontium_ | The gums have pulled back from some teeth | انحسرت اللثة عن بعض الأسنان |
| Mobile teeth<br>_Periodontium_ | Some teeth are loose | بعض الأسنان متحركة |
| Furcation involvement<br>_Periodontium_ | Gum disease has reached the area between the roots of some back teeth | وصل التهاب اللثة إلى المنطقة بين جذور بعض الأسنان الخلفية |
| Poor oral hygiene<br>_Periodontium_ | Plaque and tartar are building up on your teeth | يتراكم البلاك والجير على الأسنان |
| Insufficient keratinised tissue<br>_Periodontium_ | There is little firm gum tissue around some teeth | نسيج اللثة المتين حول بعض الأسنان قليل |
| Inadequate ridge bone volume<br>_Periodontium_ | There is not enough jawbone in some areas to hold implants | عظم الفك في بعض المناطق غير كافٍ لتثبيت الزرعات |
| Gingivitis<br>_Periodontium_ | Your gums are red, swollen or bleed easily | اللثة محمرّة أو متورمة أو تنزف بسهولة |
| Unesthetic smile<br>_Aesthetics & function_ | You would like your smile to look better | الرغبة في تحسين مظهر الابتسامة |
| Short or worn front teeth<br>_Aesthetics & function_ | Your front teeth look short or worn | تبدو الأسنان الأمامية قصيرة أو متآكلة |
| Discolored teeth<br>_Aesthetics & function_ | Some teeth have changed colour | تغيّر لون بعض الأسنان |
| Uneven gum line<br>_Aesthetics & function_ | The edge of your gums is uneven | حافة اللثة غير متساوية |
| Difficulty chewing<br>_Aesthetics & function_ | It is hard to chew your food comfortably | صعوبة في مضغ الطعام بارتياح |
| Speech difficulty<br>_Aesthetics & function_ | Some sounds are hard to say clearly | صعوبة في نطق بعض الأصوات بوضوح |
| Loose or ill-fitting denture<br>_Aesthetics & function_ | Your denture is loose or does not fit well | الطقم متحرك أو غير مناسب |
| Reduced lower face height<br>_Aesthetics & function_ | The lower part of your face looks shorter than before | يبدو الجزء السفلي من الوجه أقصر من السابق |

### Plan

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Worn dentition with loss of vertical dimension<br>_Diagnosis_ | Teeth worn down, which has lowered your bite | تآكل في الأسنان أدى إلى انخفاض العضة |
| Failing dentition<br>_Diagnosis_ | Many teeth and old repairs are no longer working well | عدة أسنان وترميمات قديمة لم تعد تؤدي وظيفتها جيدًا |
| Periodontally compromised dentition<br>_Diagnosis_ | The health of the gums and bone is affecting several teeth | صحة اللثة والعظم تؤثر على عدة أسنان |
| Partially edentulous arches<br>_Diagnosis_ | Some teeth are missing in the upper or lower jaw | أسنان مفقودة في الفك العلوي أو السفلي |
| Combination of the above<br>_Diagnosis_ | More than one of these problems together | أكثر من مشكلة من هذه المشكلات معًا |
| Maintain current vertical dimension<br>_Vertical dimension_ | Your bite height will stay as it is now | ستبقى العضة بارتفاعها الحالي |
| Increase by 2 mm<br>_Vertical dimension_ | Raising your bite by about 2 mm to make room for the new teeth | رفع العضة بنحو 2 مم لإفساح مكان للأسنان الجديدة |
| Increase by 3 mm<br>_Vertical dimension_ | Raising your bite by about 3 mm to make room for the new teeth | رفع العضة بنحو 3 مم لإفساح مكان للأسنان الجديدة |
| Increase by 4 mm<br>_Vertical dimension_ | Raising your bite by about 4 mm to make room for the new teeth | رفع العضة بنحو 4 مم لإفساح مكان للأسنان الجديدة |
| Increase by 5 mm<br>_Vertical dimension_ | Raising your bite by about 5 mm to make room for the new teeth | رفع العضة بنحو 5 مم لإفساح مكان للأسنان الجديدة |
| Mutually protected occlusion<br>_Occlusal scheme_ | A bite where the back teeth take the chewing and the front teeth guide the jaw | عضة تتحمل فيها الأسنان الخلفية المضغ وتوجّه الأسنان الأمامية حركة الفك |
| Canine guidance<br>_Occlusal scheme_ | Your pointed side teeth guide your jaw when it moves sideways | الأنياب توجّه الفك عند حركته إلى الجانب |
| Group function<br>_Occlusal scheme_ | Several side teeth share the load when your jaw moves sideways | عدة أسنان جانبية تتشارك الحمل عند حركة الفك إلى الجانب |
| Anterior guidance<br>_Occlusal scheme_ | Your front teeth guide the way your jaw moves | الأسنان الأمامية توجّه حركة الفك |
| Bilateral balanced occlusion<br>_Occlusal scheme_ | Teeth meet evenly on both sides, which helps keep dentures steady | تلتقي الأسنان بالتساوي من الجانبين، مما يساعد على ثبات الطقم |
| Reconstruct in centric relation<br>_Occlusal scheme_ | Rebuilding your bite from a relaxed, comfortable jaw position | إعادة بناء العضة انطلاقًا من وضع مريح ومسترخٍ للفك |
| Maintain maximum intercuspation<br>_Occlusal scheme_ | Keeping the way your teeth fit together now | الحفاظ على طريقة التقاء الأسنان الحالية |
| Full-coverage crowns<br>_Prosthesis type_ | Caps (crowns) that cover and protect each tooth | تلبيسات (تيجان) تغطي كل سن وتحميه |
| Fixed bridges<br>_Prosthesis type_ | Fixed bridges that replace missing teeth | جسور ثابتة تعوّض الأسنان المفقودة |
| Implant-supported fixed prosthesis<br>_Prosthesis type_ | Fixed teeth held in place by dental implants | أسنان ثابتة تحملها زرعات الأسنان |
| Implant-retained overdenture<br>_Prosthesis type_ | A removable denture that clips onto dental implants | طقم متحرك يثبت على زرعات الأسنان |
| Removable partial denture<br>_Prosthesis type_ | A removable set of replacement teeth that fills the gaps | طقم جزئي متحرك يعوّض الأسنان المفقودة ويمكن إخراجه |
| Complete denture<br>_Prosthesis type_ | A removable full set of replacement teeth | طقم أسنان كامل متحرك |
| Combined fixed and removable<br>_Prosthesis type_ | A mix of fixed teeth and a removable denture | مزيج من أسنان ثابتة وطقم متحرك |
| Onlays and partial coverage<br>_Prosthesis type_ | Strong custom-made fillings that cover part of a tooth | حشوات قوية مصنوعة خصيصًا تغطي جزءًا من السن |
| Treat one arch at a time<br>_Sequence & provisionals_ | Treating the upper or lower jaw first, then the other | علاج أحد الفكين أولًا ثم الفك الآخر |
| Treat quadrant by quadrant<br>_Sequence & provisionals_ | Treating one quarter of the mouth at a time | علاج ربع الفم في كل مرة |
| Full-arch provisionals first<br>_Sequence & provisionals_ | Temporary teeth for the whole jaw first, to try the new bite | أسنان مؤقتة للفك كله أولًا لتجربة العضة الجديدة |
| Upper and lower together<br>_Sequence & provisionals_ | Treating both jaws at the same time | علاج الفكين في الوقت نفسه |
| Immediate provisional on implants<br>_Sequence & provisionals_ | Temporary teeth placed on your implants during the same visit | أسنان مؤقتة تُركَّب على الزرعات خلال الزيارة نفسها |
| Staged: control, then rebuild<br>_Sequence & provisionals_ | First calming down problems, then rebuilding step by step | تهدئة المشكلات أولًا ثم إعادة البناء خطوة بخطوة |
| Night guard<br>_Maintenance_ | A guard worn at night to protect your teeth | واقٍ يُلبس ليلًا لحماية الأسنان |
| Cleaning visits every 3 months<br>_Maintenance_ | Cleaning and check-up visits every 3 months | زيارات تنظيف وفحص كل 3 أشهر |
| Review in 6 months<br>_Maintenance_ | A check-up visit in 6 months | زيارة متابعة بعد 6 أشهر |
| Annual radiographs<br>_Maintenance_ | A yearly X-ray to check your teeth, gums and bone | أشعة سنوية لمتابعة الأسنان واللثة والعظم |
| Implant maintenance<br>_Maintenance_ | Regular care visits to keep your implants healthy | زيارات عناية منتظمة للحفاظ على صحة الزرعات |
| Occlusal check at each visit<br>_Maintenance_ | Checking how your teeth meet at every visit | فحص التقاء الأسنان في كل زيارة |

### Steps

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Emergency pain relief<br>_Stabilisation & disease control_ | Treating any pain or infection first | علاج أي ألم أو التهاب أولًا |
| Caries control<br>_Stabilisation & disease control_ | Stopping decay from spreading with simple fillings | منع انتشار التسوس بحشوات بسيطة |
| Extraction of hopeless teeth<br>_Stabilisation & disease control_ | Removing teeth that cannot be saved | خلع الأسنان التي لا يمكن إنقاذها |
| Oral hygiene instruction<br>_Stabilisation & disease control_ | Showing you the best way to clean your teeth and gums | تعليمك أفضل طريقة لتنظيف الأسنان واللثة |
| Scaling and root planing<br>_Stabilisation & disease control_ | A deep clean below the gum line to calm the gums | تنظيف عميق تحت اللثة لتهدئتها |
| Full-mouth records and photos<br>_Stabilisation & disease control_ | Photos, X-rays and moulds of your whole mouth to plan your treatment | صور وأشعة وطبعات للفم كاملًا لتخطيط العلاج |
| Diagnostic wax-up<br>_Stabilisation & disease control_ | A wax model that shows how your new teeth will look | نموذج شمعي يوضح شكل الأسنان الجديدة |
| Occlusal splint<br>_Stabilisation & disease control_ | A guard you wear to relax your jaw and protect your teeth | واقٍ يُلبس لإراحة الفك وحماية الأسنان |
| Diagnostic mock-up<br>_Stabilisation & disease control_ | Trying the new tooth shapes in your mouth before any treatment | تجربة أشكال الأسنان الجديدة في الفم قبل بدء العلاج |
| Root canal treatment<br>_Endodontic & periodontal treatment_ | Treating the nerve of the tooth to save it | علاج عصب السن للحفاظ عليه |
| Root canal retreatment<br>_Endodontic & periodontal treatment_ | Treating the nerve of a tooth again to clear a lasting infection | إعادة علاج عصب السن للتخلص من التهاب مستمر |
| Post and core build-up<br>_Endodontic & periodontal treatment_ | Rebuilding the inside of a weak tooth so it can hold a crown | إعادة بناء داخل السن الضعيف ليحمل التلبيسة |
| Non-surgical periodontal therapy<br>_Endodontic & periodontal treatment_ | Careful cleaning of the gums and roots to help your gums heal | تنظيف دقيق للثة والجذور لمساعدة اللثة على الالتئام |
| Periodontal re-evaluation<br>_Endodontic & periodontal treatment_ | Check-up: how your gums are doing after treatment | فحص للاطمئنان على حالة اللثة بعد العلاج |
| Periodontal surgery<br>_Endodontic & periodontal treatment_ | A gum operation to treat deeper gum problems | عملية في اللثة لعلاج مشكلات اللثة الأعمق |
| Crown lengthening<br>_Endodontic & periodontal treatment_ | Reshaping the gum so more of the tooth shows, to hold a filling or crown | إعادة تشكيل اللثة ليظهر جزء أكبر من السن لتثبيت حشو أو تلبيسة |
| Gum grafting<br>_Endodontic & periodontal treatment_ | Adding a small piece of gum tissue to cover exposed roots | إضافة قطعة صغيرة من نسيج اللثة لتغطية الجذور المكشوفة |
| Implant placement<br>_Surgery & implants_ | Placing the implants in the jawbone | وضع الزرعات في عظم الفك |
| Immediate implant<br>_Surgery & implants_ | Placing an implant right after a tooth is removed | وضع زرعة مباشرة بعد خلع السن |
| Bone grafting<br>_Surgery & implants_ | Adding bone material where the jawbone needs building up | إضافة مادة عظمية حيث يحتاج العظم إلى تدعيم |
| Sinus lift<br>_Surgery & implants_ | Raising the floor of the sinus to make room for more bone | رفع قاع الجيب الأنفي لإتاحة مساحة لمزيد من العظم |
| Ridge augmentation<br>_Surgery & implants_ | Building up the jaw ridge so it can hold implants | تدعيم حافة الفك لتحمل الزرعات |
| Healing and osseointegration<br>_Surgery & implants_ | Waiting while the implants bond with your bone | فترة انتظار تلتحم خلالها الزرعات بالعظم |
| Implant uncovering<br>_Surgery & implants_ | A small step to uncover the implants so teeth can be attached | خطوة صغيرة لكشف الزرعات تمهيدًا لتركيب الأسنان |
| Soft tissue contouring<br>_Surgery & implants_ | Shaping the gum around the implants for a natural look | تشكيل اللثة حول الزرعات لمظهر طبيعي |
| Tooth preparation<br>_Provisional restorations_ | Gently reshaping the tooth so the new work fits over it | تهيئة السن وتشكيله برفق ليناسب التركيبة الجديدة |
| Full-arch provisional restorations<br>_Provisional restorations_ | Temporary teeth for the whole upper or lower jaw | أسنان مؤقتة للفك العلوي أو السفلي كاملًا |
| Increase vertical dimension on provisionals<br>_Provisional restorations_ | Setting the new bite height on your temporary teeth | ضبط ارتفاع العضة الجديد على الأسنان المؤقتة |
| Aesthetic and phonetic check<br>_Provisional restorations_ | Checking how the new teeth look and how you speak with them | التأكد من مظهر الأسنان الجديدة ووضوح النطق بها |
| Bite registration<br>_Provisional restorations_ | Recording how your upper and lower teeth meet | تسجيل كيفية التقاء الأسنان العلوية بالسفلية |
| Provisional adjustment<br>_Provisional restorations_ | Small changes to the temporary teeth until they feel comfortable | تعديلات صغيرة على الأسنان المؤقتة حتى تصبح مريحة |
| Adaptation period<br>_Provisional restorations_ | A period of getting used to your new bite | فترة للتعوّد على العضة الجديدة |
| Provisional review<br>_Provisional restorations_ | A check-up visit to see how the temporary teeth are working | زيارة متابعة لمعرفة أداء الأسنان المؤقتة |
| Final impressions or scans<br>_Definitive prosthetics_ | A mould or digital scan of your teeth, sent to the lab | طبعة أو مسح رقمي للأسنان يُرسل إلى المختبر |
| Facebow and bite registration<br>_Definitive prosthetics_ | Recording the position of your jaw and how your teeth meet | تسجيل وضع الفك وكيفية التقاء الأسنان |
| Framework try-in<br>_Definitive prosthetics_ | Trying in the metal frame of your new teeth to check the fit | تجربة الهيكل المعدني للأسنان الجديدة للتأكد من ملاءمته |
| Bisque try-in<br>_Definitive prosthetics_ | Trying in the new teeth before they are finished, to check fit and look | تجربة الأسنان الجديدة قبل إتمامها للتأكد من الملاءمة والمظهر |
| Definitive crowns and bridges<br>_Definitive prosthetics_ | Fitting your final crowns and bridges | تركيب التلبيسات والجسور النهائية |
| Implant-supported prostheses<br>_Definitive prosthetics_ | Attaching your new teeth to the implants | تثبيت الأسنان الجديدة على الزرعات |
| Overdenture delivery<br>_Definitive prosthetics_ | Fitting your denture that clips onto implants | تركيب الطقم الذي يثبت على الزرعات |
| Removable denture delivery<br>_Definitive prosthetics_ | Fitting your removable denture | تركيب الطقم المتحرك |
| Final cementation or delivery<br>_Definitive prosthetics_ | Fixing your new teeth firmly in place | تثبيت الأسنان الجديدة بإحكام في مكانها |
| Occlusal adjustment<br>_Occlusion check & maintenance_ | Small adjustments so your upper and lower teeth meet comfortably | تعديلات صغيرة لتلتقي الأسنان العلوية والسفلية بارتياح |
| Night guard delivery<br>_Occlusion check & maintenance_ | Giving you a guard to wear at night to protect your new teeth | تسليمك واقيًا يُلبس ليلًا لحماية الأسنان الجديدة |
| Post-insertion review<br>_Occlusion check & maintenance_ | A check-up visit after your new teeth are fitted | زيارة متابعة بعد تركيب الأسنان الجديدة |
| Radiographic review<br>_Occlusion check & maintenance_ | X-rays to check your teeth, implants and bone | أشعة لفحص الأسنان والزرعات والعظم |
| Hygiene and maintenance visit<br>_Occlusion check & maintenance_ | A cleaning visit to keep everything healthy | زيارة تنظيف للحفاظ على صحة كل شيء |
| Implant check and cleaning<br>_Occlusion check & maintenance_ | Checking and cleaning around your implants | فحص وتنظيف المنطقة حول الزرعات |
| Six-month review<br>_Occlusion check & maintenance_ | A check-up visit six months later | زيارة متابعة بعد ستة أشهر |
| Annual review<br>_Occlusion check & maintenance_ | A yearly check-up visit | زيارة متابعة سنوية |

### Stage names

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Stabilisation & disease control | Calming down problems and protecting your teeth | تهدئة المشكلات وحماية الأسنان |
| Endodontic & periodontal treatment | Treating the nerves of teeth and your gums | علاج أعصاب الأسنان واللثة |
| Surgery & implants | Preparing the jaw and placing implants | تهيئة الفك ووضع الزرعات |
| Provisional restorations | Temporary teeth to try your new bite | أسنان مؤقتة لتجربة العضة الجديدة |
| Definitive prosthetics | Your final new teeth | أسنانك الجديدة النهائية |
| Occlusion check & maintenance | Checking your bite and keeping everything healthy | فحص العضة والحفاظ على صحة كل شيء |

### Plan rows

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Diagnosis | What we found | ما وجدناه |
| Vertical dimension | Height of your bite | ارتفاع العضة |
| Occlusal scheme | How your teeth will meet | طريقة التقاء الأسنان |
| Prosthesis type | Type of replacement | نوع التركيبة |
| Sequence & provisionals | Order of treatment and temporary teeth | ترتيب العلاج والأسنان المؤقتة |
| Maintenance | Looking after the result | الحفاظ على النتيجة |

_Also used again, with the same words as above: Collapsed bite (Plan)._

## Implantology / زراعة الأسنان

### Problem list

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Single-tooth gap<br>_Edentulous site_ | One tooth is missing, leaving a single gap | سن واحد مفقود، ويوجد فراغ واحد |
| Multiple-tooth gap<br>_Edentulous site_ | Several teeth are missing next to each other | عدة أسنان متجاورة مفقودة |
| Free-end saddle<br>_Edentulous site_ | Teeth are missing at the very back of the jaw, with no tooth behind the gap | أسنان مفقودة في آخر الفك دون وجود سن خلف الفراغ |
| Full-arch edentulous<br>_Edentulous site_ | All the teeth in this jaw are missing | جميع أسنان هذا الفك مفقودة |
| Immediate (post-extraction)<br>_Edentulous site_ | A tooth has just been, or is about to be, removed, leaving a fresh socket | سن خُلع للتو أو سيُخلع قريبًا، ومكانه ما زال حديثًا |
| Adequate bone volume<br>_Bone & soft tissue_ | There is enough bone to hold an implant | يوجد عظم كافٍ لتثبيت الزرعة |
| Insufficient bone width<br>_Bone & soft tissue_ | The jawbone is too thin for an implant unless it is built up first | عظم الفك رفيع جدًا للزرعة ما لم يُدعَّم أولًا |
| Insufficient bone height<br>_Bone & soft tissue_ | The jawbone is too short for an implant unless it is built up first | عظم الفك قصير جدًا للزرعة ما لم يُدعَّم أولًا |
| Sinus proximity<br>_Bone & soft tissue_ | The upper jawbone is close to the sinus, the air space above it | عظم الفك العلوي قريب من الجيب الأنفي، وهو الفراغ الهوائي فوقه |
| IAN canal proximity<br>_Bone & soft tissue_ | The lower jawbone is close to the main nerve that runs through it | عظم الفك السفلي قريب من العصب الرئيسي الذي يمر داخله |
| Adequate keratinized tissue<br>_Bone & soft tissue_ | There is enough firm, healthy gum around the site | يوجد قدر كافٍ من اللثة المتينة السليمة حول الموضع |
| Thin biotype<br>_Bone & soft tissue_ | The gum here is thin and delicate | اللثة هنا رقيقة وحساسة |
| Adjacent tooth angulation<br>_Findings_ | The neighbouring teeth lean towards the gap | الأسنان المجاورة مائلة نحو الفراغ |
| Reduced inter-arch space<br>_Findings_ | There is limited room between your upper and lower teeth | المساحة بين الأسنان العلوية والسفلية محدودة |
| Parafunction<br>_Findings_ | Grinding or clenching your teeth, which adds extra force on implants | صرير الأسنان أو الضغط عليها، مما يزيد الحمل على الزرعات |
| Good oral hygiene<br>_Findings_ | Your teeth and gums are well cleaned, which supports healing | الأسنان واللثة نظيفة جيدًا، مما يدعم الالتئام |
| Active periodontitis<br>_Findings_ | Active gum inflammation that needs treatment before implants | التهاب لثة نشط يحتاج إلى علاج قبل الزرعات |

### Plan

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Bone-level<br>_Implant system_ | An implant whose top sits level with the bone | زرعة يكون رأسها في مستوى العظم |
| Tissue-level<br>_Implant system_ | An implant whose top sits level with the gum | زرعة يكون رأسها في مستوى اللثة |
| Narrow diameter<br>_Implant system_ | A thinner implant, for a narrow space | زرعة أرفع لمساحة ضيقة |
| Standard diameter<br>_Implant system_ | A standard-width implant | زرعة بعرض قياسي |
| Wide diameter<br>_Implant system_ | A wider implant, for more support in a larger space | زرعة أعرض لدعم أكبر في مساحة أوسع |
| None<br>_Bone augmentation_ | No extra bone building is needed | لا حاجة لتدعيم العظم |
| GBR / bone graft<br>_Bone augmentation_ | Building up the jawbone with a graft and a protective membrane | تدعيم عظم الفك بطعم وغشاء واقٍ |
| Sinus lift<br>_Bone augmentation_ | Raising the floor of the sinus to make room for more bone | رفع قاع الجيب الأنفي لإتاحة مساحة لمزيد من العظم |
| Ridge split<br>_Bone augmentation_ | Gently widening a thin jawbone to make room for an implant | توسيع عظم الفك الرفيع برفق لإتاحة مساحة للزرعة |
| Immediate<br>_Loading protocol_ | The new tooth is attached on the day of the implant surgery | يُركَّب السن الجديد في يوم جراحة الزرعة نفسه |
| Early<br>_Loading protocol_ | The new tooth is attached after a few weeks | يُركَّب السن الجديد بعد بضعة أسابيع |
| Delayed / conventional<br>_Loading protocol_ | The new tooth is attached after the implant has healed, usually months later | يُركَّب السن الجديد بعد التئام الزرعة، وعادةً بعد أشهر |
| Screw-retained crown<br>_Prosthesis_ | A new tooth held onto the implant by a small screw | سن جديد يُثبَّت على الزرعة بمسمار صغير |
| Cement-retained crown<br>_Prosthesis_ | A new tooth fixed onto the implant with dental cement | سن جديد يُثبَّت على الزرعة بمادة لاصقة طبية |
| Implant bridge<br>_Prosthesis_ | A fixed bridge of several teeth held by two or more implants | جسر ثابت لعدة أسنان تحمله زرعتان أو أكثر |
| All-on-4<br>_Prosthesis_ | A full fixed set of teeth held by just 4 implants | طقم أسنان ثابت كامل تحمله 4 زرعات فقط |
| Overdenture<br>_Prosthesis_ | A removable denture that clips onto implants so it stays firmly in place | طقم متحرك يثبت على الزرعات فيبقى مستقرًا في مكانه |
| Review in 1 week<br>_Follow-up_ | A check-up visit in 1 week | زيارة متابعة بعد أسبوع |
| Osseointegration at 3–6 months<br>_Follow-up_ | A check at 3 to 6 months to see that the implant has bonded with the bone | فحص بعد 3 إلى 6 أشهر للتأكد من اندماج الزرعة بالعظم |
| Annual maintenance<br>_Follow-up_ | A yearly check-up to keep the implant and gums healthy | فحص سنوي للحفاظ على صحة الزرعة واللثة |

### Steps

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| CBCT assessment<br>_Planning_ | A 3D X-ray scan to study your jawbone | أشعة مقطعية ثلاثية الأبعاد لدراسة عظم الفك |
| Surgical guide<br>_Planning_ | A custom guide that helps place the implant in the planned position | قالب مصنوع خصيصًا يساعد في وضع الزرعة في الموضع المخطط |
| Prosthetically driven planning<br>_Planning_ | Planning the implant position around the tooth that will go on it | تخطيط موضع الزرعة بحسب السن الذي سيُركَّب عليها |
| Medical assessment<br>_Planning_ | Reviewing your health to make sure implant surgery is safe for you | مراجعة حالتك الصحية للتأكد من أن جراحة الزرعة آمنة لك |
| Consent<br>_Planning_ | Going through the plan with you and getting your agreement | شرح الخطة لك وأخذ موافقتك عليها |
| Flap / flapless<br>_Surgical placement_ | Reaching the bone by lifting the gum, or through a small opening without lifting it | الوصول إلى العظم برفع اللثة أو عبر فتحة صغيرة دون رفعها |
| Osteotomy<br>_Surgical placement_ | Preparing a small channel in the bone for the implant | تجهيز قناة صغيرة في العظم لاستقبال الزرعة |
| Implant placement<br>_Surgical placement_ | Placing the implant in the jawbone | وضع الزرعة في عظم الفك |
| Bone graft<br>_Surgical placement_ | Adding bone material where the jawbone needs building up | إضافة مادة عظمية حيث يحتاج العظم إلى تدعيم |
| Cover screw / healing abutment<br>_Surgical placement_ | Closing the implant with a small cap while it heals | تغطية الزرعة بغطاء صغير أثناء الالتئام |
| Osseointegration check<br>_Prosthetic & review_ | Checking that the implant has bonded firmly with the bone | التأكد من أن الزرعة اندمجت جيدًا بالعظم |
| Impression / scan<br>_Prosthetic & review_ | A mould or digital scan of the implant, to make your new tooth | طبعة أو مسح رقمي للزرعة لصنع السن الجديد |
| Abutment selection<br>_Prosthetic & review_ | Choosing the small connector that joins the implant to your new tooth | اختيار الوصلة الصغيرة التي تربط الزرعة بالسن الجديد |
| Deliver crown / bridge<br>_Prosthetic & review_ | Fitting your new tooth or bridge onto the implant | تركيب السن الجديد أو الجسر على الزرعة |
| Occlusal check<br>_Prosthetic & review_ | Checking that your teeth meet comfortably when you bite | التأكد من أن الأسنان تلتقي بارتياح عند العض |
| Maintenance recall<br>_Prosthetic & review_ | Regular check-ups to keep your implant and gums healthy | زيارات متابعة منتظمة للحفاظ على صحة الزرعة واللثة |

### Stage names

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Planning | Planning your treatment | تخطيط العلاج |
| Surgical placement | Placing the implant | وضع الزرعة |
| Prosthetic & review | Fitting the new tooth and a check-up | تركيب السن الجديد وفحص المتابعة |

### Plan rows

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Implant system | Type of implant | نوع الزرعة |
| Bone augmentation | Building up the bone | تعويض العظم |
| Loading protocol | When the new tooth is fitted | موعد تركيب السن الجديد |
| Prosthesis | The new tooth or teeth | السن أو الأسنان الجديدة |
| Follow-up | Check-up visits | زيارات المتابعة |

_Also used again, with the same words as above: Sinus lift (Steps)._

## Oral Surgery / جراحة الفم

### Problem list

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Impacted 3rd molar<br>_Diagnosis_ | A wisdom tooth is stuck under the gum or bone and cannot come through properly | ضرس عقل محبوس تحت اللثة أو العظم ولا يستطيع الظهور بشكل سليم |
| Impacted canine<br>_Diagnosis_ | An eye tooth (canine) is stuck under the gum and has not come through | ناب محبوس تحت اللثة ولم يظهر في الفم |
| Retained root<br>_Diagnosis_ | Only the root of a tooth remains in the gum | بقي جذر السن فقط داخل اللثة |
| Periapical cyst<br>_Diagnosis_ | A fluid-filled sac at the tip of a tooth root | كيس مملوء بسائل عند طرف جذر السن |
| Dentigerous cyst<br>_Diagnosis_ | A fluid-filled sac around the crown of a tooth that has not come through | كيس مملوء بسائل حول تاج سن لم يظهر بعد |
| Odontogenic infection<br>_Diagnosis_ | An infection that started from a tooth | التهاب جرثومي مصدره سن |
| Soft-tissue lesion<br>_Diagnosis_ | A change or lump in the soft lining of the mouth | تغيّر أو كتلة في الأنسجة الرخوة المبطّنة للفم |
| Pericoronitis<br>_Clinical / Radiographic_ | Sore, swollen gum around a tooth that has only partly come through | لثة مؤلمة ومنتفخة حول سن لم يظهر كاملًا |
| Deep caries / non-restorable<br>_Clinical / Radiographic_ | Decay so deep that the tooth cannot be repaired | تسوس عميق جدًا لا يمكن معه إصلاح السن |
| Proximity to IAN canal<br>_Clinical / Radiographic_ | The tooth roots are close to the main nerve in the lower jaw | جذور السن قريبة من العصب الرئيسي في الفك السفلي |
| Sinus proximity<br>_Clinical / Radiographic_ | The tooth roots are close to the sinus above them | جذور السن قريبة من الجيب الأنفي فوقها |
| Bony expansion<br>_Clinical / Radiographic_ | The jawbone is swollen outwards in this area | عظم الفك منتفخ إلى الخارج في هذه المنطقة |
| Radiolucency<br>_Clinical / Radiographic_ | A dark area in the bone on the X-ray | منطقة داكنة في العظم على الأشعة |
| Tooth mobility<br>_Clinical / Radiographic_ | The tooth is loose | السن متحرك |
| Fit & well<br>_Medical considerations_ | Your general health is good | حالتك الصحية العامة جيدة |
| Anticoagulant therapy<br>_Medical considerations_ | Blood-thinning medicine, so bleeding needs extra care | دواء مميّع للدم، لذا يحتاج النزف إلى عناية إضافية |
| Diabetes<br>_Medical considerations_ | Diabetes, which can slow healing and needs extra care | السكري، وقد يبطّئ الالتئام ويحتاج إلى عناية إضافية |
| Bisphosphonates<br>_Medical considerations_ | Medicine for bone strength, which needs special care around extractions | دواء لتقوية العظام يحتاج إلى عناية خاصة عند الخلع |
| Immunocompromised<br>_Medical considerations_ | Your body’s defences are lower than usual, so we take extra care | مناعة الجسم أقل من المعتاد، لذا نتّخذ عناية إضافية |
| Cardiac history<br>_Medical considerations_ | A history of heart problems, so we take extra care | تاريخ مرضي في القلب، لذا نتّخذ عناية إضافية |

### Plan

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Simple extraction<br>_Procedure_ | Removing the tooth with simple instruments, without cutting the gum | خلع السن بأدوات بسيطة دون شق اللثة |
| Surgical extraction<br>_Procedure_ | Removing the tooth through a small operation that opens the gum | خلع السن بعملية صغيرة تُفتح فيها اللثة |
| Impacted 3rd molar removal<br>_Procedure_ | A small operation to remove a wisdom tooth that is stuck under the gum | عملية صغيرة لخلع ضرس عقل محبوس تحت اللثة |
| Surgical exposure<br>_Procedure_ | A small procedure to uncover a tooth that is buried under the gum | إجراء بسيط لكشف سن مدفون تحت اللثة |
| Biopsy<br>_Procedure_ | Taking a tiny sample of tissue to look at under the microscope | أخذ عينة صغيرة من النسيج لفحصها تحت المجهر |
| Cyst enucleation<br>_Procedure_ | A small operation to remove a fluid-filled sac from the bone | عملية صغيرة لإزالة كيس مملوء بسائل من العظم |
| Apicoectomy<br>_Procedure_ | A small operation to remove the tip of the root and seal it | عملية صغيرة لإزالة طرف الجذر وسدّه |
| Local<br>_Anesthesia_ | Only the treated area is numbed, and you stay awake | تخدير المنطقة المعالَجة فقط مع بقاء الوعي كاملًا |
| Local + sedation<br>_Anesthesia_ | The area is numbed, plus medicine that makes you calm and sleepy | تخدير المنطقة مع دواء مهدّئ يمنح الهدوء والنعاس |
| General anesthesia<br>_Anesthesia_ | General anaesthesia: you are fully asleep for the whole procedure | تخدير عام: نوم كامل أثناء الإجراء كله |
| None<br>_Bone management_ | No work on the bone is needed | لا حاجة لأي عمل على العظم |
| Bone removal<br>_Bone management_ | Removing a little bone to reach the tooth | إزالة جزء صغير من العظم للوصول إلى السن |
| Bone graft / socket preservation<br>_Bone management_ | Placing bone material in the socket so the bone does not shrink | وضع مادة عظمية في مكان السن للحفاظ على حجم العظم |
| Primary closure<br>_Closure_ | Closing the gum fully over the wound | إغلاق اللثة بالكامل فوق الجرح |
| Sutures<br>_Closure_ | Stitches to hold the gum in place while it heals | غرز لتثبيت اللثة في مكانها أثناء الالتئام |
| Open socket<br>_Closure_ | Leaving the socket open to heal naturally | ترك مكان السن مفتوحًا ليلتئم طبيعيًا |
| Review in 1 week<br>_Follow-up_ | A check-up visit in 1 week | زيارة متابعة بعد أسبوع |
| Suture removal<br>_Follow-up_ | Taking out the stitches | إزالة الغرز |
| Histopathology<br>_Follow-up_ | Sending the sample to a laboratory to find out exactly what it is | إرسال العينة إلى المختبر لمعرفة طبيعتها بدقة |

### Steps

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| History & examination<br>_Assessment_ | Asking about your health and examining your mouth | السؤال عن حالتك الصحية وفحص الفم |
| Radiographic / CBCT assessment<br>_Assessment_ | Studying your X-rays or 3D scan to plan safely | دراسة الأشعة أو المسح ثلاثي الأبعاد للتخطيط بأمان |
| Medical risk assessment<br>_Assessment_ | Checking your health and medicines to keep the procedure safe | مراجعة حالتك الصحية وأدويتك لجعل الإجراء آمنًا |
| Consent<br>_Assessment_ | Going through the plan with you and getting your agreement | شرح الخطة لك وأخذ موافقتك عليها |
| Local anesthesia<br>_Procedure_ | Numbing the area so the treatment is comfortable | تخدير المنطقة ليكون العلاج مريحًا |
| Flap raised<br>_Procedure_ | Gently lifting the gum to reach the tooth or bone | رفع اللثة برفق للوصول إلى السن أو العظم |
| Tooth sectioning<br>_Procedure_ | Dividing the tooth into pieces so it comes out more easily | تقسيم السن إلى أجزاء ليسهل إخراجه |
| Delivery / enucleation<br>_Procedure_ | Taking out the tooth or the cyst | إخراج السن أو الكيس |
| Socket debridement<br>_Procedure_ | Cleaning the area where the tooth was | تنظيف مكان السن بعد إخراجه |
| Hemostasis achieved<br>_Post-op & follow-up_ | Making sure the bleeding has stopped | التأكد من توقف النزف |
| Suturing<br>_Post-op & follow-up_ | Closing the wound with stitches | إغلاق الجرح بالغرز |
| Post-op instructions<br>_Post-op & follow-up_ | Explaining how to look after the area while it heals | شرح كيفية العناية بالمنطقة أثناء الالتئام |
| Analgesics / antibiotics<br>_Post-op & follow-up_ | Medicines for pain relief and, if needed, to prevent infection | أدوية لتخفيف الألم، ومضاد حيوي عند الحاجة |
| Review & suture removal<br>_Post-op & follow-up_ | A check-up visit, and taking out the stitches | زيارة متابعة وإزالة الغرز |

### Stage names

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Assessment | Checking before the procedure | الفحص قبل الإجراء |
| Procedure | The procedure | الإجراء الجراحي |
| Post-op & follow-up | Healing and check-ups afterwards | التعافي وزيارات المتابعة بعد الجراحة |

### Plan rows

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Procedure | The procedure | الإجراء |
| Anesthesia | Numbing or sedation | تخدير المنطقة أو المهدّئ |
| Bone management | Looking after the bone | التعامل مع العظم |
| Closure | Closing the area | إغلاق المنطقة |
| Follow-up | Check-up visits | زيارات المتابعة |

_Also used again, with the same words as above: Bone removal (Steps)._

## Pedodontics / طب أسنان الأطفال

### Problem list

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Cooperative<br>_Behaviour_ | Your child is relaxed and cooperates well | طفلك هادئ ويتعاون جيدًا |
| Anxious<br>_Behaviour_ | Your child feels nervous about dental visits | طفلك قلق من زيارة الأسنان |
| Pre-cooperative<br>_Behaviour_ | Your child is too young to cooperate fully yet | طفلك صغير على التعاون الكامل في الوقت الحالي |
| Uncooperative<br>_Behaviour_ | Your child finds it hard to stay calm and still during treatment | يصعب على طفلك الهدوء والثبات أثناء العلاج |
| Special needs<br>_Behaviour_ | Your child has special needs, so we adapt the care to them | لدى طفلك احتياجات خاصة، لذا نهيّئ الرعاية بما يناسبها |
| Early childhood caries<br>_Dental findings_ | Tooth decay in the baby teeth of a very young child | تسوس في الأسنان اللبنية لطفل صغير جدًا |
| Rampant caries<br>_Dental findings_ | Decay affecting many teeth at the same time | تسوس يصيب عدة أسنان في وقت واحد |
| Deep carious lesion<br>_Dental findings_ | A deep cavity close to the nerve of the tooth | تسوس عميق قريب من عصب السن |
| Pulpally involved tooth<br>_Dental findings_ | Decay has reached the nerve of the tooth | وصل التسوس إلى عصب السن |
| Retained primary tooth<br>_Dental findings_ | A baby tooth that is still in place when it should have fallen out | سن لبني ما زال في مكانه رغم أن موعد سقوطه قد حان |
| Ectopic eruption<br>_Dental findings_ | A tooth is coming through in the wrong place or direction | سن يظهر في مكان أو اتجاه غير صحيح |
| Enamel hypoplasia<br>_Dental findings_ | The hard outer layer of the tooth (enamel) is thin or weak | الطبقة الخارجية الصلبة للسن (المينا) رقيقة أو ضعيفة |
| Traumatized tooth<br>_Dental findings_ | A tooth that has been injured, for example by a fall or a knock | سن تعرّض لإصابة، مثل سقطة أو ضربة |
| Low risk<br>_Caries risk_ | Your child has a low chance of new tooth decay | احتمال ظهور تسوس جديد عند طفلك منخفض |
| Moderate risk<br>_Caries risk_ | Your child has a moderate chance of new tooth decay | احتمال ظهور تسوس جديد عند طفلك متوسط |
| High risk<br>_Caries risk_ | Your child has a high chance of new tooth decay, so extra prevention helps | احتمال ظهور تسوس جديد عند طفلك مرتفع، لذا تفيد الوقاية الإضافية |
| Frequent sugar intake<br>_Caries risk_ | Frequent sugary snacks or drinks, which make decay more likely | كثرة السكريات في الأكل والشرب تزيد احتمال التسوس |
| Poor plaque control<br>_Caries risk_ | Plaque is not being cleared well enough from the teeth | لا تُزال طبقة البلاك عن الأسنان بما يكفي |
| Nighttime bottle<br>_Caries risk_ | Milk or sweet drinks in a bottle at night, which can harm baby teeth | الرضاعة بالزجاجة ليلًا بالحليب أو مشروب محلّى، وقد تضر الأسنان اللبنية |

### Plan

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Tell-show-do<br>_Behaviour management_ | Explaining, showing, then doing each step gently so your child feels safe | شرح كل خطوة ثم عرضها ثم تنفيذها بلطف ليشعر طفلك بالأمان |
| Positive reinforcement<br>_Behaviour management_ | Praise and small rewards to help your child feel confident | الثناء ومكافآت صغيرة لتعزيز ثقة طفلك بنفسه |
| Nitrous oxide sedation<br>_Behaviour management_ | A mild relaxing gas through a small nose mask that helps your child stay calm | غاز مهدّئ خفيف عبر قناع صغير على الأنف يساعد طفلك على الهدوء |
| GA<br>_Behaviour management_ | Treatment while your child is fully asleep under general anaesthesia | علاج طفلك أثناء نومه الكامل تحت تخدير عام |
| Parental presence<br>_Behaviour management_ | A parent stays with your child during treatment | وجود أحد الوالدين مع الطفل أثناء العلاج |
| Fluoride varnish<br>_Preventive_ | A protective coating painted on the teeth to make them stronger | طبقة واقية تُدهن على الأسنان لتقويتها |
| Sealants<br>_Preventive_ | A thin protective coating on the chewing surfaces of the back teeth | طبقة رقيقة واقية على أسطح المضغ في الأضراس |
| Diet advice<br>_Preventive_ | Advice on food and drinks that are kind to teeth | نصائح حول الأطعمة والمشروبات الصديقة للأسنان |
| Composite<br>_Restorative_ | A tooth-coloured filling | حشو بلون السن |
| GIC<br>_Restorative_ | A filling that gives off fluoride to help protect the tooth | حشو يُطلق الفلورايد للمساعدة في حماية السن |
| Stainless steel crown<br>_Restorative_ | A strong metal cap (crown) that covers and protects a baby tooth | تلبيسة (تاج) معدنية قوية تغطي السن اللبني وتحميه |
| Strip crown<br>_Restorative_ | A tooth-coloured cap (crown) that rebuilds a front tooth | تلبيسة (تاج) بلون السن تعيد بناء سن أمامي |
| Indirect pulp cap<br>_Pulp therapy_ | Protecting the nerve by sealing the deepest part of the cavity with a medicated lining | حماية العصب بسدّ أعمق جزء من التجويف ببطانة علاجية |
| Pulpotomy<br>_Pulp therapy_ | Removing the affected top part of the nerve of a baby tooth, to keep the tooth | إزالة الجزء العلوي المصاب من عصب السن اللبني للحفاظ عليه |
| Pulpectomy<br>_Pulp therapy_ | Cleaning the whole nerve out of the root canals of a baby tooth | تنظيف العصب بالكامل من قنوات جذر السن اللبني |
| Extraction<br>_Pulp therapy_ | Removing the tooth | خلع السن |
| Band & loop<br>_Space management_ | A small metal ring and wire that keeps the space of a missing baby tooth | حلقة معدنية صغيرة وسلك يحفظان مكان سن لبني مفقود |
| Lingual arch<br>_Space management_ | A thin wire behind the lower teeth that keeps space for the teeth to come | سلك رفيع خلف الأسنان السفلية يحفظ المساحة للأسنان القادمة |
| Distal shoe<br>_Space management_ | A small space holder that guides the first adult back tooth into place | حافظ مسافة صغير يوجّه أول ضرس دائم إلى مكانه |
| None<br>_Space management_ | No space holder is needed | لا حاجة لحافظ مسافة |

### Steps

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Oral hygiene instruction<br>_Preventive_ | Showing you and your child the best way to brush and clean | توضيح أفضل طريقة لتنظيف الأسنان لك ولطفلك |
| Diet counseling<br>_Preventive_ | Talking about food and drinks that are kind to teeth | الحديث عن الأطعمة والمشروبات الصديقة للأسنان |
| Fluoride application<br>_Preventive_ | Applying fluoride to make the teeth stronger | وضع الفلورايد لتقوية الأسنان |
| Fissure sealants<br>_Preventive_ | A thin protective coating on the chewing surfaces of the back teeth | طبقة رقيقة واقية على أسطح المضغ في الأضراس |
| Parental guidance<br>_Preventive_ | Advice for parents on caring for their child’s teeth at home | نصائح للوالدين حول العناية بأسنان الطفل في المنزل |
| Composite / GIC restoration<br>_Restorative / pulp_ | Filling the cavity with a tooth-coloured or fluoride-releasing filling | حشو التجويف بحشو بلون السن أو حشو يُطلق الفلورايد |
| Space maintainer<br>_Follow-up_ | Fitting a small device that keeps room for the adult tooth | تركيب جهاز صغير يحفظ المكان للسن الدائم |
| Recall in 3 months<br>_Follow-up_ | A check-up visit in 3 months | زيارة متابعة بعد 3 أشهر |
| Recall in 6 months<br>_Follow-up_ | A check-up visit in 6 months | زيارة متابعة بعد 6 أشهر |
| Behaviour reinforcement<br>_Follow-up_ | Encouraging and praising your child to build confidence at the dentist | تشجيع الطفل ومدحه لبناء ثقته بعيادة الأسنان |

### Stage names

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Preventive | Protecting your child's teeth | حماية أسنان طفلك |
| Restorative / pulp | Repairing teeth and treating the nerve | إصلاح الأسنان وعلاج العصب |
| Follow-up | Check-up visits | زيارات المتابعة |

### Plan rows

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Behaviour management | Helping your child feel at ease | مساعدة طفلك على الشعور بالراحة |
| Preventive | Protection for the teeth | حماية الأسنان |
| Restorative | Repairing teeth | إصلاح الأسنان |
| Pulp therapy | Treating the nerve of the tooth | علاج عصب السن |
| Space management | Keeping room for the adult teeth | الحفاظ على مساحة للأسنان الدائمة |

_Also used again, with the same words as above: Stainless steel crown (Steps), Indirect pulp cap (Steps), Pulpotomy (Steps), Pulpectomy (Steps), Extraction (Steps)._

## Cosmetic / Smile / التجميل وتصميم الابتسامة

### Problem list

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Discoloration<br>_Esthetic concerns_ | Your teeth have changed colour or look stained | تغيّر لون الأسنان أو ظهرت عليها بقع |
| Diastema / gaps<br>_Esthetic concerns_ | There are gaps between your teeth | توجد فراغات بين الأسنان |
| Chipped / worn edges<br>_Esthetic concerns_ | The edges of your teeth are chipped or worn | حواف الأسنان مكسورة أو متآكلة |
| Misaligned teeth<br>_Esthetic concerns_ | Some of your teeth are not lined up evenly | بعض الأسنان غير مصطفّة بانتظام |
| Short teeth<br>_Esthetic concerns_ | Your teeth look short | تبدو الأسنان قصيرة |
| Gummy smile<br>_Esthetic concerns_ | A lot of gum shows when you smile | يظهر جزء كبير من اللثة عند الابتسام |
| Uneven smile line<br>_Esthetic concerns_ | The edges of your teeth do not follow a smooth curve when you smile | حواف الأسنان لا تتبع منحنى متناسقًا عند الابتسام |
| Tetracycline staining<br>_Tooth findings_ | Staining inside the teeth from an antibiotic taken while they were forming | تلوّن داخل الأسنان بسبب مضاد حيوي أُخذ أثناء تكوّنها |
| Fluorosis<br>_Tooth findings_ | White or brown marks on the enamel from extra fluoride while the teeth formed | بقع بيضاء أو بنية على المينا بسبب زيادة الفلورايد أثناء تكوّن الأسنان |
| Peg lateral<br>_Tooth findings_ | A small, pointed tooth beside the front teeth | سن جانبي صغير مدبب بجانب الأسنان الأمامية |
| Enamel wear<br>_Tooth findings_ | The hard outer layer of the teeth (enamel) is wearing down | الطبقة الخارجية الصلبة للأسنان (المينا) تتآكل |
| Old discolored fillings<br>_Tooth findings_ | Old fillings that have changed colour | حشوات قديمة تغيّر لونها |
| Microdontia<br>_Tooth findings_ | Some teeth are smaller than usual | بعض الأسنان أصغر من المعتاد |
| Uneven gingival levels<br>_Gingival / soft tissue_ | The gum line is uneven | خط اللثة غير متساوٍ |
| Excess gingival display<br>_Gingival / soft tissue_ | A lot of gum shows when you smile | يظهر جزء كبير من اللثة عند الابتسام |
| Thin gingival biotype<br>_Gingival / soft tissue_ | The gum is thin and delicate | اللثة رقيقة وحساسة |
| Gingival recession<br>_Gingival / soft tissue_ | The gums have pulled back, showing more of the tooth root | انحسرت اللثة وظهر جزء أكبر من جذر السن |
| Adequate keratinized tissue<br>_Gingival / soft tissue_ | There is enough firm, healthy gum around the teeth | يوجد قدر كافٍ من اللثة المتينة السليمة حول الأسنان |

### Plan

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| In-office whitening<br>_Treatment_ | Professional whitening done at the clinic | تبييض احترافي يُجرى في العيادة |
| Home whitening<br>_Treatment_ | Whitening trays and gel that you use at home, with guidance | قوالب وجل للتبييض تُستخدم في المنزل بإرشاد الطبيب |
| Composite veneers<br>_Treatment_ | A thin layer of tooth-coloured filling material shaped over the front of your teeth | طبقة رقيقة من حشو بلون السن تُشكَّل على واجهة الأسنان |
| Porcelain veneers<br>_Treatment_ | Thin porcelain shells bonded to the front of your teeth | قشور خزفية رقيقة تُلصق على واجهة الأسنان |
| Crowns<br>_Treatment_ | Caps (crowns) that cover and reshape whole teeth | تلبيسات (تيجان) تغطي الأسنان بالكامل وتعيد تشكيلها |
| Edge bonding<br>_Treatment_ | Adding tooth-coloured material to repair chipped edges | إضافة مادة بلون السن لإصلاح الحواف المكسورة |
| Enameloplasty<br>_Treatment_ | Gently smoothing and reshaping the surface of a tooth | تنعيم سطح السن وإعادة تشكيله برفق |
| Gingival contouring<br>_Treatment_ | Reshaping the gum line for a more even smile | إعادة تشكيل خط اللثة لابتسامة أكثر تناسقًا |
| Lithium disilicate (e.max)<br>_Material_ | A strong, natural-looking glass ceramic (e.max) | خزف زجاجي قوي بمظهر طبيعي (إيماكس) |
| Feldspathic porcelain<br>_Material_ | A very natural-looking porcelain built up in thin layers | خزف بمظهر طبيعي جدًا يُبنى على طبقات رقيقة |
| Composite<br>_Material_ | A tooth-coloured resin material | مادة راتنجية بلون السن |
| Zirconia<br>_Material_ | Zirconia: a very strong, tooth-coloured ceramic | زيركون: خزف قوي جدًا بلون السن |
| BL1<br>_Shade_ | Bleach shade 1: the brightest whitening shade | درجة التبييض الأولى: أكثر درجات التبييض نصوعًا |
| BL2<br>_Shade_ | Bleach shade 2: a very bright whitening shade | درجة التبييض الثانية: درجة تبييض ناصعة جدًا |
| A1<br>_Shade_ | Tooth colour A1: a very light natural shade | لون السن أ1: درجة طبيعية فاتحة جدًا |
| B1<br>_Shade_ | Tooth colour B1: a very light, slightly yellowish natural shade | لون السن ب1: درجة فاتحة جدًا تميل قليلًا إلى الأصفر |
| Custom<br>_Shade_ | A colour matched specially to your own teeth | لون يُختار خصيصًا ليطابق أسنانك |
| Golden proportion<br>_Smile design_ | Shaping your teeth in pleasing, balanced proportions | تشكيل الأسنان بنسب جميلة ومتناسقة |
| Increase tooth display<br>_Smile design_ | Showing a little more of your teeth when you smile | إظهار جزء أكبر من الأسنان عند الابتسام |
| Correct midline<br>_Smile design_ | Lining up the centre of your teeth with the centre of your face | مطابقة منتصف الأسنان مع منتصف الوجه |
| Level incisal edges<br>_Smile design_ | Making the edges of your front teeth even | تسوية حواف الأسنان الأمامية |
| Gingivectomy<br>_Gingival management_ | Trimming a little extra gum to reshape the smile | إزالة جزء بسيط من اللثة الزائدة لتحسين شكل الابتسامة |
| Crown lengthening<br>_Gingival management_ | Reshaping the gum, and sometimes bone, so more of the tooth shows | إعادة تشكيل اللثة، وأحيانًا العظم، ليظهر جزء أكبر من السن |
| None<br>_Gingival management_ | No gum treatment is needed | لا حاجة لعلاج اللثة |

### Steps

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Photographs & analysis<br>_Design & mock-up_ | Photos and measurements to study your smile | صور وقياسات لدراسة ابتسامتك |
| Digital smile design<br>_Design & mock-up_ | A computer preview of your new smile | معاينة بالكمبيوتر لابتسامتك الجديدة |
| Diagnostic wax-up<br>_Design & mock-up_ | A wax model that shows how your new teeth will look | نموذج شمعي يوضح شكل الأسنان الجديدة |
| Mock-up try-in<br>_Design & mock-up_ | Trying on a temporary preview of your new smile in your mouth | تجربة معاينة مؤقتة لابتسامتك الجديدة في الفم |
| Shade selection<br>_Design & mock-up_ | Choosing the colour of your new teeth to match the others | اختيار لون الأسنان الجديدة لتناسب بقية أسنانك |
| Minimal / no-prep<br>_Preparation_ | Little or no shaving of the tooth is needed | برد قليل جدًا للسن أو دون برد على الإطلاق |
| Veneer preparation<br>_Preparation_ | Gently shaving a very thin layer from the tooth so the veneer fits | برد طبقة رقيقة جدًا من السن برفق ليناسب القشرة |
| Impression / scan<br>_Preparation_ | A mould or digital scan of your teeth | طبعة أو مسح رقمي للأسنان |
| Temporaries<br>_Preparation_ | Temporary covers used while the final ones are made | أغطية مؤقتة تُستخدم حتى تجهز الأغطية النهائية |
| Try-in & shade check<br>_Delivery & polish_ | Trying them on and checking the colour before fixing them | تجربتها وفحص اللون قبل تثبيتها |
| Bonding / cementation<br>_Delivery & polish_ | Fixing the veneers or crowns firmly onto your teeth | تثبيت القشور أو التلبيسات بإحكام على الأسنان |
| Occlusal adjustment<br>_Delivery & polish_ | Small adjustments so your upper and lower teeth meet comfortably | تعديلات صغيرة لتلتقي الأسنان العلوية والسفلية بارتياح |
| Finishing & polishing<br>_Delivery & polish_ | Smoothing and polishing for a natural shine | تنعيم وتلميع لمظهر لامع طبيعي |
| Final photos<br>_Delivery & polish_ | Photos of your finished smile | صور لابتسامتك بعد الانتهاء |

### Stage names

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Design & mock-up | Designing your smile and a preview | تصميم الابتسامة ونموذج تجريبي |
| Preparation | Preparing the teeth | تجهيز الأسنان |
| Delivery & polish | Fitting and final polish | التركيب واللمسة النهائية |

### Plan rows

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Treatment | Your treatment | علاجك |
| Material | The material used | المادة المستخدمة |
| Shade | Tooth colour | لون الأسنان |
| Smile design | Your smile design | تصميم ابتسامتك |
| Gingival management | Looking after the gums | العناية باللثة |

_Also used again, with the same words as above: Gingival contouring (Steps)._

## Restorative / العلاج التحفظي

### Problem list

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Occlusal caries<br>_Caries / defects_ | Decay on the chewing surface of a tooth | تسوس في سطح المضغ للسن |
| Proximal caries<br>_Caries / defects_ | Decay between two teeth | تسوس بين سنّين متجاورين |
| Cervical caries<br>_Caries / defects_ | Decay near the gum line | تسوس قرب خط اللثة |
| Recurrent caries<br>_Caries / defects_ | New decay around an existing filling | تسوس جديد حول حشو موجود |
| Root caries<br>_Caries / defects_ | Decay on the root surface of a tooth | تسوس في سطح جذر السن |
| Non-carious cervical lesion<br>_Caries / defects_ | Wear or notching near the gum line that is not caused by decay | تآكل أو انحفار قرب خط اللثة ليس سببه التسوس |
| Fractured restoration<br>_Caries / defects_ | A filling that has broken or chipped | حشو مكسور أو متشقق |
| Sensitivity to cold<br>_Clinical findings_ | The tooth is sensitive to cold | السن حساس للبرودة |
| Marginal breakdown<br>_Clinical findings_ | The edge of an existing filling is breaking down | حافة حشو موجود بدأت تتفتت |
| Cracked tooth<br>_Clinical findings_ | A crack in the tooth | شرخ في السن |
| Wear facet<br>_Clinical findings_ | A worn, flattened spot on the tooth from rubbing against other teeth | بقعة متآكلة ومسطّحة على السن بسبب احتكاكه بالأسنان الأخرى |
| Open contact<br>_Clinical findings_ | A gap between two teeth where food gets stuck | فراغ بين سنّين يعلق فيه الطعام |
| Deep lesion near pulp<br>_Clinical findings_ | A deep cavity close to the nerve of the tooth | تسوس عميق قريب من عصب السن |
| Low risk<br>_Caries risk_ | You have a low chance of new tooth decay | احتمال ظهور تسوس جديد لديك منخفض |
| Moderate risk<br>_Caries risk_ | You have a moderate chance of new tooth decay | احتمال ظهور تسوس جديد لديك متوسط |
| High risk<br>_Caries risk_ | You have a high chance of new tooth decay, so extra prevention helps | احتمال ظهور تسوس جديد لديك مرتفع، لذا تفيد الوقاية الإضافية |
| Xerostomia<br>_Caries risk_ | A dry mouth, which makes decay more likely | جفاف الفم، مما يزيد احتمال التسوس |
| Frequent snacking<br>_Caries risk_ | Frequent snacking, which makes decay more likely | كثرة تناول الوجبات الخفيفة، مما يزيد احتمال التسوس |
| Poor hygiene<br>_Caries risk_ | Your teeth and gums need more thorough cleaning | الأسنان واللثة بحاجة إلى تنظيف وعناية أدق |

### Plan

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Direct composite<br>_Restoration type_ | A tooth-coloured filling placed in one visit | حشو بلون السن يُنجَز في زيارة واحدة |
| Amalgam<br>_Restoration type_ | A strong silver-coloured metal filling | حشو معدني قوي بلون فضي |
| GIC<br>_Restoration type_ | A filling that gives off fluoride to help protect the tooth | حشو يُطلق الفلورايد للمساعدة في حماية السن |
| Inlay<br>_Restoration type_ | A strong, custom-made filling that fits inside the tooth | حشو قوي مصنوع خصيصًا يوضع داخل السن |
| Onlay<br>_Restoration type_ | A strong, custom-made piece that covers the top of the tooth | قطعة قوية مصنوعة خصيصًا تغطي أعلى السن |
| Bulk-fill composite<br>_Restoration type_ | A tooth-coloured filling placed in thicker layers, so it is quicker | حشو بلون السن يوضع بطبقات أسمك فيكون أسرع |
| Nanohybrid composite<br>_Material_ | A strong tooth-coloured filling material that polishes to a natural shine | مادة حشو قوية بلون السن تُصقل لمظهر لامع طبيعي |
| Bulk-fill<br>_Material_ | A tooth-coloured filling material placed in thicker layers | مادة حشو بلون السن توضع بطبقات أسمك |
| RMGIC<br>_Material_ | A filling that gives off fluoride and bonds well to the tooth | حشو يُطلق الفلورايد ويلتصق جيدًا بالسن |
| Lithium disilicate<br>_Material_ | A strong, natural-looking glass ceramic | خزف زجاجي قوي بمظهر طبيعي |
| Ca(OH)₂<br>_Liner / base_ | A protective lining under the filling that soothes the nerve | بطانة واقية تحت الحشو تهدّئ العصب |
| RMGIC liner<br>_Liner / base_ | A thin protective lining under the filling | بطانة رقيقة واقية تحت الحشو |
| None<br>_Liner / base_ | Nothing extra is needed | لا حاجة لأي إجراء إضافي |
| Rubber dam<br>_Isolation_ | A thin rubber sheet around the tooth keeps it clean and dry | غطاء مطاطي رقيق حول السن يُبقيه نظيفًا وجافًا |
| Cotton rolls<br>_Isolation_ | Small cotton rolls keep the tooth dry | لفائف قطنية صغيرة تُبقي السن جافًا |

### Steps

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Caries detection<br>_Diagnosis_ | Checking carefully for decay | الفحص الدقيق للكشف عن التسوس |
| Bitewing assessment<br>_Diagnosis_ | Looking at X-rays that show decay between the teeth | قراءة أشعة تُظهر التسوس بين الأسنان |
| Vitality test<br>_Diagnosis_ | A quick test to check that the nerve of the tooth is healthy | اختبار سريع للتأكد من سلامة عصب السن |
| Shade selection<br>_Diagnosis_ | Choosing the colour of the filling to match your tooth | اختيار لون الحشو ليطابق لون السن |
| Local anesthesia<br>_Restoration_ | Numbing the area so the treatment is comfortable | تخدير المنطقة ليكون العلاج مريحًا |
| Caries removal<br>_Restoration_ | Removing the decayed part of the tooth | إزالة الجزء المتسوس من السن |
| Liner / base<br>_Restoration_ | Placing a thin protective layer under the filling | وضع طبقة واقية رقيقة تحت الحشو |
| Matrix & wedge<br>_Restoration_ | A thin band and a small wedge shape the filling neatly between teeth | شريط رفيع وإسفين صغير لتشكيل الحشو بدقة بين الأسنان |
| Incremental composite<br>_Restoration_ | Building the filling up in thin layers, hardened one at a time | بناء الحشو على طبقات رقيقة تُصلَّب كل واحدة على حدة |
| Cure & shape<br>_Restoration_ | Hardening the filling with a blue light and shaping it | تصليب الحشو بضوء أزرق وتشكيله |
| Occlusal check<br>_Finishing & review_ | Checking that your teeth meet comfortably when you bite | التأكد من أن الأسنان تلتقي بارتياح عند العض |
| Finishing & polishing<br>_Finishing & review_ | Smoothing and polishing the filling | تنعيم الحشو وتلميعه |
| Contact & floss check<br>_Finishing & review_ | Making sure dental floss passes smoothly between the teeth | التأكد من مرور خيط الأسنان بسلاسة بين الأسنان |
| Recall<br>_Finishing & review_ | A check-up visit to see how everything is doing | زيارة متابعة للاطمئنان على الحالة |

### Stage names

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Diagnosis | Finding the problem | تحديد المشكلة |
| Restoration | Repairing the tooth | إصلاح السن |
| Finishing & review | Finishing and a check-up | اللمسات النهائية والفحص |

### Plan rows

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Restoration type | Type of filling or repair | نوع الحشو أو الإصلاح |
| Material | The material used | المادة المستخدمة |
| Liner / base | Protective layer under the filling | طبقة واقية تحت الحشو |
| Isolation | Keeping the tooth dry | إبقاء السن جافًا |

_Also used again, with the same words as above: None (Plan), Rubber dam (Steps)._

## Oral Medicine / طب الفم والتشخيص

### Problem list

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| White lesion<br>_Lesion description_ | A white patch in the mouth | بقعة بيضاء في الفم |
| Red lesion<br>_Lesion description_ | A red patch in the mouth | بقعة حمراء في الفم |
| Ulcer<br>_Lesion description_ | A sore (ulcer) in the mouth | قرحة في الفم |
| Vesiculobullous<br>_Lesion description_ | Small fluid-filled blisters in the mouth | بثور صغيرة مملوءة بسائل في الفم |
| Pigmented<br>_Lesion description_ | A dark-coloured spot in the mouth | بقعة داكنة اللون في الفم |
| Swelling / mass<br>_Lesion description_ | A swelling or lump in the mouth | تورّم أو كتلة في الفم |
| Well-defined<br>_Lesion description_ | The edges of the area are clear and sharp | حدود المنطقة واضحة ومحددة |
| Ill-defined<br>_Lesion description_ | The edges of the area are blurred and not clear | حدود المنطقة غير واضحة |
| Indurated<br>_Lesion description_ | The area feels firm or hard to the touch | المنطقة صلبة الملمس |
| Buccal mucosa<br>_Site_ | The inside of the cheek | الجهة الداخلية للخد |
| Lateral tongue<br>_Site_ | The side of the tongue | جانب اللسان |
| Floor of mouth<br>_Site_ | The area under the tongue | المنطقة تحت اللسان |
| Palate<br>_Site_ | The roof of the mouth | سقف الحلق |
| Gingiva<br>_Site_ | The gum | اللثة |
| Lip<br>_Site_ | The lip | الشفة |
| Retromolar area<br>_Site_ | The area behind the last back tooth | المنطقة خلف آخر ضرس |
| Smoking<br>_Risk factors_ | Smoking, which can irritate and harm the lining of the mouth | التدخين، وقد يهيّج بطانة الفم ويضرّها |
| Alcohol<br>_Risk factors_ | Alcohol, which can irritate the lining of the mouth | الكحول، وقد يهيّج بطانة الفم |
| Betel / areca<br>_Risk factors_ | Chewing betel or areca nut, which can harm the lining of the mouth | مضغ التنبول أو الأريكا، وقد يضر ببطانة الفم |
| Immunosuppression<br>_Risk factors_ | Lowered body defences, which make mouth problems more likely | ضعف مناعة الجسم، مما يزيد احتمال مشاكل الفم |
| Sun exposure<br>_Risk factors_ | Strong sun exposure, which can affect the lips | التعرض الشديد للشمس، وقد يؤثر في الشفتين |
| Chronic trauma<br>_Risk factors_ | Long-term rubbing or irritation, for example from a sharp tooth or dental work | احتكاك أو تهيّج طويل الأمد، مثل سن حاد أو تركيبة |
| Lichen planus<br>_Differential diagnosis_ | Lichen planus: a common, non-contagious condition that causes white or red patches | الحزاز المسطح: حالة شائعة غير معدية تسبب بقعًا بيضاء أو حمراء |
| Leukoplakia<br>_Differential diagnosis_ | Leukoplakia: a white patch that cannot be rubbed off and needs watching | ليوكوبلاكيا: بقعة بيضاء لا تزول بالحك وتحتاج إلى متابعة |
| Candidiasis<br>_Differential diagnosis_ | Thrush: a yeast infection of the mouth | القلاع: التهاب فطري في الفم |
| Aphthous ulcer<br>_Differential diagnosis_ | A common small mouth ulcer that usually heals by itself | قرحة فموية صغيرة شائعة تلتئم عادةً من تلقاء نفسها |
| Traumatic ulcer<br>_Differential diagnosis_ | An ulcer caused by a bite, rubbing or a sharp edge | قرحة سببها عضّة أو احتكاك أو حافة حادة |
| Mucocele<br>_Differential diagnosis_ | A small fluid-filled bump from a blocked saliva gland | كتلة صغيرة مملوءة بسائل بسبب انسداد غدة لعابية |
| Fibroma<br>_Differential diagnosis_ | A firm, non-cancerous bump of tissue, often caused by irritation | نتوء متين غير سرطاني من النسيج، وغالبًا سببه التهيّج |
| SCC — rule out<br>_Differential diagnosis_ | Checking carefully that this is not a type of mouth cancer | الفحص الدقيق للتأكد من أن الحالة ليست نوعًا من سرطان الفم |

### Plan

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Oral lichen planus<br>_Working diagnosis_ | Lichen planus: a common, non-contagious condition that causes white or red patches | الحزاز المسطح: حالة شائعة غير معدية تسبب بقعًا بيضاء أو حمراء |
| Pseudomembranous candidiasis<br>_Working diagnosis_ | Thrush: white, creamy patches caused by an overgrowth of yeast | القلاع: بقع بيضاء كريمية سببها نمو زائد للفطريات |
| Recurrent aphthous stomatitis<br>_Working diagnosis_ | Mouth ulcers that come back from time to time | قرح فموية تتكرر من وقت لآخر |
| Incisional biopsy<br>_Investigation_ | Taking a small piece of the area to examine under the microscope | أخذ جزء صغير من المنطقة لفحصه تحت المجهر |
| Excisional biopsy<br>_Investigation_ | Removing the whole small area to examine it under the microscope | إزالة المنطقة الصغيرة كلها لفحصها تحت المجهر |
| Blood tests<br>_Investigation_ | Blood tests to look for a cause | تحاليل دم للبحث عن السبب |
| None<br>_Investigation_ | No tests are needed | لا حاجة لفحوصات إضافية |
| Topical corticosteroid<br>_Management_ | A steroid gel or rinse applied to the area to calm the inflammation | جل أو غسول ستيرويدي يوضع على المنطقة لتهدئة الالتهاب |
| Antifungal therapy<br>_Management_ | Medicine that treats a fungal (yeast) infection | دواء لعلاج الالتهاب الفطري |
| Observation<br>_Management_ | Watching the area closely over time to see whether it changes | مراقبة المنطقة عن قرب مع الوقت لمعرفة هل تتغير |
| Surgical excision<br>_Management_ | A small operation to remove the affected area | عملية صغيرة لإزالة المنطقة المصابة |
| Specialist referral<br>_Management_ | A visit to a specialist for further care | تحويل إلى طبيب أخصائي لاستكمال الرعاية |

### Steps

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Photograph lesion<br>_Investigation_ | Taking a photo of the area to compare any change over time | تصوير المنطقة لمقارنة أي تغيّر مع الوقت |
| Swab / culture<br>_Investigation_ | Taking a gentle swab to find out what is causing the problem | أخذ مسحة لطيفة لمعرفة سبب المشكلة |
| Imaging<br>_Investigation_ | An X-ray or scan to see the area in more detail | أشعة أو مسح لرؤية المنطقة بتفصيل أكبر |
| Remove irritant<br>_Treatment_ | Removing or smoothing whatever is irritating the area | إزالة أو تنعيم ما يسبب تهيّج المنطقة |
| Topical steroid<br>_Treatment_ | A steroid gel or rinse applied to the area to calm the inflammation | جل أو غسول ستيرويدي يوضع على المنطقة لتهدئة الالتهاب |
| Antifungal<br>_Treatment_ | Medicine that treats a fungal (yeast) infection | دواء لعلاج الالتهاب الفطري |
| Analgesic mouthwash<br>_Treatment_ | A mouthwash that eases the pain | غسول فم يخفف الألم |
| Referral<br>_Treatment_ | A visit to a specialist for further care | تحويل إلى طبيب أخصائي لاستكمال الرعاية |
| Review in 2 weeks<br>_Follow-up_ | A check-up visit in 2 weeks | زيارة متابعة بعد أسبوعين |
| Review in 3 months<br>_Follow-up_ | A check-up visit in 3 months | زيارة متابعة بعد 3 أشهر |
| Histopathology review<br>_Follow-up_ | Going through the laboratory result together | مراجعة نتيجة المختبر معك |
| Long-term surveillance<br>_Follow-up_ | Regular long-term check-ups to keep an eye on the area | فحوصات متابعة منتظمة على المدى الطويل لمراقبة المنطقة |

### Stage names

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Investigation | Tests and checks | الفحوص والتحاليل |
| Treatment | Treatment | العلاج |
| Follow-up | Check-up visits | زيارات المتابعة |

### Plan rows

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Working diagnosis | What we think it is | التشخيص المبدئي |
| Investigation | Tests and checks | الفحوص والتحاليل |
| Management | Your care plan | خطة رعايتك |

_Also used again, with the same words as above: Leukoplakia (Plan), Incisional biopsy (Steps), Excisional biopsy (Steps), Blood tests (Steps)._

## TMD / Occlusion / المفصل الفكي والإطباق

### Problem list

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Joint pain<br>_Symptoms_ | Pain in the jaw joint, just in front of the ear | ألم في مفصل الفك أمام الأذن |
| Muscle pain<br>_Symptoms_ | Aching in the jaw or face muscles | ألم في عضلات الفك أو الوجه |
| Clicking<br>_Symptoms_ | A clicking sound from the jaw joint when opening or closing | صوت طقطقة من مفصل الفك عند الفتح أو الإغلاق |
| Crepitus<br>_Symptoms_ | A grating or crunching feeling in the jaw joint | إحساس بخشخشة أو احتكاك في مفصل الفك |
| Locking<br>_Symptoms_ | The jaw gets stuck and will not open or close fully | الفك يعلق ولا ينفتح أو ينغلق بالكامل |
| Headache<br>_Symptoms_ | Headaches, sometimes linked to the jaw muscles | صداع، وقد يرتبط بعضلات الفك |
| Ear pain<br>_Symptoms_ | Pain around the ear, which can come from the jaw joint | ألم حول الأذن، وقد يكون مصدره مفصل الفك |
| Limited opening<br>_Examination_ | Your mouth does not open as wide as usual | الفم لا ينفتح بالقدر المعتاد |
| Deviation on opening<br>_Examination_ | Your jaw swings to one side as you open, then returns to the middle | الفك يميل إلى جانب عند الفتح ثم يعود إلى المنتصف |
| Deflection on opening<br>_Examination_ | Your jaw moves to one side as you open and stays there | الفك يميل إلى جانب عند الفتح ويبقى فيه |
| Masseter tenderness<br>_Examination_ | The large cheek muscle (masseter) is tender when pressed | عضلة الخد الكبيرة (الماضغة) مؤلمة عند الضغط |
| Temporalis tenderness<br>_Examination_ | The temple muscle is tender when pressed | عضلة الصدغ مؤلمة عند الضغط |
| Joint tenderness<br>_Examination_ | The jaw joint is tender when pressed | مفصل الفك مؤلم عند الضغط |
| Bruxism<br>_Contributing factors_ | Grinding or clenching your teeth, often during sleep | صرير الأسنان أو الضغط عليها، غالبًا أثناء النوم |
| Clenching<br>_Contributing factors_ | Pressing your teeth together tightly, often without noticing | الضغط القوي بين الأسنان، وغالبًا دون الانتباه |
| Stress<br>_Contributing factors_ | Stress, which can tighten the jaw muscles | الضغط النفسي، وقد يشدّ عضلات الفك |
| Poor sleep<br>_Contributing factors_ | Poor sleep, which can make jaw problems worse | قلة النوم الجيد، وقد تزيد مشاكل الفك |
| Occlusal interference<br>_Contributing factors_ | Some teeth touch too early or in the wrong way when you bite | بعض الأسنان تتلامس مبكرًا أو بطريقة غير مناسبة عند العض |
| Trauma<br>_Contributing factors_ | A past injury to the jaw or face | إصابة سابقة في الفك أو الوجه |
| Myalgia<br>_Diagnosis (DC/TMD)_ | Pain in the jaw muscles | ألم في عضلات الفك |
| Local myalgia<br>_Diagnosis (DC/TMD)_ | Pain in one spot of the jaw muscles | ألم في موضع واحد من عضلات الفك |
| Myofascial pain<br>_Diagnosis (DC/TMD)_ | Pain spreading through the jaw muscles and the tissue around them | ألم ينتشر في عضلات الفك والنسيج المحيط بها |
| Myofascial pain with referral<br>_Diagnosis (DC/TMD)_ | Muscle pain that also spreads to other areas, such as the head or ear | ألم عضلي ينتشر أيضًا إلى مناطق أخرى مثل الرأس أو الأذن |
| Arthralgia<br>_Diagnosis (DC/TMD)_ | Pain in the jaw joint | ألم في مفصل الفك |
| Headache attributed to TMD<br>_Diagnosis (DC/TMD)_ | Headache that comes from the jaw joint or jaw muscles | صداع سببه مفصل الفك أو عضلاته |
| Disc displacement with reduction<br>_Diagnosis (DC/TMD)_ | The cushion in the jaw joint slips out of place, then clicks back when you open | وسادة مفصل الفك تنزلق من مكانها ثم تعود بطقطقة عند الفتح |
| Disc displacement with reduction and intermittent locking<br>_Diagnosis (DC/TMD)_ | The joint cushion slips out and clicks back, and sometimes the jaw gets stuck | وسادة المفصل تنزلق وتعود بطقطقة، وأحيانًا يعلق الفك |
| Disc displacement without reduction<br>_Diagnosis (DC/TMD)_ | The cushion in the jaw joint stays out of place, so the mouth may not open fully | وسادة مفصل الفك تبقى خارج مكانها، فقد لا ينفتح الفم بالكامل |
| Degenerative joint disease<br>_Diagnosis (DC/TMD)_ | Wear-and-tear changes in the jaw joint | تغيّرات تآكلية في مفصل الفك |
| Subluxation<br>_Diagnosis (DC/TMD)_ | The jaw slips forward out of its socket for a moment when opened wide, then goes back | ينزلق الفك للأمام لحظة عند فتح الفم على اتساع ثم يعود |

### Plan

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Upper stabilisation splint<br>_Splint therapy_ | A clear hard plastic guard worn over the upper teeth to relax the jaw | واقٍ بلاستيكي صلب شفاف يُلبس على الأسنان العلوية لإرخاء الفك |
| Lower stabilisation splint<br>_Splint therapy_ | A clear hard plastic guard worn over the lower teeth to relax the jaw | واقٍ بلاستيكي صلب شفاف يُلبس على الأسنان السفلية لإرخاء الفك |
| None<br>_Splint therapy_ | No guard is needed | لا حاجة لواقٍ للأسنان |
| Physiotherapy<br>_Adjuncts_ | Exercises and treatment for the jaw from a physiotherapist | تمارين وعلاج للفك على يد أخصائي علاج طبيعي |
| Medication<br>_Adjuncts_ | Medicines to ease pain and relax the muscles | أدوية لتخفيف الألم وإرخاء العضلات |
| Occlusal adjustment<br>_Adjuncts_ | Small adjustments so your upper and lower teeth meet comfortably | تعديلات صغيرة لتلتقي الأسنان العلوية والسفلية بارتياح |
| Botox referral<br>_Adjuncts_ | A visit to a specialist to consider Botox injections for the muscles | زيارة لأخصائي لدراسة حقن البوتوكس في العضلات |

### Steps

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Education & reassurance<br>_Conservative_ | Explaining the condition and what to expect | شرح الحالة وما يمكن توقّعه |
| Soft diet<br>_Conservative_ | Eating soft foods for a while to rest the jaw | تناول أطعمة طرية لفترة لإراحة الفك |
| Jaw exercises<br>_Conservative_ | Gentle jaw exercises to improve movement and ease tension | تمارين لطيفة للفك لتحسين الحركة وتخفيف الشد |
| Heat / cold<br>_Conservative_ | Warm or cold packs on the jaw to ease the pain | كمادات دافئة أو باردة على الفك لتخفيف الألم |
| NSAIDs<br>_Conservative_ | Anti-inflammatory pain medicine, taken as advised | مسكنات مضادة للالتهاب تُؤخذ حسب الإرشاد |
| Habit reversal<br>_Conservative_ | Learning to notice and stop clenching or grinding | التدرّب على ملاحظة الضغط أو الصرير على الأسنان والتوقف عنه |
| Stabilisation splint<br>_Appliance_ | A hard plastic guard that protects the teeth and relaxes the jaw | واقٍ بلاستيكي صلب يحمي الأسنان ويُرخي الفك |
| Anterior repositioning splint<br>_Appliance_ | A guard that holds the jaw slightly forward to support the joint cushion | واقٍ يُبقي الفك متقدمًا قليلًا لدعم وسادة المفصل |
| Splint adjustment<br>_Appliance_ | Adjusting your guard so it fits and feels comfortable | تعديل الواقي ليناسب الفم ويكون مريحًا |
| Review in 4 weeks<br>_Review / referral_ | A check-up visit in 4 weeks | زيارة متابعة بعد 4 أسابيع |
| Physiotherapy referral<br>_Review / referral_ | A visit to a physiotherapist for the jaw | تحويل إلى أخصائي علاج طبيعي للفك |
| Maxillofacial referral<br>_Review / referral_ | A visit to a jaw and face specialist | تحويل إلى أخصائي جراحة الوجه والفكين |
| Imaging (MRI/CBCT)<br>_Review / referral_ | A scan (MRI or 3D X-ray) to see the jaw joint in detail | مسح (رنين مغناطيسي أو أشعة مقطعية) لرؤية مفصل الفك بالتفصيل |

### Stage names

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Conservative | Gentle care without surgery | رعاية لطيفة بدون جراحة |
| Appliance | Wearing a guard | ارتداء واقٍ للأسنان |
| Review / referral | Review, or referral to a specialist | المراجعة أو التحويل إلى أخصائي |

### Plan rows

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Diagnosis | Our diagnosis | التشخيص |
| Splint therapy | Treatment with a guard | العلاج بالواقي |
| Adjuncts | Extra treatments that help | علاجات إضافية مساعدة |

_Also used again, with the same words as above: Myalgia (Plan), Local myalgia (Plan), Myofascial pain (Plan), Myofascial pain with referral (Plan), Arthralgia (Plan), Headache attributed to TMD (Plan), Disc displacement with reduction (Plan), Disc displacement with reduction and intermittent locking (Plan), Disc displacement without reduction (Plan), Degenerative joint disease (Plan), Subluxation (Plan)._

## Sleep Dentistry / طب أسنان النوم

### Problem list

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Loud snoring<br>_Symptoms_ | Loud snoring while you sleep | شخير عالٍ أثناء النوم |
| Witnessed apneas<br>_Symptoms_ | Someone has seen your breathing stop for short moments in your sleep | لوحظ توقف التنفس لفترات قصيرة أثناء النوم |
| Daytime sleepiness<br>_Symptoms_ | Feeling very sleepy during the day | نعاس شديد خلال النهار |
| Morning headache<br>_Symptoms_ | Headaches when you wake up | صداع عند الاستيقاظ |
| Dry mouth<br>_Symptoms_ | A dry mouth, especially on waking | جفاف الفم، خاصة عند الاستيقاظ |
| Bruxism<br>_Symptoms_ | Grinding or clenching your teeth, often during sleep | صرير الأسنان أو الضغط عليها، غالبًا أثناء النوم |
| OSA risk factors ≥ 3<br>_Screening_ | At least 3 known risk factors for breathing pauses during sleep | 3 عوامل أو أكثر من عوامل خطر توقف التنفس أثناء النوم |
| Epworth > 10<br>_Screening_ | A sleepiness questionnaire score above 10, which points to heavy daytime sleepiness | نتيجة استبيان النعاس أعلى من 10، وهذا يشير إلى نعاس نهاري شديد |
| Mallampati III–IV<br>_Screening_ | The back of your throat looks narrow when examined | الجزء الخلفي من الحلق يبدو ضيقًا عند الفحص |
| Large neck circumference<br>_Screening_ | A larger neck size, which can narrow the airway during sleep | محيط الرقبة كبير، وقد يضيّق مجرى الهواء أثناء النوم |
| BMI > 30<br>_Screening_ | A body mass index above 30, which can add pressure on the airway during sleep | مؤشر كتلة الجسم أعلى من 30، وقد يزيد الضغط على مجرى الهواء أثناء النوم |
| Scalloped tongue<br>_Oral findings_ | The edges of your tongue show tooth marks, which can mean a large tongue | حواف اللسان عليها آثار الأسنان، وقد يدل ذلك على كبر حجمه |
| Retrognathic mandible<br>_Oral findings_ | Your lower jaw sits further back than usual | الفك السفلي أبعد إلى الخلف من المعتاد |
| Narrow maxilla<br>_Oral findings_ | Your upper jaw is narrow | الفك العلوي ضيق |
| Enlarged tonsils<br>_Oral findings_ | Your tonsils are larger than usual | اللوزتان أكبر من المعتاد |
| Low soft palate<br>_Oral findings_ | The soft part of the roof of your mouth sits low | الجزء الرخو من سقف الحلق منخفض |

### Plan

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Primary snoring<br>_Diagnosis_ | Snoring without pauses in your breathing | شخير دون توقف في التنفس |
| Mild OSA<br>_Diagnosis_ | Mild sleep apnoea: short pauses in breathing during sleep | انقطاع نفس خفيف أثناء النوم: توقفات قصيرة في التنفس |
| Moderate OSA<br>_Diagnosis_ | Moderate sleep apnoea: repeated pauses in breathing during sleep | انقطاع نفس متوسط أثناء النوم: توقفات متكررة في التنفس |
| Severe OSA (AHI >= 30)<br>_Diagnosis_ | Severe sleep apnoea: frequent breathing pauses, 30 or more per hour | انقطاع نفس شديد أثناء النوم: توقفات متكررة في التنفس، 30 أو أكثر في الساعة |
| Severe OSA (CPAP intolerant)<br>_Diagnosis_ | Severe sleep apnoea, where a breathing-pressure mask is hard to tolerate | انقطاع نفس شديد أثناء النوم، مع صعوبة تحمّل جهاز التنفس بالضغط |
| Custom MAD (titratable)<br>_Appliance_ | A custom-made mouth device that gently holds the lower jaw forward, and can be adjusted | جهاز فموي مصنوع خصيصًا يُبقي الفك السفلي متقدمًا برفق ويمكن ضبطه |
| Monoblock<br>_Appliance_ | A one-piece mouth device that holds the lower jaw forward | جهاز فموي من قطعة واحدة يُبقي الفك السفلي متقدمًا |
| Tongue-retaining device<br>_Appliance_ | A soft device that gently holds the tongue forward during sleep | جهاز لين يُبقي اللسان متقدمًا برفق أثناء النوم |
| Follow-up sleep study<br>_Monitoring_ | A repeat sleep test to check how well the device is working | اختبار نوم آخر للتأكد من فعالية الجهاز |
| Side-effect review<br>_Monitoring_ | Checking for side effects such as jaw soreness or bite changes | متابعة الآثار الجانبية مثل ألم الفك أو تغيّر العضة |

### Steps

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Sleep physician referral<br>_Diagnosis_ | A visit to a sleep doctor for diagnosis | تحويل إلى طبيب نوم للتشخيص |
| Polysomnography<br>_Diagnosis_ | An overnight sleep test in a sleep centre | اختبار نوم طوال الليل في مركز متخصص |
| Home sleep test<br>_Diagnosis_ | A sleep test done at home with a small device | اختبار نوم يُجرى في المنزل بجهاز صغير |
| Records & scans<br>_Diagnosis_ | Taking photos, scans and records of your teeth and jaw | أخذ صور ومسوحات وسجلات للأسنان والفك |
| Mandibular advancement device<br>_Appliance_ | Fitting the mouth device that holds your lower jaw forward during sleep | تركيب الجهاز الفموي الذي يُبقي الفك السفلي متقدمًا أثناء النوم |
| Titration<br>_Appliance_ | Adjusting the device little by little to find the best setting | ضبط الجهاز تدريجيًا للوصول إلى أنسب وضع |
| Morning repositioner<br>_Appliance_ | A small device used in the morning to ease the jaw back to its usual position | جهاز صغير يُستخدم صباحًا لإعادة الفك إلى وضعه المعتاد بسهولة |
| Efficacy sleep study<br>_Follow-up_ | A sleep test to check how well the device works | اختبار نوم للتأكد من فعالية الجهاز |
| Check TMJ & occlusion<br>_Follow-up_ | Checking your jaw joint and bite for any changes | فحص مفصل الفك والعضة للتأكد من عدم حدوث تغيّر |
| Annual review<br>_Follow-up_ | A yearly check-up | فحص سنوي |

### Stage names

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Diagnosis | Finding out what is happening | معرفة سبب المشكلة |
| Appliance | Fitting your sleep appliance | تركيب جهاز النوم |
| Follow-up | Check-up visits | زيارات المتابعة |

### Plan rows

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Diagnosis | Our diagnosis | التشخيص |
| Appliance | Your sleep appliance | جهاز النوم الخاص بك |
| Monitoring | Keeping track of your progress | متابعة تحسّنك |

## General / Other / عام / أخرى

### Problem list

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Caries<br>_Findings_ | Tooth decay (cavities) | تسوس في الأسنان |
| Calculus<br>_Findings_ | Hard tartar built up on the teeth | جير (ترسبات صلبة) متراكم على الأسنان |
| Gingivitis<br>_Findings_ | Red, swollen gums that bleed easily | لثة محمرّة ومنتفخة تنزف بسهولة |
| Missing tooth<br>_Findings_ | A tooth is missing | سن مفقود |
| Fractured tooth<br>_Findings_ | A tooth is broken or cracked | سن مكسور أو متشقق |
| Sensitivity<br>_Findings_ | Teeth that are sensitive to cold, heat or sweet things | حساسية في الأسنان تجاه البارد أو الساخن أو الحلو |
| Worn dentition<br>_Findings_ | Your teeth are worn down | الأسنان متآكلة |
| Reversible pulpitis<br>_Diagnosis_ | The nerve of the tooth is irritated, and should settle once the cause is treated | عصب السن متهيّج، ومن المتوقع أن يهدأ بعد علاج السبب |
| Irreversible pulpitis<br>_Diagnosis_ | The nerve of the tooth is inflamed and cannot heal on its own | عصب السن ملتهب ولا يشفى من تلقاء نفسه |
| Periodontitis<br>_Diagnosis_ | Gum inflammation that affects the bone around the teeth | التهاب لثة يصل إلى العظم حول الأسنان |
| Non-restorable tooth<br>_Diagnosis_ | A tooth too damaged to repair, so it will probably need to be removed | سن متضرر جدًا لا يمكن إصلاحه، وغالبًا سيلزم خلعه |
| Dental caries<br>_Diagnosis_ | Tooth decay (cavities) | تسوس في الأسنان |
| Medically fit<br>_Notes_ | Your general health is good | حالتك الصحية العامة جيدة |
| Anxious patient<br>_Notes_ | You feel nervous about treatment, so we will go at a pace that suits you | القلق من العلاج أمر مفهوم، وسنسير بالوتيرة التي تريحك |
| High caries risk<br>_Notes_ | You have a high chance of new tooth decay, so extra prevention helps | احتمال ظهور تسوس جديد لديك مرتفع، لذا تفيد الوقاية الإضافية |
| Good oral hygiene<br>_Notes_ | Your teeth and gums are well cleaned | الأسنان واللثة نظيفة جيدًا |

### Plan

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Pulpitis<br>_Diagnosis_ | The nerve of the tooth is inflamed | عصب السن ملتهب |
| Periodontal disease<br>_Diagnosis_ | Inflammation of the gums and the bone around the teeth | التهاب في اللثة والعظم حول الأسنان |
| Missing teeth<br>_Diagnosis_ | Some teeth are missing | بعض الأسنان مفقودة |
| Restoration<br>_Treatment_ | Repairing a damaged tooth, for example with a filling | إصلاح سن متضرر، مثل الحشو |
| Root canal<br>_Treatment_ | Cleaning the damaged nerve out of the tooth, then sealing the canals | تنظيف العصب المتضرر من داخل السن ثم سدّ القنوات |
| Extraction<br>_Treatment_ | Removing the tooth | خلع السن |
| Scaling & root planing<br>_Treatment_ | Deep cleaning of the teeth and roots below the gums | تنظيف عميق للأسنان والجذور تحت اللثة |
| Prosthesis<br>_Treatment_ | A made-to-measure replacement for missing or damaged teeth | بديل مصنوع خصيصًا للأسنان المفقودة أو المتضررة |
| Composite<br>_Materials_ | A tooth-coloured filling | حشو بلون السن |
| GIC<br>_Materials_ | A filling that gives off fluoride to help protect the tooth | حشو يُطلق الفلورايد للمساعدة في حماية السن |
| Crown<br>_Materials_ | A cap (crown) that covers and protects a tooth | تلبيسة (تاج) تغطي السن وتحميه |
| Denture<br>_Materials_ | A removable set of replacement teeth | طقم أسنان متحرك يعوّض الأسنان المفقودة |
| Review in 1 week<br>_Follow-up_ | A check-up visit in 1 week | زيارة متابعة بعد أسبوع |
| Recall in 6 months<br>_Follow-up_ | A check-up visit in 6 months | زيارة متابعة بعد 6 أشهر |
| Maintenance<br>_Follow-up_ | Regular check-ups to keep your teeth and gums healthy | زيارات متابعة منتظمة للحفاظ على صحة الأسنان واللثة |

### Steps

| Chip | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Emergency care<br>_Phase 1_ | Treating pain or urgent problems first | علاج الألم أو المشاكل العاجلة أولًا |
| Oral hygiene instruction<br>_Phase 1_ | Showing you the best way to brush and clean between your teeth | توضيح أفضل طريقة لتنظيف الأسنان وما بينها |
| Scaling & polishing<br>_Phase 1_ | Cleaning off tartar and polishing the teeth | إزالة الجير وتلميع الأسنان |
| Caries stabilization<br>_Phase 1_ | Treating decay to stop it getting worse | علاج التسوس لمنعه من التفاقم |
| Restorations<br>_Phase 2_ | Repairing damaged teeth with fillings or similar work | إصلاح الأسنان المتضررة بالحشو أو ما يشبهه |
| Endodontics<br>_Phase 2_ | Root canal treatment to keep teeth whose nerve is damaged | علاج العصب للحفاظ على الأسنان المتضرر عصبها |
| Extractions<br>_Phase 2_ | Removing teeth that cannot be saved | خلع الأسنان التي لا يمكن إنقاذها |
| Periodontal therapy<br>_Phase 2_ | Treating the gums and the bone around the teeth | علاج اللثة والعظم حول الأسنان |
| Prosthetic rehabilitation<br>_Phase 3_ | Replacing missing teeth so chewing and smiling feel comfortable again | تعويض الأسنان المفقودة لتعود راحة المضغ والابتسام |
| Review<br>_Phase 3_ | A check-up visit to see how everything is doing | زيارة متابعة للاطمئنان على الحالة |
| Maintenance recall<br>_Phase 3_ | Regular check-ups to keep your teeth and gums healthy | زيارات متابعة منتظمة للحفاظ على صحة الأسنان واللثة |

### Stage names

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Phase 1 | First stage | المرحلة الأولى |
| Phase 2 | Second stage | المرحلة الثانية |
| Phase 3 | Third stage | المرحلة الثالثة |

### Plan rows

| Name | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Diagnosis | Our diagnosis | التشخيص |
| Treatment | Your treatment | علاجك |
| Materials | Materials used | المواد المستخدمة |
| Follow-up | Check-up visits | زيارات المتابعة |

_Also used again, with the same words as above: Dental caries (Plan)._

## Tooth chart options

On the patient page, under "Your teeth", every tooth the treatment is about shows what was found on it and what is planned. Each option of the tooth charts has one friendly line here; a more detailed choice under it (for example "surgical") is added after the line, in its own short words. An option the dentist made themself has no line and shows its own name.

### What was found

| Option | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Missing | A missing tooth | سن مفقود |
| Caries | A cavity in the tooth | تسوس في السن |
| Restoration / filling | A filling in the tooth | حشوة في السن |
| Root canal treated | A tooth that already had root canal treatment | سن سبق علاج عصبه |
| Crown | A crown (cap) on the tooth | تلبيسة (تاج) على السن |
| Bridge abutment | A tooth that holds a bridge | سن يحمل جسرًا ثابتًا |
| Bridge pontic | A false tooth in a bridge | سن صناعي ضمن جسر ثابت |
| Implant | A dental implant (an artificial root) | زرعة سنية (جذر صناعي) |
| Impacted | A tooth that has not come through properly | سن لم يبرز بشكل سليم |
| Extraction planned | A tooth that is planned to be removed | سن مقرر خلعه |
| Mobile | A tooth that is a little loose | سن فيه بعض الارتخاء |
| Fractured | A tooth with a crack or a break | سن فيه شرخ أو كسر |
| Pulp / periapical disease | The nerve inside the tooth is inflamed | العصب داخل السن ملتهب |
| Pocket / bone loss | The gum and bone around the tooth need care | اللثة والعظم حول السن يحتاجان إلى عناية |
| Gum recession | The gum has moved back from the tooth | اللثة ابتعدت قليلًا عن السن |
| Tooth wear | The surface of the tooth has worn down | سطح السن تآكل |
| Discoloured | The colour of the tooth is different | لون السن مختلف |
| Enamel defect | The outer layer of the tooth is weaker | الطبقة الخارجية للسن أضعف |
| Malposition | The tooth is not in its best position | السن ليس في أفضل وضع له |
| Developmental anomaly | The tooth grew a little differently | نما السن بشكل مختلف قليلًا |
| Trauma | The tooth had a knock | السن تعرّض لضربة |
| Appliance on tooth | A dental appliance is fixed on the tooth | جهاز سني مثبّت على السن |
| Sensitivity | The tooth is sensitive | السن حسّاس |
| Other (note) | Something we noted on this tooth | ملاحظة على هذا السن |

### What is planned

| Option | English for the patient | Arabic for the patient |
| --- | --- | --- |
| Extraction | Removing the tooth | خلع السن |
| Filling / restoration | A filling to repair the tooth | حشوة لإصلاح السن |
| Root canal treatment | Root canal treatment to save the tooth | علاج العصب للحفاظ على السن |
| Root canal retreatment | Repeating the root canal treatment | إعادة علاج العصب |
| Post and core | A small post to rebuild and strengthen the tooth | وتد صغير لإعادة بناء السن وتقويته |
| Crown | A crown (cap) to protect the tooth | تلبيسة (تاج) لحماية السن |
| Onlay / inlay | A custom-made filling (onlay) to repair the tooth | حشوة مصنّعة خصيصًا (أونلاي) لإصلاح السن |
| Veneer | A thin shell (veneer) on the front of the tooth | قشرة رقيقة (فينير) على واجهة السن |
| Bridge abutment | A tooth that will hold a bridge | سن سيحمل جسرًا ثابتًا |
| Bridge pontic | A false tooth in the bridge to fill the gap | سن صناعي ضمن الجسر لسد الفراغ |
| Implant | A dental implant (an artificial root) for the tooth | زرعة سنية (جذر صناعي) لهذا السن |
| Scaling and root planing | A deep clean under the gums | تنظيف عميق تحت اللثة |
| Gum surgery | A gum treatment to keep the gums healthy | علاج للثة للحفاظ على صحتها |
| Orthodontic movement | Gently moving the tooth to a better position | تحريك السن بلطف إلى وضع أفضل |
| Whitening | Making the tooth lighter (whitening) | تفتيح لون السن (تبييض) |
| Fissure sealant | A thin protective coating on the chewing surface | طبقة واقية رقيقة على سطح المضغ |
| Pulpotomy | Treating the inside of a baby tooth to keep it | علاج داخل السن اللبني للحفاظ عليه |
| Stainless-steel crown | A strong metal cap for a baby tooth | تاج معدني قوي للسن اللبني |
| Space maintainer | A small device that keeps room for the adult tooth | جهاز صغير يحفظ مكان السن الدائم |
| Observe / monitor | We will keep an eye on this tooth | سنتابع هذا السن |
| Hemisection / root amputation | Removing one root, or half of the tooth, to keep the rest | إزالة جذر أو نصف السن للحفاظ على الباقي |
| Splint / fixed retainer | Joining the tooth to its neighbours to steady it | ربط السن بالأسنان المجاورة لتثبيته |
| Occlusal adjustment | Gently smoothing the bite so it feels comfortable | تهذيب العضّة بلطف لتصبح مريحة |
| Removable denture tooth | A tooth that is part of a removable denture | سن ضمن طقم أسنان متحرك |
| Surgical exposure | A small gum procedure to uncover the tooth | إجراء بسيط في اللثة لكشف السن |
| Cyst / lesion surgery | A small operation to treat a cyst or swelling | عملية صغيرة لعلاج كيس أو تورم |
| Replantation / transplantation | Putting the tooth back, or moving it to a new place | إعادة السن إلى مكانه أو نقله إلى مكان جديد |
| Fluoride / preventive | Fluoride to make the tooth stronger | فلورايد لتقوية السن |
| Recontouring | Gently reshaping the tooth | إعادة تشكيل السن بلطف |
| Other (note) | Another treatment we noted for this tooth | علاج آخر سُجّل لهذا السن |
