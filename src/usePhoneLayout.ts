import { useSyncExternalStore } from 'react';

// Use the shorter dimension for touch phones in landscape.
const phone = window.matchMedia('(max-width: 735px), (pointer: coarse) and (orientation: landscape) and (max-height: 540px)');
const subscribe = (update: () => void) => {
  phone.addEventListener('change', update);
  return () => phone.removeEventListener('change', update);
};
export const usePhoneLayout = () => useSyncExternalStore(subscribe, () => phone.matches);
