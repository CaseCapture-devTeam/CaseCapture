import { forwardRef, type InputHTMLAttributes } from 'react';

/**
 * A checkbox that looks the same on every device but has a 44 px tap area on touch screens: a label around it adds padding that
 * is cancelled by a negative margin, so the layout does not move. A click on the padding does not reach a clickable row behind it.
 */
export const TapCheckbox = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function TapCheckbox({ className, ...rest }, ref) {
  return (
    <label className="inline-grid cursor-pointer place-items-center pointer-coarse:-m-[13px] pointer-coarse:p-[13px]" onClick={(e) => e.stopPropagation()}>
      <input ref={ref} type="checkbox" className={className} {...rest} />
    </label>
  );
});
