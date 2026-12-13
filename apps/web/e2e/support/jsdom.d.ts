// jsdom ships no types and none are installed: the e2e checks only need its XML parser.
declare module 'jsdom' {
  export class JSDOM {
    constructor(html?: string);
    window: { DOMParser: new () => { parseFromString(text: string, type: string): unknown } };
  }
}
