/**
 * The one point where the team page and the "How this page works" tour meet. The tour registers its opener here when it is on screen (`tourBus.open = …`),
 * and the page's help button calls `tourBus.open?.()`. With no tour registered the button does nothing. Kept in its own tiny file so neither side imports the other.
 */
export const tourBus = { open: null as null | (() => void) };
