import { HomeShell } from '../components/home/HomeShell';
import { useDocumentTitle } from '../lib/page-meta';

/**
 * `/home` — the reading-first Home that will become the primary reading
 * surface. Additive for now: the classic `/inbox` is untouched while the
 * spaces are built and wired slice by slice.
 */
export function HomeReadingPage() {
  useDocumentTitle('Home');
  return <HomeShell />;
}
