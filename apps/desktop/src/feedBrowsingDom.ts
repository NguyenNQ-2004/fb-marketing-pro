/** Runs only in the owned browsing tab. Never clicks navigation, comments or share controls. */
export async function browseFeedInPage(allowLike: boolean): Promise<{ liked: boolean; watching: boolean }> {
  if (location.hostname !== 'www.facebook.com' || /\/(login|checkpoint|challenge|recover)(\/|\.|$)/i.test(location.pathname) ||
    document.querySelector('input[name="email"], input[name="pass"]')) {
    throw new Error('Facebook yêu cầu đăng nhập hoặc xác minh. Hãy xử lý trong trình duyệt rồi bắt đầu lại.');
  }
  const visible = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.top < innerHeight * 0.9 && rect.bottom > innerHeight * 0.15 &&
      getComputedStyle(element).visibility !== 'hidden' && getComputedStyle(element).display !== 'none';
  };
  if ([...document.querySelectorAll('[role="dialog"]')].some(visible)) {
    throw new Error('Facebook đang mở hộp thoại. Hãy đóng hộp thoại rồi bắt đầu lại.');
  }
  // Only a visible post's own, exact Like control. Exclude comment controls and already liked posts.
  let liked = false;
  if (allowLike) {
    for (const article of document.querySelectorAll('[role="article"]')) {
      if (!visible(article) || article.closest('[role="article"] [role="article"]') || article.hasAttribute('data-fbpp-browsing-liked')) continue;
      const buttons = [...article.querySelectorAll<HTMLElement>('[role="button"], button')].filter(candidate => {
        const label = (candidate.getAttribute('aria-label') ?? candidate.innerText ?? '').trim();
        return /^(Like|Thích)$/i.test(label) && visible(candidate) &&
          candidate.closest('[role="article"]') === article && !candidate.closest('[role="list"]') && candidate.getAttribute('aria-pressed') !== 'true' &&
          candidate.getAttribute('aria-disabled') !== 'true' && !candidate.hasAttribute('disabled');
      });
      if (buttons.length !== 1) continue;
      buttons[0].click();
      article.setAttribute('data-fbpp-browsing-liked', 'true');
      liked = true;
      break;
    }
  }
  let watching = false;
  for (const video of document.querySelectorAll('video')) {
    if (!visible(video) || !video.closest('[role="article"], [role="feed"], [role="main"]')) continue;
    if (video.ended || (video.duration > 0 && video.currentTime >= video.duration - 1)) continue;
    if (video.paused) {
      video.muted = true;
      await Promise.race([video.play().catch(() => {}), new Promise(resolve => setTimeout(resolve, 2000))]);
    }
    watching = !video.paused;
    if (watching) break;
  }
  return { liked, watching };
}
