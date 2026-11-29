/** the intro video has played this page load; a hard refresh starts over */
let played = false;

/** how long before the end the video starts fading out and the round begins underneath it */
export const INTRO_FADE_SECONDS = 3;

/**
 * Play a video full screen over the game and call `onDone(fadeIn)`.
 * With `once`, it plays at most once per page load (later calls go straight to `onDone(false)`).
 * With `fadeSeconds`, the video fades out that many seconds before ending and fires `onDone(true)`
 * as the fade begins. Skipping (Skip, Space, Enter or Escape) or playback errors call `onDone(false)`.
 */
export function playVideo(
  parent: HTMLElement,
  url: string,
  onDone: (fadeIn: boolean) => void,
  opts: { once?: boolean; fadeSeconds?: number } = {},
): void {
  if (opts.once) {
    if (played) {
      onDone(false);
      return;
    }
    played = true;
  }
  const overlay = document.createElement('div');
  overlay.className = 'intro-video';
  const video = document.createElement('video');
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  const skipBtn = document.createElement('button');
  skipBtn.type = 'button';
  skipBtn.className = 'btn intro-skip';
  skipBtn.textContent = 'Skip';
  overlay.append(video, skipBtn);

  let signaled = false;
  let removed = false;
  const signal = (fadeIn: boolean): void => {
    if (signaled) return;
    signaled = true;
    onDone(fadeIn);
  };
  const finish = (): void => {
    if (!removed) {
      removed = true;
      video.pause();
      overlay.remove();
      window.removeEventListener('keydown', onKey, true);
    }
    signal(false);
  };
  function onKey(e: KeyboardEvent): void {
    e.stopPropagation();
    if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') finish();
  }
  if (opts.fadeSeconds && opts.fadeSeconds > 0) {
    const fade = opts.fadeSeconds;
    video.addEventListener('timeupdate', () => {
      const left = video.duration - video.currentTime;
      if (!(left <= fade) || removed) return;
      overlay.classList.add('fading');
      video.volume = Math.max(0, Math.min(1, left / fade));
      signal(true);
    });
  }
  video.addEventListener('ended', finish);
  video.addEventListener('error', finish);
  skipBtn.addEventListener('click', finish);
  window.addEventListener('keydown', onKey, true);
  parent.appendChild(overlay);
  video.play().catch(finish);
}
