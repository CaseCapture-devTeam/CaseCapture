import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DirectionProvider } from '@radix-ui/react-direction';

/** Tells every Radix menu, popover and tooltip which way the page reads, so `align="end"` and arrow keys flip in Arabic. */
export function RadixDirection({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation();
  return <DirectionProvider dir={i18n.dir()}>{children}</DirectionProvider>;
}
