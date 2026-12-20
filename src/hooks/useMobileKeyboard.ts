import { useEffect, useState } from 'react';

interface MobileKeyboardState {
  isMobileViewport: boolean;
  isKeyboardOpen: boolean;
  viewportHeight: number | null;
  dismissKeyboard: () => void;
}

const NON_KEYBOARD_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'file',
  'range',
  'color',
  'date',
  'time',
  'month',
  'week',
]);

function isEditableKeyboardTarget(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) return false;
  if (target.tagName === 'TEXTAREA') {
    return !(target as HTMLTextAreaElement).readOnly && !(target as HTMLTextAreaElement).disabled;
  }
  if (target.tagName === 'INPUT') {
    const input = target as HTMLInputElement;
    if (input.readOnly || input.disabled) return false;
    return !NON_KEYBOARD_INPUT_TYPES.has((input.type || 'text').toLowerCase());
  }
  return false;
}

export function useMobileKeyboard(forceMobileView = false): MobileKeyboardState {
  const [isNarrow, setIsNarrow] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [hasEditableFocus, setHasEditableFocus] = useState(false);
  const [viewportMetrics, setViewportMetrics] = useState<{
    height: number | null;
    shrunkByKeyboard: boolean;
  }>({
    height: typeof window !== 'undefined' ? window.visualViewport?.height ?? window.innerHeight : null,
    shrunkByKeyboard: false,
  });

  const isMobileViewport = forceMobileView || isNarrow;

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const updateViewport = () => {
      const narrow = window.innerWidth < 768;
      setIsNarrow(narrow);

      const vv = window.visualViewport;
      const vvHeight = vv ? vv.height : window.innerHeight;
      const layoutHeight = window.innerHeight;
      const shrunk = (forceMobileView || narrow) && layoutHeight - vvHeight > 120;

      setViewportMetrics({
        height: vv ? vvHeight : null,
        shrunkByKeyboard: shrunk,
      });
    };

    const handleFocusIn = (e: FocusEvent) => {
      if (isEditableKeyboardTarget(e.target)) {
        setHasEditableFocus(true);
      }
    };

    const handleFocusOut = () => {
      window.setTimeout(() => {
        const active = document.activeElement;
        setHasEditableFocus(isEditableKeyboardTarget(active));
      }, 60);
    };

    updateViewport();
    window.addEventListener('resize', updateViewport);
    window.visualViewport?.addEventListener('resize', updateViewport);
    window.visualViewport?.addEventListener('scroll', updateViewport);
    document.addEventListener('focusin', handleFocusIn, true);
    document.addEventListener('focusout', handleFocusOut, true);

    return () => {
      window.removeEventListener('resize', updateViewport);
      window.visualViewport?.removeEventListener('resize', updateViewport);
      window.visualViewport?.removeEventListener('scroll', updateViewport);
      document.removeEventListener('focusin', handleFocusIn, true);
      document.removeEventListener('focusout', handleFocusOut, true);
    };
  }, [forceMobileView]);

  const dismissKeyboard = () => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      active.blur();
    }
    setHasEditableFocus(false);
  };

  const isTouchLike =
    typeof window !== 'undefined' &&
    (window.innerWidth < 768 || window.matchMedia?.('(pointer: coarse)').matches === true);

  const isKeyboardOpen =
    viewportMetrics.shrunkByKeyboard || (isMobileViewport && isTouchLike && hasEditableFocus);

  return {
    isMobileViewport,
    isKeyboardOpen,
    viewportHeight: viewportMetrics.height,
    dismissKeyboard,
  };
}
