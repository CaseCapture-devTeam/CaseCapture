import { describe, expect, it } from 'vitest';
import { chatDigits, whatsappChatUrl, whatsappShareUrl } from './logic';

describe('whatsappChatUrl: the chat with the patient', () => {
  it('opens the chat itself with a usable number (Egyptian local numbers become +20, spaces and Arabic digits are fine)', () => {
    expect(whatsappChatUrl('Hi there', '01012345678')).toBe('https://wa.me/201012345678?text=Hi%20there');
    expect(whatsappChatUrl('x', '+20 101 234 5678')).toBe('https://wa.me/201012345678?text=x');
    expect(whatsappChatUrl('x', '٠١٠١٢٣٤٥٦٧٨')).toBe('https://wa.me/201012345678?text=x');
    expect(whatsappChatUrl('x', '00441234567890')).toBe('https://wa.me/441234567890?text=x');
  });

  it('without a usable number it is the chat picker, exactly as before', () => {
    for (const phone of [undefined, null, '', '   ', '12345', 'call me', '0123']) expect(whatsappChatUrl('Hello & bye', phone)).toBe(whatsappShareUrl('Hello & bye'));
    expect(whatsappShareUrl('a b')).toBe('https://wa.me/?text=a%20b');
  });

  it('chatDigits gives digits only, or null', () => {
    expect(chatDigits('01212345678')).toBe('201212345678');
    expect(chatDigits('abc')).toBeNull();
    expect(chatDigits(undefined)).toBeNull();
  });
});
