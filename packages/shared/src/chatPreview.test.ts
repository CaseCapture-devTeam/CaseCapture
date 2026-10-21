import { describe, expect, it } from 'vitest';
import { CHAT_PREVIEW_CARDS, buildChatPreviewText, chatPreviewBodySchema, cleanPreviewText, doctorShort, isChatPreviewCard, looksPersonal } from './chatPreview.js';

const share = (firstName: string | null = null, lang: 'en' | 'ar' = 'en') =>
  buildChatPreviewText({ kind: 'share', lang, specialty: lang === 'ar' ? 'تقويم الأسنان' : 'Orthodontics', caseType: 'Non-extraction case', doctor: lang === 'ar' ? 'د. يوسف سامي عباس' : 'Dr. Yousef Samy Abbas', firstName });

describe('the words of a chat preview (the pictures the owner approved)', () => {
  it('B2: a shared case without the patient\'s name', () => {
    const w = share();
    expect(w.title).toBe('Orthodontics · Non-extraction case');
    expect(w.ribbon).toBe('Orthodontics · Non-extraction case');
    expect(w.description).toBe('Dr. Yousef Samy Abbas shared a case with you on CaseCapture.');
    expect(w.by).toBe('Dr. Yousef Samy Abbas');
    expect(w.message).toBe('Dr. Yousef shared an Orthodontics case with you:');
    expect(w.card).toEqual({ big: 'Orthodontics', sub: 'Non-extraction case', bottom: 'Shared by Dr. Yousef Samy Abbas' });
  });

  it('B3: the first name, only when it is given', () => {
    const w = share('Sara');
    expect(w.title).toBe('Sara · Non-extraction case · Orthodontics');
    expect(w.ribbon).toBe('Sara · Orthodontics');
    expect(w.card.sub).toBe('Sara · Non-extraction case');
    expect(w.message).toBe('Dr. Yousef shared an Orthodontics case with you:'); // the message line never names the patient
    // not a surname: only the first word of whatever was handed over
    expect(share('Sara Hassan Ali').title).toContain('Sara ·');
    expect(share('Sara Hassan Ali').title).not.toContain('Hassan');
    expect(share('').title).toBe(share(null).title);
  });

  it('B4: a patient page, in English', () => {
    const w = buildChatPreviewText({ kind: 'patient', lang: 'en', specialty: 'Orthodontics', caseType: 'x', doctor: 'Dr. Yousef Samy Abbas', firstName: 'Sara' });
    expect(w.title).toBe('Your treatment journey · Dr. Yousef Samy Abbas');
    expect(w.ribbon).toBe('Sara · Your treatment journey');
    expect(w.description).toBe('Follow your progress, next visit and tips. A private link made for you.');
    expect(w.message).toBe('Hi Sara, here is your treatment journey with Dr. Yousef:');
    expect(w.card).toEqual({ big: 'Your treatment journey', sub: "Sara · Dr. Yousef's clinic", bottom: 'A private link made for you' });
    // nothing about the case type or the specialty leaks into a patient's card words
    expect(JSON.stringify(w)).not.toMatch(/Orthodontics|\bx\b/);
  });

  it('B5: a patient page, in Arabic (right to left words)', () => {
    const w = buildChatPreviewText({ kind: 'patient', lang: 'ar', specialty: 'تقويم الأسنان', caseType: '', doctor: 'د. يوسف سامي عباس', firstName: 'سارة' });
    expect(w.title).toBe('رحلة علاجك · د. يوسف سامي عباس');
    expect(w.ribbon).toBe('سارة · رحلة علاجك');
    expect(w.description).toBe('تابع تقدّمك وموعدك القادم ونصائحك. رابط خاص أعدّ لك.');
    expect(w.message).toBe('أهلاً سارة، هذه رحلة علاجك مع د. يوسف:');
    expect(w.card).toEqual({ big: 'رحلة علاجك', sub: 'سارة · عيادة د. يوسف', bottom: 'رابط خاص أُعدّ لك' });
    expect(buildChatPreviewText({ kind: 'patient', lang: 'ar', specialty: '', caseType: '', doctor: '', firstName: null }).message).toBe('أهلاً، هذه رحلة علاجك:');
  });

  it('a shared case in Arabic and a record with little in it still make sense', () => {
    const w = share('سارة', 'ar');
    expect(w.message).toBe('شاركك د. يوسف حالة تقويم الأسنان:');
    expect(w.description).toBe('شاركك د. يوسف سامي عباس حالة على CaseCapture.');
    const bare = buildChatPreviewText({ kind: 'share', lang: 'en', specialty: '', caseType: '', doctor: '', firstName: null });
    expect(bare.title).toBe('A case on CaseCapture');
    expect(bare.description).toBe('A case shared with you on CaseCapture.');
    expect(bare.message).toBe('A dentist shared a case with you:');
    expect(buildChatPreviewText({ kind: 'share', lang: 'en', specialty: 'Endodontics', caseType: '', doctor: 'Dr. Sara', firstName: null }).message).toBe('Dr. Sara shared an Endodontics case with you:');
    expect(buildChatPreviewText({ kind: 'share', lang: 'en', specialty: 'Periodontics', caseType: '', doctor: 'Dr. Sara', firstName: null }).message).toBe('Dr. Sara shared a Periodontics case with you:');
  });

  it('every word stays inside the caps the server keeps', () => {
    const w = buildChatPreviewText({ kind: 'share', lang: 'en', specialty: 'S'.repeat(300), caseType: 'C'.repeat(300), doctor: 'Dr. ' + 'D'.repeat(300), firstName: 'F'.repeat(300) });
    expect(Array.from(w.title).length).toBeLessThanOrEqual(80);
    expect(Array.from(w.description).length).toBeLessThanOrEqual(160);
    expect(Array.from(w.ribbon).length).toBeLessThanOrEqual(60);
    expect(Array.from(w.by).length).toBeLessThanOrEqual(80);
  });
});

describe('cleaning and the personal-data lock', () => {
  it('cleanPreviewText takes control and direction-override characters out, flattens white space and cuts by characters', () => {
    expect(cleanPreviewText('a\u0000b‮c\n\n d', 50)).toBe('a b c d');
    expect(cleanPreviewText('  hi   there ', 50)).toBe('hi there');
    expect(cleanPreviewText('abcd', 2)).toBe('ab');
    expect(cleanPreviewText(42, 5)).toBe('');
  });

  it('looksPersonal catches a phone number (any digits), an e-mail and a web address, and lets a normal title through', () => {
    for (const bad of ['Sara 01012345678', 'call +20 101 234 5678', 'a@b.co', 'see https://x.test', '٠١٠١٢٣٤٥٦٧٨٩', '۰۱۰۱۲۳۴۵۶۷۸']) expect(looksPersonal(bad), bad).toBe(true);
    for (const ok of ['Orthodontics · Non-extraction case', 'Class II division 1', 'Case 2024', 'تقويم الأسنان · حالة بدون خلع', 'Dr. Yousef Samy Abbas']) expect(looksPersonal(ok), ok).toBe(false);
  });

  it('doctorShort keeps the title and the first name', () => {
    expect(doctorShort('Dr. Yousef Samy Abbas')).toBe('Dr. Yousef');
    expect(doctorShort('د. يوسف سامي عباس')).toBe('د. يوسف');
    expect(doctorShort('Yousef Abbas')).toBe('Yousef');
    expect(doctorShort('')).toBe('');
  });

  it('the body schema takes the record, and the image is optional / null / a string', () => {
    const base = { title: 'T', description: 'D', by: 'B', lang: 'en' as const };
    expect(chatPreviewBodySchema.safeParse(base).success).toBe(true);
    expect(chatPreviewBodySchema.safeParse({ ...base, ribbon: null, card: 'ortho', image: null }).success).toBe(true);
    expect(chatPreviewBodySchema.safeParse({ ...base, lang: 'fr' }).success).toBe(false);
    expect(chatPreviewBodySchema.safeParse({ ...base, title: 'x'.repeat(400) }).success).toBe(false);
  });

  it('knows its cards', () => {
    expect(CHAT_PREVIEW_CARDS).toHaveLength(15);
    expect(isChatPreviewCard('ortho')).toBe(true);
    expect(isChatPreviewCard('made-up')).toBe(false);
  });
});
