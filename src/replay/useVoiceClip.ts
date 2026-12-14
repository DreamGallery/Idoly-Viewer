import { useEffect, type RefObject } from 'react';
import { attachVoice, bankVoice, releaseVoice } from './voice-source';

// Legacy snapshots contain a directly playable URL. For indexed banks,
// keep binary references out of <audio src> and own the temporary Blob URL.
export function useVoiceClip(ref: RefObject<HTMLAudioElement>, url: string | null, prime: boolean) {
  const bank = !!url && bankVoice(url);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (bank && prime) void attachVoice(element, url).catch(() => {
      if (element.isConnected) element.dispatchEvent(new Event('error'));
    });
    return () => {
      if (bank && element.src) releaseVoice(element);
      else element.pause();
    };
  }, [url, bank, ref, prime]);
  return bank ? undefined : url || undefined;
}
