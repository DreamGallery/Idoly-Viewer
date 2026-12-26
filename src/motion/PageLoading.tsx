import { useLayoutEffect } from 'react';
import { holdPageArtwork, registerPageLoading } from './page-motion';

// Page content stays behind the shared curtain until this placeholder unmounts.
export default function PageLoading({ artwork = false }: { artwork?: boolean }) {
  useLayoutEffect(() => artwork ? holdPageArtwork() : registerPageLoading(), [artwork]);
  return null;
}
