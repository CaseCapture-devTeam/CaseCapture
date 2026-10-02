// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { WhatsappVars } from '@casecapture/shared';
import { canUseWhatsapp, insertVariable, sameTemplate, templateIsValid, templateProblems, whatsappHref, whatsappListLink, whatsappMessage } from './whatsappLogic';

const VARS: WhatsappVars = { name: 'د. منى علي', firstName: 'منى', casesLeft: '1', planEnds: '2026-10-09', inviteLink: 'https://app.example.com/register?ref=ABC' };
const T = { templateEn: 'Hello Dr {{firstName}}, {{casesLeft}} left', templateAr: 'مرحبًا دكتور {{firstName}}، تبقّى {{casesLeft}}', language: 'ar' as const };

describe('who may use WhatsApp lists', () => {
  it('needs the messaging permission AND the one that shows phone numbers', () => {
    expect(canUseWhatsapp(['messaging.send', 'users.view'])).toBe(true);
    expect(canUseWhatsapp(['messaging.send'])).toBe(false);
    expect(canUseWhatsapp(['users.view'])).toBe(false);
    expect(canUseWhatsapp([])).toBe(false);
    expect(canUseWhatsapp(undefined)).toBe(false);
  });
});

describe('the message for one dentist', () => {
  it('uses the list\'s language and fills the dentist\'s details in', () => {
    expect(whatsappMessage(T, VARS)).toBe('مرحبًا دكتور منى، تبقّى 1');
    expect(whatsappMessage({ ...T, language: 'en' }, VARS)).toBe('Hello Dr منى, 1 left');
  });

  it('makes a wa.me address with the Arabic text percent-encoded (and nothing breaks on # & ? and links)', () => {
    const message = whatsappMessage({ ...T, templateAr: 'رابطك: {{inviteLink}} & #مهم؟' }, VARS);
    const href = whatsappHref('+20 100 123 4567', message);
    expect(href.startsWith('https://wa.me/201001234567?text=')).toBe(true);
    const query = href.split('?text=')[1]!;
    expect(query).not.toMatch(/[؀-ۿ\s&#]/);
    expect(decodeURIComponent(query)).toBe(message);
    expect(whatsappListLink('quiet_14d')).toBe('/admin/messaging?tab=whatsapp&list=quiet_14d');
  });
});

describe('the template editor', () => {
  it('flags variables that do not exist, empty texts and texts that are too long', () => {
    expect(templateIsValid(T)).toBe(true);
    const p = templateProblems({ templateEn: 'Hi {{surname}} {{name}}', templateAr: '  ' });
    expect(p.unknown.en).toEqual(['surname']);
    expect(p.unknown.ar).toEqual([]);
    expect(p.empty).toEqual(['ar']);
    expect(templateIsValid({ templateEn: 'Hi {{surname}}', templateAr: 'ok' })).toBe(false);
    expect(templateProblems({ templateEn: 'x'.repeat(801), templateAr: 'ok' }).tooLong).toEqual(['en']);
    expect(templateIsValid({ templateEn: 'x'.repeat(800), templateAr: 'ok' })).toBe(true);
  });

  it('inserts a variable at the cursor, over a selection, or at the end', () => {
    expect(insertVariable('Hello ', 'firstName')).toEqual({ text: 'Hello {{firstName}}', cursor: 19 });
    expect(insertVariable('Hello !', 'firstName', { start: 6, end: 6 })).toEqual({ text: 'Hello {{firstName}}!', cursor: 19 });
    expect(insertVariable('Hello NAME!', 'name', { start: 6, end: 10 })).toEqual({ text: 'Hello {{name}}!', cursor: 14 });
    expect(insertVariable('Hi', 'name', { start: 99, end: 99 })).toEqual({ text: 'Hi{{name}}', cursor: 10 });
  });

  it('knows when nothing changed', () => {
    expect(sameTemplate(T, { ...T })).toBe(true);
    expect(sameTemplate(T, { ...T, language: 'en' })).toBe(false);
    expect(sameTemplate(T, { ...T, templateEn: 'x' })).toBe(false);
  });
});
