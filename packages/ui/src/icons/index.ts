/**
 * Curated Nevarro icon set.
 *
 * Ten glyphs. App-wide imports go through this module — reaching for
 * `lucide-react` outside `packages/ui/src/icons` should fail review.
 * Adding a new icon means deleting one (or a comment justifying the
 * addition).
 *
 * Pre-audit set was 16 unique lucide imports. Cut 6, each replaced with
 * an existing glyph or text:
 *
 *   BookmarkPlus → BookOpen   (save = add to reading list)
 *   Copy         → text-only button + toast
 *   Flame        → Check      (consecutive days)
 *   LogOut       → ArrowLeft  (sign out = leave session)
 *   MailOpen     → BookOpen   (mark-as-read shares the book metaphor)
 *   ZapOff       → X          (unsubscribe = close/remove; aria-label conveys intent)
 *
 * Anything reaching for an icon outside this list is the wrong instinct —
 * push back on the design first.
 */

export {
  Archive,
  ArrowLeft,
  BookOpen,
  Check,
  Clock,
  Inbox,
  Moon,
  Search,
  Sun,
  X,
} from 'lucide-react';
