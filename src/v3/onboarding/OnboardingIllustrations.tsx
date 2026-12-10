import { useEffect, useState, useSyncExternalStore } from "react";
import { reducedMotionQuery } from "../shell/appearance";

const sources = Array.from(
  { length: 12 },
  (_, index) =>
    `/onboarding/illustrations/${String(index + 1).padStart(2, "0")}.webp`,
);
const holdMs = 4000;
const readsReducedMotion = () => reducedMotionQuery().matches;
function subscribeMotion(listener: () => void) {
  const media = reducedMotionQuery();
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

export function OnboardingIllustrations() {
  const reduced = useSyncExternalStore(
    subscribeMotion,
    readsReducedMotion,
    () => true,
  );
  const [slide, setSlide] = useState<{ current: number; previous?: number }>({
    current: 0,
  });
  const currentIndex = slide.current;

  useEffect(() => {
    if (reduced) return;
    const next = (currentIndex + 1) % sources.length;
    let disposed = false;
    let elapsed = false;
    let decoded = false;
    let pending: HTMLImageElement;
    let retryTimer: number | undefined;
    const reveal = () => {
      if (!disposed && elapsed && decoded)
        setSlide({ current: next, previous: currentIndex });
    };
    const retry = () => {
      if (disposed) return;
      window.clearTimeout(retryTimer);
      retryTimer = window.setTimeout(preload, holdMs);
    };
    const preload = () => {
      if (disposed) return;
      pending = new Image();
      pending.onload = () => {
        void (pending.decode?.() ?? Promise.resolve())
          .then(() => {
            decoded = true;
            reveal();
          })
          .catch(retry);
      };
      pending.onerror = retry;
      pending.src = sources[next];
    };
    const dwellTimer = window.setTimeout(() => {
      elapsed = true;
      reveal();
    }, holdMs);
    preload();
    return () => {
      disposed = true;
      window.clearTimeout(dwellTimer);
      window.clearTimeout(retryTimer);
      pending.onload = null;
      pending.onerror = null;
    };
  }, [currentIndex, reduced]);

  const current = reduced ? 0 : currentIndex;
  const previous = reduced ? undefined : slide.previous;
  return (
    <div
      className="onboarding-illustrations"
      role="img"
      aria-label="本本猪的法国一日游蜡笔插画"
      data-current={current + 1}
      data-reduced={reduced}
    >
      {previous !== undefined && (
        <img
          key={previous}
          className="onboarding-illustration previous"
          src={sources[previous]}
          alt=""
          aria-hidden="true"
          width="1024"
          height="1536"
        />
      )}
      <img
        key={current}
        className="onboarding-illustration current"
        data-first={previous === undefined}
        src={sources[current]}
        alt=""
        aria-hidden="true"
        width="1024"
        height="1536"
        fetchPriority="high"
      />
    </div>
  );
}
