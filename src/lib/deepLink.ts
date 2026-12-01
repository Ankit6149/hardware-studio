import { getNavigationItem } from './navigationRegistry';

function safeSearchParams(search: string | null | undefined): URLSearchParams {
  try {
    if (typeof search !== 'string' || search.length === 0) {
      return new URLSearchParams();
    }
    return new URLSearchParams(search);
  } catch {
    return new URLSearchParams();
  }
}

export function parseStudioView(search: string | null | undefined): string | null {
  try {
    if (typeof search !== 'string' || search.length === 0) {
      return null;
    }
    const view = safeSearchParams(search).get('view');
    if (!view) {
      return null;
    }
    return getNavigationItem(view) ? view : null;
  } catch {
    return null;
  }
}

export function buildStudioUrl(
  viewId: string | null | undefined,
  currentSearch?: string | null,
): string {
  try {
    const params = safeSearchParams(currentSearch);
    if (typeof viewId === 'string' && viewId.length > 0 && getNavigationItem(viewId)) {
      params.set('view', viewId);
    } else {
      params.delete('view');
    }
    const query = params.toString();
    return query ? `/studio?${query}` : '/studio';
  } catch {
    if (typeof viewId === 'string' && viewId.length > 0) {
      try {
        if (getNavigationItem(viewId)) {
          return `/studio?view=${encodeURIComponent(viewId)}`;
        }
      } catch {
        return '/studio';
      }
    }
    return '/studio';
  }
}
