/** Marks the maps with a video for the venue's big screen. */
import { tr } from '../../core/i18n';

export function VideoIcon() {
  return (
    <span class="video-icon" title={tr('select.withVideo')} role="img">
      <svg viewBox="0 0 20 14" aria-hidden="true">
        <rect x="1" y="1" width="12" height="12" rx="2.5" />
        <path d="M14.5 5.6 19 2.8v8.4l-4.5-2.8z" />
      </svg>
    </span>
  );
}
