/**
 * Curated, single-style line illustrations for empty / error / offline
 * surfaces. All glyphs share the same recipe:
 *
 * - 240×160 viewBox, no fill
 * - 1.5 stroke width, `currentColor`, round caps + joins
 * - One narrative element, one small flourish, no shading
 *
 * If you find yourself reaching for a new illustration outside this
 * set, add it here so the style stays consistent. **Importing
 * illustrations from anywhere else should fail review.**
 */
export { EmptyInboxIllustration } from './EmptyInbox';
export { NoSendersIllustration } from './NoSenders';
export { NoDataIllustration } from './NoData';
export { OfflineIllustration } from './Offline';
export { NotFoundIllustration } from './NotFound';
export { GenericErrorIllustration } from './GenericError';

export type IllustrationProps = {
  className?: string;
  /** Override width — height auto-scales by viewBox. Default 160. */
  width?: number;
  ariaLabel?: string;
};
