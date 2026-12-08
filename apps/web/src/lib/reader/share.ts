export interface ShareInput {
  title: string;
  url: string;
}

export async function shareIssue(input: ShareInput): Promise<'shared' | 'copied' | 'failed'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: input.title, url: input.url });
      return 'shared';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return 'failed';
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(input.url);
      return 'copied';
    } catch {
      return 'failed';
    }
  }
  return 'failed';
}
