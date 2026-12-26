import { createContext, useContext, useEffect, useState } from 'react';
import type { Catalog } from './idoly-types';
import { resourceJson } from './resource-snapshot';

export const CatalogContext = createContext<Catalog | null>(null);

export function useCatalog() {
  const value = useContext(CatalogContext);
  if (!value) throw new Error('Catalog missing');
  return value;
}

export function useJson<T>(url: string) {
  const [result, setResult] = useState<{ url: string; data?: T; error?: string }>({ url });
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void resourceJson<T>(url, { signal }).then(
      data => { if (!signal.aborted) setResult({ url, data }); },
      () => { if (!signal.aborted) setResult({ url, error: '资料暂时无法加载，请稍后重试。' }); },
    );
    return () => controller.abort();
  }, [url]);
  return result.url === url ? result : { url };
}
