'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { animate, useReducedMotion } from 'framer-motion';
import { MagneticButton } from '@/components/ui/magnetic-button';
import { GoogleIcon, ReviewCard, StarIcon } from '@/components/review-card';
import { fetchReviews, REVIEWS_RETRY_DELAY_MS, type ReviewsData, type Review } from '@/lib/reviews';

const AUTO_ROTATE_INTERVAL = 5000;
const REVIEWS_REFRESH_INTERVAL = 5 * 60 * 1000;
const GOOGLE_REVIEWS_URL = 'https://www.google.com/search?q=QuikSpit+Auto+Detailing+Boise';

export type ReviewsLabels = {
  heading: string;
  unavailable: string;
  readLabel: string;
  /** Where to send readers when the API has no review link. */
  fallbackUrl?: string;
  leaveLabel: string;
};

function AggregateHeader({ rating, totalReviews }: { rating: number; totalReviews: number }) {
  return (
    <div className="flex items-center gap-4">
      <GoogleIcon className="w-7 h-7 shrink-0" />
      <div>
        <div className="flex items-center gap-2">
          <span className="font-display text-3xl text-white tabular">{rating.toFixed(1)}</span>
          <span className="flex gap-0.5" aria-hidden="true">
            {Array.from({ length: 5 }, (_, i) => (
              <StarIcon key={i} className={`w-5 h-5 ${i < Math.round(rating) ? 'text-brand-gold' : 'text-neutral-700'}`} />
            ))}
          </span>
        </div>
        <p className="text-neutral-400 text-sm">
          <span className="sr-only">Rated {rating.toFixed(1)} out of 5, </span>
          from {totalReviews} Google reviews
        </p>
      </div>
    </div>
  );
}

function ArrowButton({ direction, onClick, disabled }: { direction: 'left' | 'right'; onClick: () => void; disabled: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="w-11 h-11 rounded-full border border-white/15 flex items-center justify-center text-white/70 hover:text-white hover:border-white/40 active:scale-95 transition-[color,border-color,transform] duration-200 disabled:opacity-30 disabled:cursor-not-allowed disabled:active:scale-100"
      aria-label={direction === 'left' ? 'Previous review' : 'Next review'}
    >
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        {direction === 'left' ? (
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
        ) : (
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
        )}
      </svg>
    </button>
  );
}

export function ReviewsSection({
  labels,
  initialData = null,
}: {
  labels: ReviewsLabels;
  /** Reviews rendered with the page. Without them the browser fetches its own. */
  initialData?: ReviewsData | null;
}) {
  const [data, setData] = useState(initialData);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isAutoplayPaused, setIsAutoplayPaused] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isTouching, setIsTouching] = useState(false);
  const [visibleCount, setVisibleCount] = useState(3);
  const [containerWidth, setContainerWidth] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const xRef = useRef(0);
  const touchStartRef = useRef(0);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    let cancelled = false;
    let retryTimer: number | undefined;

    const loadReviews = async () => {
      const nextData = await fetchReviews();
      if (cancelled) return;
      setData(nextData);
      retryTimer = window.setTimeout(
        loadReviews,
        nextData.available && !nextData.stale ? REVIEWS_REFRESH_INTERVAL : REVIEWS_RETRY_DELAY_MS,
      );
    };

    if (initialData) retryTimer = window.setTimeout(loadReviews, REVIEWS_REFRESH_INTERVAL);
    else void loadReviews();
    return () => {
      cancelled = true;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
    };
  }, [initialData]);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(min-width: 768px)');
    const update = () => setVisibleCount(mediaQuery.matches ? 3 : 1);
    update();
    mediaQuery.addEventListener('change', update);
    return () => mediaQuery.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const updateWidth = () => setContainerWidth(container.getBoundingClientRect().width);
    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateWidth);
      observer.observe(container);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, [data]);

  const reviews = data?.reviews ?? [];
  const rating = data?.rating ?? 0;
  const totalReviews = data?.totalReviews ?? 0;
  const reviewLink = data?.reviewLink ?? '';
  const maxIndex = Math.max(0, reviews.length - visibleCount);
  const activeIndex = Math.max(0, Math.min(currentIndex, maxIndex));

  useEffect(() => {
    setCurrentIndex((index) => Math.max(0, Math.min(index, maxIndex)));
  }, [maxIndex]);

  const getSlideWidth = useCallback(() => {
    if (!containerRef.current) return 0;
    const gap = 24;
    const width = containerWidth || containerRef.current.offsetWidth;
    return (width + gap) / visibleCount;
  }, [containerWidth, visibleCount]);

  const slideTo = useCallback((index: number) => {
    const clamped = Math.max(0, Math.min(index, maxIndex));
    setCurrentIndex(clamped);
  }, [maxIndex]);

  useEffect(() => {
    if (!trackRef.current) return;
    const slideWidth = getSlideWidth();
    const targetX = -(activeIndex * slideWidth);
    const track = trackRef.current;

    if (prefersReducedMotion) {
      xRef.current = targetX;
      track.style.transform = `translateX(${targetX}px)`;
      return;
    }

    const animation = animate(xRef.current, targetX, {
      duration: 0.5,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (value) => {
        xRef.current = value;
        if (trackRef.current === track) {
          track.style.transform = `translateX(${value}px)`;
        }
      },
    });

    return () => animation.stop();
  }, [activeIndex, getSlideWidth, prefersReducedMotion, reviews.length]);

  useEffect(() => {
    if (
      isAutoplayPaused ||
      isHovered ||
      isFocused ||
      isTouching ||
      prefersReducedMotion ||
      maxIndex === 0
    ) return;

    const interval = setInterval(() => {
      setCurrentIndex((prev) => {
        const index = Math.max(0, Math.min(prev, maxIndex));
        return index >= maxIndex ? 0 : index + 1;
      });
    }, AUTO_ROTATE_INTERVAL);
    return () => clearInterval(interval);
  }, [isAutoplayPaused, isHovered, isFocused, isTouching, prefersReducedMotion, maxIndex]);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartRef.current = e.touches[0].clientX;
    setIsTouching(true);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const diff = touchStartRef.current - e.changedTouches[0].clientX;
    if (diff > 50 && activeIndex < maxIndex) {
      slideTo(activeIndex + 1);
    } else if (diff < -50 && activeIndex > 0) {
      slideTo(activeIndex - 1);
    }
    setIsTouching(false);
  };

  if (!data) return null;
  if (!data.available || reviews.length === 0) {
    return (
      <div>
        <div className="container mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col gap-3 border-y border-white/10 py-8 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="font-display text-3xl sm:text-4xl text-white uppercase">{labels.heading}</h2>
            <p className="text-sm text-neutral-400">{labels.unavailable}</p>
            <a
              href={data.reviewLink || labels.fallbackUrl || GOOGLE_REVIEWS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex text-sm text-red-400 underline underline-offset-4 hover:text-red-300"
            >
              {labels.readLabel}
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="container mx-auto px-4 sm:px-6 lg:px-8">
        <div>
          <div className="mb-10 flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
            <h2 className="font-display text-4xl sm:text-5xl text-white uppercase">{labels.heading}</h2>
            <AggregateHeader rating={rating} totalReviews={totalReviews} />
          </div>

          <div
            className="relative"
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
            onFocus={() => setIsFocused(true)}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setIsFocused(false);
              }
            }}
          >
            <div ref={containerRef} className="overflow-hidden">
              <div
                ref={trackRef}
                className="flex gap-6"
                onTouchStart={handleTouchStart}
                onTouchEnd={handleTouchEnd}
                onTouchCancel={() => setIsTouching(false)}
              >
                {reviews.map((review: Review) => (
                  <div
                    key={`${review.authorName}-${review.time}`}
                    className="w-full flex-shrink-0 md:w-[calc((100%-48px)/3)]"
                  >
                    <ReviewCard review={review} />
                  </div>
                ))}
              </div>
            </div>

            {maxIndex > 0 && !prefersReducedMotion && (
              <div className="flex justify-center mt-6">
                <button
                  type="button"
                  onClick={() => setIsAutoplayPaused((paused) => !paused)}
                  aria-pressed={isAutoplayPaused}
                  className="min-h-9 rounded-full px-3 text-xs font-medium text-neutral-400 transition-colors hover:text-white"
                >
                  {isAutoplayPaused ? 'Play slideshow' : 'Pause slideshow'}
                </button>
              </div>
            )}

            <div className="flex items-center justify-center gap-6 mt-4">
              <ArrowButton direction="left" onClick={() => slideTo(activeIndex - 1)} disabled={activeIndex === 0} />
              <div className="flex items-center gap-1.5">
                {Array.from({ length: maxIndex + 1 }, (_, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => slideTo(i)}
                    className="flex h-8 w-8 items-center justify-center rounded-full"
                    aria-label={`Go to reviews page ${i + 1}`}
                    aria-current={i === activeIndex ? 'page' : undefined}
                  >
                    <span
                      className={`block h-2 rounded-full transition-all duration-300 ${
                        i === activeIndex
                          ? 'bg-red-500 w-5'
                          : 'bg-white/20 w-2'
                      }`}
                    />
                  </button>
                ))}
              </div>
              <ArrowButton direction="right" onClick={() => slideTo(activeIndex + 1)} disabled={activeIndex >= maxIndex} />
            </div>
            <p
              className="sr-only"
              aria-live={isAutoplayPaused || isFocused || prefersReducedMotion ? 'polite' : 'off'}
            >
              Showing reviews page {activeIndex + 1} of {maxIndex + 1}
            </p>
          </div>

          {reviewLink && (
            <div className="text-center mt-8">
              <MagneticButton href={reviewLink} variant="secondary" size="md">
                {labels.leaveLabel}
              </MagneticButton>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
