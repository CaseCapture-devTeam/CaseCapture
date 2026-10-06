import { labelWording, wordingMap } from './key.js';

/** Cosmetic / Smile. Rows: chip as the dentist sees it, English for the patient, Arabic for the patient. */
export default wordingMap([
  // ---- Problem list / Esthetic concerns
  ['Discoloration', 'Your teeth have changed colour or look stained', 'تغيّر لون الأسنان أو ظهرت عليها بقع'],
  ['Diastema / gaps', 'There are gaps between your teeth', 'توجد فراغات بين الأسنان'],
  ['Chipped / worn edges', 'The edges of your teeth are chipped or worn', 'حواف الأسنان مكسورة أو متآكلة'],
  ['Misaligned teeth', 'Some of your teeth are not lined up evenly', 'بعض الأسنان غير مصطفّة بانتظام'],
  ['Short teeth', 'Your teeth look short', 'تبدو الأسنان قصيرة'],
  ['Gummy smile', 'A lot of gum shows when you smile', 'يظهر جزء كبير من اللثة عند الابتسام'],
  ['Uneven smile line', 'The edges of your teeth do not follow a smooth curve when you smile', 'حواف الأسنان لا تتبع منحنى متناسقًا عند الابتسام'],

  // ---- Problem list / Tooth findings
  ['Tetracycline staining', 'Staining inside the teeth from an antibiotic taken while they were forming', 'تلوّن داخل الأسنان بسبب مضاد حيوي أُخذ أثناء تكوّنها'],
  ['Fluorosis', 'White or brown marks on the enamel from extra fluoride while the teeth formed', 'بقع بيضاء أو بنية على المينا بسبب زيادة الفلورايد أثناء تكوّن الأسنان'],
  ['Peg lateral', 'A small, pointed tooth beside the front teeth', 'سن جانبي صغير مدبب بجانب الأسنان الأمامية'],
  ['Enamel wear', 'The hard outer layer of the teeth (enamel) is wearing down', 'الطبقة الخارجية الصلبة للأسنان (المينا) تتآكل'],
  ['Old discolored fillings', 'Old fillings that have changed colour', 'حشوات قديمة تغيّر لونها'],
  ['Microdontia', 'Some teeth are smaller than usual', 'بعض الأسنان أصغر من المعتاد'],

  // ---- Problem list / Gingival / soft tissue
  ['Uneven gingival levels', 'The gum line is uneven', 'خط اللثة غير متساوٍ'],
  ['Excess gingival display', 'A lot of gum shows when you smile', 'يظهر جزء كبير من اللثة عند الابتسام'],
  ['Thin gingival biotype', 'The gum is thin and delicate', 'اللثة رقيقة وحساسة'],
  ['Gingival recession', 'The gums have pulled back, showing more of the tooth root', 'انحسرت اللثة وظهر جزء أكبر من جذر السن'],
  ['Adequate keratinized tissue', 'There is enough firm, healthy gum around the teeth', 'يوجد قدر كافٍ من اللثة المتينة السليمة حول الأسنان'],

  // ---- Treatment plan / Treatment
  ['In-office whitening', 'Professional whitening done at the clinic', 'تبييض احترافي يُجرى في العيادة'],
  ['Home whitening', 'Whitening trays and gel that you use at home, with guidance', 'قوالب وجل للتبييض تُستخدم في المنزل بإرشاد الطبيب'],
  ['Composite veneers', 'A thin layer of tooth-coloured filling material shaped over the front of your teeth', 'طبقة رقيقة من حشو بلون السن تُشكَّل على واجهة الأسنان'],
  ['Porcelain veneers', 'Thin porcelain shells bonded to the front of your teeth', 'قشور خزفية رقيقة تُلصق على واجهة الأسنان'],
  ['Crowns', 'Caps (crowns) that cover and reshape whole teeth', 'تلبيسات (تيجان) تغطي الأسنان بالكامل وتعيد تشكيلها'],
  ['Edge bonding', 'Adding tooth-coloured material to repair chipped edges', 'إضافة مادة بلون السن لإصلاح الحواف المكسورة'],
  ['Enameloplasty', 'Gently smoothing and reshaping the surface of a tooth', 'تنعيم سطح السن وإعادة تشكيله برفق'],
  ['Gingival contouring', 'Reshaping the gum line for a more even smile', 'إعادة تشكيل خط اللثة لابتسامة أكثر تناسقًا'],

  // ---- Treatment plan / Material
  ['Lithium disilicate (e.max)', 'A strong, natural-looking glass ceramic (e.max)', 'خزف زجاجي قوي بمظهر طبيعي (إيماكس)'],
  ['Feldspathic porcelain', 'A very natural-looking porcelain built up in thin layers', 'خزف بمظهر طبيعي جدًا يُبنى على طبقات رقيقة'],
  ['Composite', 'A tooth-coloured resin material', 'مادة راتنجية بلون السن'],
  ['Zirconia', 'Zirconia: a very strong, tooth-coloured ceramic', 'زيركون: خزف قوي جدًا بلون السن'],

  // ---- Treatment plan / Shade (tooth colour on the shade guide)
  ['BL1', 'Bleach shade 1: the brightest whitening shade', 'درجة التبييض الأولى: أكثر درجات التبييض نصوعًا'],
  ['BL2', 'Bleach shade 2: a very bright whitening shade', 'درجة التبييض الثانية: درجة تبييض ناصعة جدًا'],
  ['A1', 'Tooth colour A1: a very light natural shade', 'لون السن أ1: درجة طبيعية فاتحة جدًا'],
  ['B1', 'Tooth colour B1: a very light, slightly yellowish natural shade', 'لون السن ب1: درجة فاتحة جدًا تميل قليلًا إلى الأصفر'],
  ['Custom', 'A colour matched specially to your own teeth', 'لون يُختار خصيصًا ليطابق أسنانك'],

  // ---- Treatment plan / Smile design
  ['Golden proportion', 'Shaping your teeth in pleasing, balanced proportions', 'تشكيل الأسنان بنسب جميلة ومتناسقة'],
  ['Increase tooth display', 'Showing a little more of your teeth when you smile', 'إظهار جزء أكبر من الأسنان عند الابتسام'],
  ['Correct midline', 'Lining up the centre of your teeth with the centre of your face', 'مطابقة منتصف الأسنان مع منتصف الوجه'],
  ['Level incisal edges', 'Making the edges of your front teeth even', 'تسوية حواف الأسنان الأمامية'],

  // ---- Treatment plan / Gingival management
  ['Gingivectomy', 'Trimming a little extra gum to reshape the smile', 'إزالة جزء بسيط من اللثة الزائدة لتحسين شكل الابتسامة'],
  ['Crown lengthening', 'Reshaping the gum, and sometimes bone, so more of the tooth shows', 'إعادة تشكيل اللثة، وأحيانًا العظم، ليظهر جزء أكبر من السن'],
  ['None', 'No gum treatment is needed', 'لا حاجة لعلاج اللثة'],

  // ---- Treatment steps / Design & mock-up
  ['Photographs & analysis', 'Photos and measurements to study your smile', 'صور وقياسات لدراسة ابتسامتك'],
  ['Digital smile design', 'A computer preview of your new smile', 'معاينة بالكمبيوتر لابتسامتك الجديدة'],
  ['Diagnostic wax-up', 'A wax model that shows how your new teeth will look', 'نموذج شمعي يوضح شكل الأسنان الجديدة'],
  ['Mock-up try-in', 'Trying on a temporary preview of your new smile in your mouth', 'تجربة معاينة مؤقتة لابتسامتك الجديدة في الفم'],
  ['Shade selection', 'Choosing the colour of your new teeth to match the others', 'اختيار لون الأسنان الجديدة لتناسب بقية أسنانك'],

  // ---- Treatment steps / Preparation
  ['Minimal / no-prep', 'Little or no shaving of the tooth is needed', 'برد قليل جدًا للسن أو دون برد على الإطلاق'],
  ['Veneer preparation', 'Gently shaving a very thin layer from the tooth so the veneer fits', 'برد طبقة رقيقة جدًا من السن برفق ليناسب القشرة'],
  // (Gingival contouring is also a step here: its plain words are given once, in the plan list above)
  ['Impression / scan', 'A mould or digital scan of your teeth', 'طبعة أو مسح رقمي للأسنان'],
  ['Temporaries', 'Temporary covers used while the final ones are made', 'أغطية مؤقتة تُستخدم حتى تجهز الأغطية النهائية'],

  // ---- Treatment steps / Delivery & polish
  ['Try-in & shade check', 'Trying them on and checking the colour before fixing them', 'تجربتها وفحص اللون قبل تثبيتها'],
  ['Bonding / cementation', 'Fixing the veneers or crowns firmly onto your teeth', 'تثبيت القشور أو التلبيسات بإحكام على الأسنان'],
  ['Occlusal adjustment', 'Small adjustments so your upper and lower teeth meet comfortably', 'تعديلات صغيرة لتلتقي الأسنان العلوية والسفلية بارتياح'],
  ['Finishing & polishing', 'Smoothing and polishing for a natural shine', 'تنعيم وتلميع لمظهر لامع طبيعي'],
  ['Final photos', 'Photos of your finished smile', 'صور لابتسامتك بعد الانتهاء'],
]);

/** The names of this specialty's treatment stages and plan rows, in plain words (a stage or a plan row is a label, not a chip). */
export const labels = labelWording({
  stages: [
    ['Design & mock-up', 'Designing your smile and a preview', 'تصميم الابتسامة ونموذج تجريبي'],
    ['Preparation', 'Preparing the teeth', 'تجهيز الأسنان'],
    ['Delivery & polish', 'Fitting and final polish', 'التركيب واللمسة النهائية'],
  ],
  planRows: [
    ['Treatment', 'Your treatment', 'علاجك'],
    ['Material', 'The material used', 'المادة المستخدمة'],
    ['Shade', 'Tooth colour', 'لون الأسنان'],
    ['Smile design', 'Your smile design', 'تصميم ابتسامتك'],
    ['Gingival management', 'Looking after the gums', 'العناية باللثة'],
  ],
});
